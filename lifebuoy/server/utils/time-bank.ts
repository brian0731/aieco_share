import { type PoolConnection } from 'mysql2/promise'
import { randomUUID } from 'node:crypto'
import { type Actor, audit, boundedText, fail, minutes, rows, uuid } from './database'
import { blockDispute } from './ratings'
import { requireAllowedContent } from './moderation'

export type HelpPost = {
  id: string
  author_id: string
  kind: 'request' | 'offer' | 'free'
  title: string
  area: string
  minutes: number | null
  withdrawn: number
}
export type Service = {
  id: string
  minutes: number | null
  payer_id: string
  provider_id: string
  payer_agreed: number
  provider_agreed: number
  payer_confirmed: number
  provider_confirmed: number
  state: 'agreement' | 'pending' | 'settled' | 'cancelled' | 'reversed'
  completed_at: Date | null
}
type Input = Record<string, unknown>
type Coordinates = { latitude: number; longitude: number }
type SavedLocation = Coordinates & { member_id: string; accuracy: number | null }
const minimumConfirmationDistanceMeters = 5

function confirmationCoordinates(input: unknown): Coordinates & { accuracy: number } {
  if (!input || typeof input !== 'object') fail(400, 'confirmation_location_required')
  const { latitude, longitude, accuracy, captured_at } = input as Record<string, unknown>
  if (typeof latitude !== 'number' || !Number.isFinite(latitude) || Math.abs(latitude) > 90 ||
      typeof longitude !== 'number' || !Number.isFinite(longitude) || Math.abs(longitude) > 180 ||
      typeof accuracy !== 'number' || !Number.isFinite(accuracy) || accuracy <= 0 || accuracy > 100) {
    fail(400, 'confirmation_location_inaccurate')
  }
  if (typeof captured_at !== 'number' || !Number.isFinite(captured_at) || Math.abs(Date.now() - captured_at) > 60_000) {
    fail(400, 'confirmation_location_stale')
  }
  return { latitude, longitude, accuracy }
}

export function confirmationDistance(a: Coordinates, b: Coordinates) {
  const rad = Math.PI / 180
  const haversine = Math.sin((b.latitude - a.latitude) * rad / 2) ** 2 +
    Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) *
    Math.sin((b.longitude - a.longitude) * rad / 2) ** 2
  return 2 * 6_371_000 * Math.asin(Math.sqrt(Math.min(1, haversine)))
}

async function storeServiceLocation(db: PoolConnection, actor: Actor, id: string, location: unknown, replace = false) {
  const key = [actor.community_id, id, actor.id]
  if (location === undefined) return
  const [saved] = await rows<{ accuracy: number | null }>(db,
    'SELECT accuracy FROM service_confirmation_locations WHERE community_id=? AND service_id=? AND member_id=? FOR UPDATE', key)
  if (!replace && saved?.accuracy != null) return
  const { latitude, longitude, accuracy } = confirmationCoordinates(location)
  await db.execute(
    `INSERT INTO service_confirmation_locations (community_id,service_id,member_id,latitude,longitude,accuracy)
     VALUES (?,?,?,?,?,?)
     ON DUPLICATE KEY UPDATE latitude=VALUES(latitude),longitude=VALUES(longitude),accuracy=VALUES(accuracy)`,
    [...key, latitude, longitude, accuracy],
  )
}

export async function publishHelp(db: PoolConnection, actor: Actor, input: Input) {
  const id = uuid(input.id)
  const kind = input.kind
  if (kind !== 'request' && kind !== 'offer' && kind !== 'free') fail(400, 'invalid_kind')
  const title = boundedText(input.title, 120, 'invalid_title')
  const area = boundedText(input.area, 80, 'invalid_area')
  requireAllowedContent(title, area)
  const duration = kind === 'free' ? null : minutes(input.minutes)
  await db.execute(
    `INSERT INTO help_posts (community_id, id, author_id, kind, title, area, minutes, created_at)
     VALUES (?,?,?,?,?,?,?,UTC_TIMESTAMP(6)+INTERVAL 8 HOUR) ON DUPLICATE KEY UPDATE id = id`,
    [actor.community_id, id, actor.id, kind, title, area, duration],
  )
  const [post] = await rows<HelpPost>(db, 'SELECT * FROM help_posts WHERE community_id=? AND id=? FOR UPDATE', [actor.community_id, id])
  if (!post || post.author_id !== actor.id || post.kind !== kind || post.title !== title ||
      post.area !== area || post.minutes !== duration) fail(409, 'post_id_conflict')
  return { id }
}

export async function matchHelp(db: PoolConnection, actor: Actor, id: string, input: Input = {}) {
  const community = actor.community_id
  const [post] = await rows<HelpPost>(db, 'SELECT * FROM help_posts WHERE community_id=? AND id=? FOR UPDATE', [community, id])
  if (!post) fail(404, 'post_not_found')
  if (post.author_id === actor.id) fail(409, 'post_not_matchable')
  const free = post.kind === 'free'
  const agreed = input.minutes !== undefined
  if (free ? (agreed && input.minutes !== null) : (agreed && minutes(input.minutes) !== post.minutes)) fail(409, 'minutes_mismatch')
  const payer = post.kind === 'offer' ? actor.id : post.author_id
  const provider = post.kind === 'offer' ? post.author_id : actor.id
  const [existing] = await rows<Service>(db, "SELECT * FROM services WHERE community_id=? AND post_id=? AND state<>'cancelled' FOR UPDATE", [community, id])
  if (existing) {
    if (existing.payer_id !== payer || existing.provider_id !== provider) fail(409, 'already_matched')
    if (!free && ['agreement', 'pending'].includes(existing.state)) {
      await storeServiceLocation(db, actor, existing.id, input.location)
    }
    return existing
  }
  if (post.withdrawn) fail(409, 'post_not_matchable')
  // Cross-district memberships are mirrors; the original account holds the balance.
  if (!free) {
    const [membership] = await rows<{ origin: string }>(db,
      'SELECT COALESCE(origin_community_id,community_id) AS origin FROM members WHERE community_id=? AND id=?',
      [community, payer])
    if (!membership) fail(409, 'match_insufficient_balance')
    const [account] = await rows<{ balance: number }>(db,
      'SELECT balance FROM members WHERE community_id=? AND id=? FOR UPDATE', [membership.origin, payer])
    if (!account || post.minutes == null || account.balance < post.minutes) fail(409, 'match_insufficient_balance')
  }
  // The first service retains its original identifier for existing clients;
  // subsequent matches get new IDs so cancelled history remains intact.
  const [prior] = await rows<{ id: string }>(db, 'SELECT id FROM services WHERE community_id=? AND post_id=? LIMIT 1 FOR UPDATE', [community, id])
  const serviceId = prior ? randomUUID() : id
  await db.execute(
    `INSERT INTO services (community_id,id,post_id,payer_id,provider_id,minutes,payer_agreed,provider_agreed,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,UTC_TIMESTAMP(6)+INTERVAL 8 HOUR,UTC_TIMESTAMP(6))`,
    [community, serviceId, id, payer, provider, post.minutes, agreed && actor.id === payer, agreed && actor.id === provider],
  )
  if (!free) await storeServiceLocation(db, actor, serviceId, input.location)
  await audit(db, actor, 'match_service', serviceId)
  return lockService(db, actor, serviceId)
}

export async function lockService(db: PoolConnection, actor: Actor, id: string) {
  const [service] = await rows<Service>(db, 'SELECT * FROM services WHERE community_id=? AND id=? FOR UPDATE', [actor.community_id, id])
  if (!service) fail(404, 'service_not_found')
  return service
}

export async function updateServiceContact(db: PoolConnection, actor: Actor, id: string, input: Input) {
  const service = await lockService(db, actor, id)
  if (actor.id !== service.payer_id && actor.id !== service.provider_id) fail(403, 'participant_required')
  if (service.state !== 'agreement' && service.state !== 'pending') fail(409, 'contact_unavailable')
  if (typeof input.phone !== 'string') fail(400, 'invalid_phone')
  const phone = input.phone.trim().replace(/[\s()-]/g, '')
  if (phone && !/^\+?[0-9]{8,15}$/.test(phone)) fail(400, 'invalid_phone')
  if (!phone) {
    await db.execute('DELETE FROM service_contacts WHERE community_id=? AND service_id=? AND member_id=?', [actor.community_id, id, actor.id])
  } else {
    await db.execute(`INSERT INTO service_contacts (community_id,service_id,member_id,phone) VALUES (?,?,?,?)
      ON DUPLICATE KEY UPDATE phone=VALUES(phone),updated_at=UTC_TIMESTAMP(6)`, [actor.community_id, id, actor.id, phone])
  }
  await db.execute('UPDATE services SET updated_at=UTC_TIMESTAMP(6) WHERE community_id=? AND id=?', [actor.community_id, id])
  return { ok: true }
}

async function postJournal(db: PoolConnection, actor: Actor, service: Service, kind: 'settlement' | 'reversal', reason?: string, community = actor.community_id) {
  if (service.minutes == null) return
  const [debit, credit] = kind === 'settlement'
    ? [service.payer_id, service.provider_id]
    : [service.provider_id, service.payer_id]

  const balanceDistrict = new Map<string, string>()
  let debitBalance = 0
  for (const id of [debit, credit].sort()) {
    const [membership] = await rows<{ origin: string }>(db,
      'SELECT COALESCE(origin_community_id,community_id) AS origin FROM members WHERE community_id=? AND id=?',
      [community, id])
    if (!membership) fail(409, 'insufficient_balance')
    balanceDistrict.set(id, membership.origin)
    const [account] = await rows<{ balance: number }>(db,
      'SELECT balance FROM members WHERE community_id=? AND id=? FOR UPDATE', [membership.origin, id])
    if (!account) fail(409, 'insufficient_balance')
    if (id === debit) debitBalance = account.balance
  }
  const providerDistrict = balanceDistrict.get(service.provider_id)!

  // Member locks serialize changes to the provider's opening credit across services.
  let repayment = 0
  if (kind === 'settlement') {
    const [opening] = await rows<{ minutes: number, repaid_minutes: number }>(db,
      'SELECT minutes,repaid_minutes FROM time_opening_credits WHERE community_id=? AND member_id=? AND applied_at IS NOT NULL FOR UPDATE',
      [providerDistrict, service.provider_id])
    if (opening) repayment = Math.min(5, service.minutes, opening.minutes - opening.repaid_minutes)
  } else {
    const [settlement] = await rows<{ opening_credit_repayment: number }>(db,
      "SELECT opening_credit_repayment FROM time_journals WHERE community_id=? AND service_id=? AND kind='settlement' FOR UPDATE",
      [community, service.id])
    repayment = settlement?.opening_credit_repayment ?? 0
  }
  const repaymentDelta = kind === 'settlement' ? -repayment : repayment
  if (debitBalance < service.minutes - (kind === 'reversal' ? repayment : 0)) {
    fail(409, 'insufficient_balance')
  }

  await db.execute(
    'INSERT INTO time_journals (community_id,service_id,kind,actor_community_id,actor_id,reason,opening_credit_repayment,created_at) VALUES (?,?,?,?,?,?,?,UTC_TIMESTAMP(6)+INTERVAL 8 HOUR)',
    [community, service.id, kind, actor.community_id, actor.id, reason ?? null, repayment],
  )
  for (const [owner, delta] of [[debit, -service.minutes], [credit, service.minutes]] as const) {
    await db.execute(
      'INSERT INTO time_entries (community_id,service_id,kind,member_id,delta) VALUES (?,?,?,?,?)',
      [community, service.id, kind, owner, delta],
    )
    await db.execute('UPDATE members SET balance=balance+? WHERE community_id=? AND id=?',
      [delta + (owner === service.provider_id ? repaymentDelta : 0), balanceDistrict.get(owner), owner])
  }
  if (repayment) {
    await db.execute('UPDATE time_opening_credits SET repaid_minutes=repaid_minutes-? WHERE community_id=? AND member_id=?',
      [repaymentDelta, providerDistrict, service.provider_id])
  }
}

export async function changeService(db: PoolConnection, actor: Actor, id: string, action: string, input: Input, community = actor.community_id) {
  const tradeActor = { ...actor, community_id: community }
  const service = await lockService(db, tradeActor, id)
  const payer = service.payer_id === actor.id
  if (action === 'reverse') {
    if (actor.role !== 'admin') fail(403, 'admin_required')
    if (service.minutes == null) fail(409, 'service_has_no_time_transfer')
    const reason = boundedText(input.reason, 500, 'reason_required')
    if (service.state === 'reversed') {
      const [prior] = await rows<{ reason: string }>(db,
        "SELECT reason FROM time_journals WHERE community_id=? AND service_id=? AND kind='reversal'", [community, id])
      if (prior?.reason !== reason) fail(409, 'already_reversed')
      return service
    }
    if (service.state !== 'settled') fail(409, 'service_not_settled')
    await postJournal(db, actor, service, 'reversal', reason, community)
    await db.execute("UPDATE services SET state='reversed',updated_at=UTC_TIMESTAMP(6) WHERE community_id=? AND id=?", [community, id])
    await audit(db, actor, 'reverse_service', id, reason, community)
    return lockService(db, tradeActor, id)
  }
  if (!payer && service.provider_id !== actor.id) fail(403, 'participant_required')
  if (action === 'cancel') {
    if (service.state === 'cancelled') return service
    if (service.state !== 'agreement' && service.state !== 'pending') fail(409, 'service_not_cancellable')
    await db.execute("UPDATE services SET state='cancelled',updated_at=UTC_TIMESTAMP(6) WHERE community_id=? AND id=?", [community, id])
    await db.execute('DELETE FROM service_contacts WHERE community_id=? AND service_id=?', [community, id])
    await db.execute('DELETE FROM service_confirmation_locations WHERE community_id=? AND service_id=?', [community, id])
    await audit(db, actor, 'cancel_service', id)
    return lockService(db, actor, id)
  }
  await blockDispute(db, actor, 'service', id)
  if (service.minutes == null ? input.minutes !== null : minutes(input.minutes) !== service.minutes) fail(409, 'minutes_mismatch')
  if (action === 'location') {
    if (service.minutes == null || !['agreement', 'pending'].includes(service.state)) fail(409, 'not_awaiting_confirmation')
    if (input.location === undefined) fail(400, 'confirmation_location_required')
    await storeServiceLocation(db, actor, id, input.location, true)
    const field = payer ? 'payer_confirmed' : 'provider_confirmed'
    if (service[field]) {
      await db.execute(`UPDATE services SET ${field}=0 WHERE community_id=? AND id=?`, [community, id])
    }
    return { ok: true }
  }
  if (action === 'agree') {
    const field = payer ? 'payer_agreed' : 'provider_agreed'
    if (service.minutes != null && ['agreement', 'pending'].includes(service.state)) {
      await storeServiceLocation(db, actor, id, input.location)
    }
    if (service[field]) return service
    if (service.state !== 'agreement') fail(409, 'not_awaiting_agreement')
    await db.execute(`UPDATE services SET ${field}=1 WHERE community_id=? AND id=?`, [community, id])
    if (payer ? service.provider_agreed : service.payer_agreed) {
      await db.execute("UPDATE services SET state='pending' WHERE community_id=? AND id=?", [community, id])
    }
  } else if (action === 'confirm') {
    if (service.state === 'settled') return service
    if (service.state !== 'pending') fail(409, 'not_awaiting_confirmation')
    const field = payer ? 'payer_confirmed' : 'provider_confirmed'
    if (service[field]) return service
    const partnerConfirmed = payer ? service.provider_confirmed : service.payer_confirmed
    if (service.minutes != null) {
      await storeServiceLocation(db, actor, id, input.location)
      const locations = await rows<SavedLocation>(db,
        'SELECT member_id,latitude,longitude,accuracy FROM service_confirmation_locations WHERE community_id=? AND service_id=? FOR UPDATE',
        [community, id])
      const location = locations.find(row => row.member_id === actor.id)
      if (location?.accuracy == null) fail(400, 'confirmation_location_required')
      const partner = locations.find(row => row.member_id === (payer ? service.provider_id : service.payer_id))
      if (partner?.accuracy == null) fail(409, 'partner_confirmation_location_required')
      const distance = confirmationDistance(location, partner)
      if (distance <= minimumConfirmationDistanceMeters) fail(409, 'confirmation_locations_too_close')
      if (distance - location.accuracy - partner.accuracy <= minimumConfirmationDistanceMeters) {
        fail(409, 'confirmation_distance_uncertain')
      }
    }
    await db.execute(`UPDATE services SET ${field}=1 WHERE community_id=? AND id=?`, [community, id])
    if (partnerConfirmed) {
      await postJournal(db, actor, service, 'settlement')
      await db.execute(
        "UPDATE services SET state='settled', completed_at=UTC_TIMESTAMP(6) WHERE community_id=? AND id=?",
        [community, id],
      )
      await db.execute('DELETE FROM service_contacts WHERE community_id=? AND service_id=?', [community, id])
      await db.execute('DELETE FROM service_confirmation_locations WHERE community_id=? AND service_id=?', [community, id])
      await audit(db, actor, 'settle_service', id)
    }
  } else {
    fail(404, 'unknown_action')
  }
  await db.execute('UPDATE services SET updated_at=UTC_TIMESTAMP(6) WHERE community_id=? AND id=?', [community, id])
  await audit(db, actor, action + '_service', id)
  return lockService(db, actor, id)
}
