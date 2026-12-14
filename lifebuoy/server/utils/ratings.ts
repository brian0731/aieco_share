import type { PoolConnection } from 'mysql2/promise'
import { type Actor, type Db, audit, boundedText, fail, rows } from './database'
import { hongKongDistrictIds, requiredDistrict } from './districts'

export type TradeKind = 'service' | 'exchange'
type Dispute = { reporter_id: string; reason: string; outcome: 'restore' | 'exclude' | null; resolution_reason: string | null }
type Trade = { first: string; second: string; state: string; within_window: number | null }
type Input = Record<string, unknown>

async function lockTrade(db: PoolConnection, actor: Actor, kind: TradeKind, id: string) {
  const [table, first, second] = kind === 'service'
    ? ['services', 'payer_id', 'provider_id']
    : ['exchanges', 'proposer_id', 'owner_id']
  const [trade] = await rows<Trade>(db, `SELECT ${first} AS first,${second} AS second,state,
    UTC_TIMESTAMP(6)<completed_at+INTERVAL 7 DAY AS within_window FROM ${table}
    WHERE community_id=? AND id=? FOR UPDATE`, [actor.community_id,id])
  if (!trade) fail(404, 'trade_not_found')
  return trade
}

async function disputeFor(db: PoolConnection, actor: Actor, kind: TradeKind, id: string) {
  const [dispute] = await rows<Dispute>(db,
    'SELECT * FROM disputes WHERE community_id=? AND kind=? AND trade_id=?', [actor.community_id,kind,id])
  return dispute
}

export async function blockDispute(db: PoolConnection, actor: Actor, kind: TradeKind, id: string) {
  const dispute = await disputeFor(db, actor, kind, id)
  if (dispute && !dispute.outcome) fail(409, 'trade_disputed')
}

export async function changeRating(db: PoolConnection, actor: Actor, kind: TradeKind, id: string, action: string, input: Input, community = actor.community_id) {
  const tradeActor = { ...actor, community_id: community }
  const trade = await lockTrade(db, tradeActor, kind, id)
  if (action === 'resolve') {
    if (actor.role !== 'admin') fail(403, 'admin_required')
    const reason = boundedText(input.reason, 500, 'reason_required')
    const outcome = input.outcome
    if (outcome !== 'restore' && outcome !== 'exclude') fail(400, 'invalid_outcome')
    const dispute = await disputeFor(db, tradeActor, kind, id)
    if (!dispute) fail(404, 'dispute_not_found')
    if (dispute.outcome === outcome && dispute.resolution_reason === reason) return { outcome }
    await db.execute('UPDATE disputes SET outcome=?,resolution_reason=? WHERE community_id=? AND kind=? AND trade_id=?',
      [outcome,reason,community,kind,id])
    await audit(db, actor, kind + '_dispute_' + outcome, id, reason, community)
    return { outcome }
  }
  if (actor.id !== trade.first && actor.id !== trade.second) fail(403, 'participant_required')
  const subject = actor.id === trade.first ? trade.second : trade.first
  const participants = await rows<{ account_state: string }>(db,
    'SELECT account_state FROM members WHERE community_id=? AND id IN (?,?) ORDER BY id FOR UPDATE',
    [community, actor.id, subject])
  if (participants.some(member => member.account_state === 'deleted')) fail(409, 'rating_unavailable')
  if (action === 'dispute') {
    if (trade.state === 'cancelled' || trade.state === 'reversed') fail(409, 'cannot_dispute')
    const reason = boundedText(input.reason, 500, 'reason_required')
    const previous = await disputeFor(db, actor, kind, id)
    if (previous?.reporter_id === actor.id && previous.reason === reason) return { outcome: previous.outcome }
    if (previous) fail(409, 'dispute_exists')
    await db.execute('INSERT INTO disputes (community_id,kind,trade_id,reporter_id,reason,created_at) VALUES (?,?,?,?,?,UTC_TIMESTAMP(6)+INTERVAL 8 HOUR)',
      [community,kind,id,actor.id,reason])
    await audit(db, actor, kind + '_dispute_open', id, reason)
    return { outcome: null }
  }
  const stars = input.stars
  if (typeof stars !== 'number' || !Number.isInteger(stars) || stars < 1 || stars > 5) fail(400, 'invalid_stars')
  const [prior] = await rows<{ stars: number }>(db,
    'SELECT stars FROM ratings WHERE community_id=? AND kind=? AND trade_id=? AND reviewer_id=?',
    [community,kind,id,actor.id])
  if (prior) {
    if (prior.stars !== stars) fail(409, 'rating_exists')
    return prior
  }
  await blockDispute(db, actor, kind, id)
  if (trade.state !== (kind === 'service' ? 'settled' : 'completed') || !trade.within_window) {
    fail(409, 'rating_unavailable')
  }
  await db.execute('INSERT INTO ratings (community_id,kind,trade_id,reviewer_id,subject_id,stars) VALUES (?,?,?,?,?,?)',
    [community,kind,id,actor.id,subject,stars])
  return { stars }
}

export async function memberReputations(
  db: Db, communities: readonly string[], options: { id?: string; search?: string; offset?: number; limit: number },
) {
  const { id, search = '', offset = 0, limit } = options
  const words = search.toLowerCase().trim().split(/\s+/).filter(Boolean)
  const conditions = [
    `m.community_id IN (${communities.map(() => '?').join(',')})`,
    "m.account_state='active'",
    ...(id === undefined ? [] : ['m.id=?']),
    ...words.map(() => "LOCATE(?, LOWER(CONCAT_WS(' ',m.name,c.name)))>0"),
  ]
  const members = await rows<{
    id: string; name: string; community_id: string; district: string; count: number | string
    total_stars: number | string | null; completed_count: number | string
  }>(db, `
    WITH listed AS (
      SELECT m.id,m.name,m.community_id,c.name AS district,COALESCE(m.origin_community_id,m.community_id) AS origin
      FROM members m JOIN communities c ON c.id=m.community_id
      WHERE ${conditions.join(' AND ')}
      ORDER BY m.name,m.id,m.community_id LIMIT ? OFFSET ?
    ), trades AS (
      SELECT community_id,id,'service' AS kind,payer_id AS first_id,provider_id AS second_id
      FROM services WHERE state='settled'
      UNION ALL
      SELECT community_id,id,'exchange' AS kind,proposer_id,owner_id
      FROM exchanges WHERE state='completed'
    ), participants AS (
      SELECT community_id,first_id AS member_id FROM trades
      UNION ALL
      SELECT community_id,second_id FROM trades
    ), activity AS (
      SELECT p.member_id,m.origin,COUNT(*) AS completed_count FROM participants p
      JOIN members pm ON (pm.community_id,pm.id)=(p.community_id,p.member_id)
      JOIN listed m ON m.id=p.member_id AND m.origin=COALESCE(pm.origin_community_id,pm.community_id)
      GROUP BY p.member_id,m.origin
    ), scores AS (
      SELECT r.subject_id,m.origin,COUNT(*) AS count,SUM(r.stars) AS total_stars
      FROM ratings r JOIN trades t ON (t.community_id,t.kind,t.id)=(r.community_id,r.kind,r.trade_id)
      JOIN members subject ON (subject.community_id,subject.id)=(r.community_id,r.subject_id)
      JOIN listed m ON m.id=r.subject_id AND m.origin=COALESCE(subject.origin_community_id,subject.community_id)
      LEFT JOIN disputes d ON (d.community_id,d.kind,d.trade_id)=(r.community_id,r.kind,r.trade_id)
      WHERE (d.trade_id IS NULL OR d.outcome='restore')
      GROUP BY r.subject_id,m.origin
    )
    SELECT m.id,m.name,m.community_id,m.district,COALESCE(s.count,0) AS count,s.total_stars,COALESCE(a.completed_count,0) AS completed_count
    FROM listed m LEFT JOIN scores s ON (s.subject_id,s.origin)=(m.id,m.origin)
    LEFT JOIN activity a ON (a.member_id,a.origin)=(m.id,m.origin)
    ORDER BY m.name,m.id,m.community_id`, [...communities, ...(id === undefined ? [] : [id]), ...words, limit, offset])
  return members.map(({ total_stars, ...member }) => ({
    ...member,
    count: Number(member.count),
    score: total_stars == null ? null : Number(total_stars) / Number(member.count),
    completed_count: Number(member.completed_count),
  }))
}

function directoryDistricts(actor: Actor, district: unknown) {
  if (district === undefined) return [...new Set([...hongKongDistrictIds, actor.community_id])]
  return [district === actor.community_id ? actor.community_id : requiredDistrict(district)]
}

export async function memberDirectory(db: Db, actor: Actor, query: Record<string, unknown>) {
  const search = query.search ?? ''
  if (typeof search !== 'string' || search.length > 100) fail(400, 'invalid_search')
  const page = Number(query.page ?? 1)
  const size = 25
  if (!Number.isSafeInteger(page) || page < 1 || page > Math.floor(Number.MAX_SAFE_INTEGER / size)) fail(400, 'invalid_page')
  const members = await memberReputations(db, directoryDistricts(actor, query.district), {
    search, offset: (page - 1) * size, limit: size + 1,
  })
  return { members: members.slice(0, size), has_more: members.length > size }
}

export async function reputation(db: Db, actor: Actor, id: string, district?: unknown) {
  const scope = district === undefined ? [actor.community_id] : directoryDistricts(actor, district)
  const [member] = await memberReputations(db, scope, { id, limit: 1 })
  if (!member) fail(404, 'member_not_found')
  return member
}
