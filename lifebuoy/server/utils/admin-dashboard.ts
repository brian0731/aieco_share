import { displayValue, sections, sortByCreatedAt, type AdminRow, type SectionKey } from '../../app/utils/admin-display'
import { boundedText, fail, rows, type Actor, type Db } from './database'
import { hongKongDistrictIds } from './districts'
import { reportQueue } from './moderation'

function memberDistrictIds(actor: Actor) {
  return [...new Set<string>([...hongKongDistrictIds, actor.community_id])]
}

export function adminDisputeDistrictIds(actor: Actor) {
  return [...new Set([...memberDistrictIds(actor), 'demo'])]
}

async function adminMemberDistricts(db: Db, actor: Actor) {
  const ids = memberDistrictIds(actor)
  const districts = await rows<{ id: string, name: string, count: number }>(db, `
    SELECT c.id,c.name,COUNT(m.id) AS count
    FROM communities c LEFT JOIN members m ON m.community_id=c.id AND m.account_state='active'
    WHERE c.id IN (${ids.map(() => '?').join(',')})
    GROUP BY c.id,c.name`, ids)
  const byId = new Map(districts.map(district => [district.id, district]))
  return ids.flatMap(id => {
    const district = byId.get(id)
    return district ? [{ ...district, count: Number(district.count) }] : []
  })
}

export function adminDateOrder(value: unknown) {
  if (value === undefined || value === 'desc') return 'desc'
  if (value === 'asc') return 'asc'
  fail(400, 'invalid_sort')
}

export async function adminMemberPage(db: Db, actor: Actor, input: Record<string, unknown>, all = false) {
  const district = input.district
  const ids = memberDistrictIds(actor)
  if (district !== undefined && (typeof district !== 'string' || !ids.includes(district))) {
    fail(400, 'invalid_district')
  }
  const search = input.search ?? ''
  if (typeof search !== 'string' || search.length > 100) fail(400, 'invalid_search')
  const requestedPage = Number(input.page ?? '1')
  if (!Number.isSafeInteger(requestedPage) || requestedPage < 1) fail(400, 'invalid_page')
  const pageSize = 10
  const scope = district === undefined ? ids : [district]
  const words = search.toLowerCase().trim().split(/\s+/).filter(Boolean)
  const conditions = [
    `m.community_id IN (${scope.map(() => '?').join(',')})`,
    "m.account_state='active'",
    ...words.map(() => "LOCATE(?, LOWER(CONCAT_WS(' ', m.name, mc.username, c.name))) > 0"),
  ]
  const from = `FROM members m JOIN communities c ON c.id=m.community_id
    JOIN members original ON original.community_id=COALESCE(m.origin_community_id,m.community_id) AND original.id=m.id
    LEFT JOIN member_credentials mc ON (mc.community_id,mc.member_id)=(m.community_id,m.id)
    WHERE ${conditions.join(' AND ')}`
  const params = [...scope, ...words]
  const select = `SELECT m.id,m.community_id,m.name,m.role,original.balance,c.name AS district,mc.username,
      original.created_at ${from}`
  const order = `ORDER BY original.created_at IS NULL,original.created_at ${adminDateOrder(input.sort)},m.name,m.community_id,m.id`
  if (all) {
    const members = await rows<AdminRow>(db, `${select} ${order}`, params)
    return { members, total: members.length, page: 1 }
  }
  const [total] = await rows<{ count: number }>(db, `SELECT COUNT(*) AS count ${from}`, params)
  const count = Number(total.count)
  const page = Math.min(requestedPage, Math.max(1, Math.ceil(count / pageSize)))
  const members = await rows<AdminRow>(db, `${select} ${order} LIMIT ? OFFSET ?`, [...params, pageSize, (page - 1) * pageSize])
  return { members, total: count, page }
}

export async function adminMemberPhone(db: Db, actor: Actor, id: string, district: unknown) {
  if (typeof district !== 'string' || !memberDistrictIds(actor).includes(district)) fail(400, 'invalid_district')
  const [member] = await rows<{ verified_phone: string | null }>(db,
    `SELECT mc.verified_phone FROM members m
      LEFT JOIN member_credentials mc ON (mc.community_id,mc.member_id)=(m.community_id,m.id)
      WHERE m.community_id=? AND m.id=? AND m.account_state='active'`,
    [district, boundedText(id, 36, 'invalid_member')])
  if (!member) fail(404, 'member_not_found')
  return member
}

export async function adminSectionRows(db: Db, actor: Actor, section: Exclude<SectionKey, 'members'>, preview = false) {
  if (section === 'reports') return reportQueue(db, actor, preview)
  const districts = adminDisputeDistrictIds(actor)
  const districtPlaceholders = districts.map(() => '?').join(',')
  const queries = {
    services: `SELECT s.*,p.title,p.area,c.name AS district,payer.name AS payer_name,provider.name AS provider_name
      FROM services s JOIN help_posts p ON (p.community_id,p.id)=(s.community_id,s.post_id)
      JOIN members payer ON (payer.community_id,payer.id)=(s.community_id,s.payer_id)
      JOIN members provider ON (provider.community_id,provider.id)=(s.community_id,s.provider_id)
      JOIN communities c ON c.id=s.community_id
      WHERE s.community_id IN (${districtPlaceholders}) ORDER BY s.created_at DESC,s.community_id,s.id DESC`,
    ledger: `SELECT j.*,p.title,m.name AS actor_name,s.minutes,c.name AS district
      FROM time_journals j JOIN services s ON (s.community_id,s.id)=(j.community_id,j.service_id)
      JOIN help_posts p ON (p.community_id,p.id)=(s.community_id,s.post_id)
      JOIN members m ON (m.community_id,m.id)=(j.actor_community_id,j.actor_id)
      JOIN communities c ON c.id=j.community_id
      WHERE j.community_id IN (${districtPlaceholders}) ORDER BY j.created_at DESC,j.community_id,j.service_id,j.kind`,
    posts: `SELECT p.*,m.name AS author_name,c.name AS district FROM help_posts p
      JOIN members m ON (m.community_id,m.id)=(p.community_id,p.author_id)
      JOIN communities c ON c.id=p.community_id
      WHERE p.community_id IN (${districtPlaceholders}) AND m.account_state<>'deleted' AND p.admin_hidden=FALSE
      ORDER BY p.created_at DESC,p.id DESC`,
    items: `SELECT i.*,m.name AS owner_name,c.name AS district FROM items i
      JOIN members m ON (m.community_id,m.id)=(i.community_id,i.owner_id)
      JOIN communities c ON c.id=i.community_id
      WHERE i.community_id IN (${districtPlaceholders}) AND m.account_state<>'deleted' AND i.admin_hidden=FALSE
      ORDER BY i.created_at DESC,i.id DESC`,
    exchanges: `SELECT e.id,e.community_id,e.offered_id,e.wanted_id,e.proposer_id,e.owner_id,e.meeting,e.state,e.expires_at,
      e.created_at,e.completed_at,e.expires_at<=UTC_TIMESTAMP(6) AS expired,c.name AS district,
      offered.title AS offered_title,wanted.title AS wanted_title,p.name AS proposer_name,o.name AS owner_name
      FROM exchanges e JOIN items offered ON (offered.community_id,offered.id)=(e.offered_community_id,e.offered_id)
      JOIN items wanted ON (wanted.community_id,wanted.id)=(e.community_id,e.wanted_id)
      JOIN members p ON (p.community_id,p.id)=(e.community_id,e.proposer_id)
      JOIN members o ON (o.community_id,o.id)=(e.community_id,e.owner_id)
      JOIN communities c ON c.id=e.community_id
      WHERE e.community_id IN (${districtPlaceholders})
      ORDER BY COALESCE(e.created_at,e.completed_at+INTERVAL 8 HOUR,e.expires_at+INTERVAL 8 HOUR) DESC,e.community_id,e.id DESC`,
    disputes: `SELECT d.*,m.name AS reporter_name,c.name AS district,
      COALESCE(p.title, CONCAT(o.title,' ⇄ ',w.title)) AS trade_title
      FROM disputes d JOIN members m ON (m.community_id,m.id)=(d.community_id,d.reporter_id)
      JOIN communities c ON c.id=d.community_id
      LEFT JOIN services s ON d.kind='service' AND (s.community_id,s.id)=(d.community_id,d.trade_id)
      LEFT JOIN help_posts p ON (p.community_id,p.id)=(s.community_id,s.post_id)
      LEFT JOIN exchanges e ON d.kind='exchange' AND (e.community_id,e.id)=(d.community_id,d.trade_id)
      LEFT JOIN items o ON (o.community_id,o.id)=(e.offered_community_id,e.offered_id)
      LEFT JOIN items w ON (w.community_id,w.id)=(e.community_id,e.wanted_id)
      WHERE d.community_id IN (${districtPlaceholders})
      ORDER BY d.outcome IS NULL DESC,d.created_at DESC,d.trade_id,d.community_id`,
    audit: `SELECT a.*,m.name AS actor_name,c.name AS district,
      COALESCE(p.title, CONCAT(o.title,' ⇄ ',w.title), removed_post.title, removed_item.title) AS target_title
      FROM audit_log a JOIN members m ON (m.community_id,m.id)=(a.community_id,a.actor_id)
      LEFT JOIN services s ON (s.community_id,s.id)=(COALESCE(a.target_community_id,a.community_id),a.target_id)
      LEFT JOIN help_posts p ON (p.community_id,p.id)=(s.community_id,s.post_id)
      LEFT JOIN exchanges e ON (e.community_id,e.id)=(COALESCE(a.target_community_id,a.community_id),a.target_id)
      LEFT JOIN items o ON (o.community_id,o.id)=(e.offered_community_id,e.offered_id)
      LEFT JOIN items w ON (w.community_id,w.id)=(e.community_id,e.wanted_id)
      LEFT JOIN help_posts removed_post ON a.action IN ('admin_withdraw_post','admin_hide_post') AND removed_post.id=a.target_id
        AND a.reason LIKE CONCAT(removed_post.community_id, ': %')
      LEFT JOIN items removed_item ON a.action IN ('admin_withdraw_item','admin_hide_item') AND removed_item.id=a.target_id
        AND a.reason LIKE CONCAT(removed_item.community_id, ': %')
      JOIN communities c ON c.id=COALESCE(a.target_community_id,removed_post.community_id,removed_item.community_id,a.community_id)
      WHERE a.community_id IN (${districtPlaceholders}) ORDER BY a.id DESC`,
  }
  return rows<AdminRow>(db, queries[section] + (preview ? ' LIMIT 100' : ''), districts)
}

export async function adminSectionPage(db: Db, actor: Actor, section: Exclude<SectionKey, 'members'>, input: Record<string, unknown>, all = false) {
  const order = adminDateOrder(input.sort)
  const search = input.search ?? ''
  if (typeof search !== 'string' || search.length > 100) fail(400, 'invalid_search')
  const requestedPage = Number(input.page ?? '1')
  if (!Number.isSafeInteger(requestedPage) || requestedPage < 1) fail(400, 'invalid_page')
  const words = search.toLowerCase().trim().split(/\s+/).filter(Boolean)
  const matching = (await adminSectionRows(db, actor, section)).filter(row => {
    const text = sections[section].columns.map(([field]) => displayValue(section, row, field)).join(' ').toLowerCase()
    return words.every(word => text.includes(word))
  })
  const sorted = sortByCreatedAt(matching, order)
  const pageSize = 10
  const page = Math.min(requestedPage, Math.max(1, Math.ceil(sorted.length / pageSize)))
  return { records: all ? sorted : sorted.slice((page - 1) * pageSize, page * pageSize), total: sorted.length, page }
}

export async function adminDashboard(db: Db, actor: Actor) {
  const scope = [actor.community_id]
  const [[community], [settings], members, services, ledger, posts, items, exchanges, disputes, audit, districts, reports] = await Promise.all([
    rows<{ name: string }>(db, 'SELECT name FROM communities WHERE id=?', scope),
    rows<{ show_withdrawn_listings: number }>(db, 'SELECT show_withdrawn_listings FROM app_settings WHERE id=1'),
    rows(db, `SELECT m.id,m.name,m.role,original.balance FROM members m
      JOIN members original ON original.community_id=COALESCE(m.origin_community_id,m.community_id) AND original.id=m.id
      WHERE m.community_id=? AND m.account_state='active' ORDER BY m.name,m.id LIMIT 100`, scope),
    adminSectionRows(db, actor, 'services', true),
    adminSectionRows(db, actor, 'ledger', true),
    adminSectionRows(db, actor, 'posts', true),
    adminSectionRows(db, actor, 'items', true),
    adminSectionRows(db, actor, 'exchanges', true),
    adminSectionRows(db, actor, 'disputes', true),
    adminSectionRows(db, actor, 'audit', true),
    adminMemberDistricts(db, actor),
    adminSectionRows(db, actor, 'reports', true),
  ])
  if (!settings) fail(503, 'settings_unavailable')
  return { community: community?.name, show_withdrawn_listings: Boolean(settings.show_withdrawn_listings), members, services, ledger, posts, items, exchanges, disputes, audit, districts, reports }
}
