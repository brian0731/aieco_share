import { authenticate, audit, bearerDigest, boundedText, database, fail, jsonInput, lockMembership, memberDistricts, rows, transaction, uuid, type Db } from '../../utils/database'
import { changeService, matchHelp, publishHelp, updateServiceContact } from '../../utils/time-bank'
import { changeExchange, proposeExchange, publishItem, updateExchangeContact } from '../../utils/exchange'
import { changeRating, memberDirectory, memberReputations, reputation } from '../../utils/ratings'
import { loginMember, loginRateLimit, registerMember } from '../../utils/member-auth'
import { sendRegistrationCode, verifyMemberPhone } from '../../utils/whatsapp-verification'
import { hongKongDistrictIds } from '../../utils/districts'
import { adminDashboard, adminDisputeDistrictIds, adminMemberPage, adminMemberPhone, adminSectionPage } from '../../utils/admin-dashboard'
import { adminExcelSheet, downloadAdminExcel, excelSheet } from '../../utils/admin-export'
import { sections, statusKey, type SectionKey } from '../../../app/utils/admin-display'
import { changeMemberSettings } from '../../utils/member-settings'
import { reportContent, resolveReport } from '../../utils/moderation'
import { checkChatModeration, prepareMemberMessage } from '../../utils/member-chat'
import { adminAuth } from '../../utils/admin-auth'

async function publicBoard(db: Db, communities: readonly string[]) {
  const districtParameters = communities.map(() => '?').join(',')
  const [posts, items] = await Promise.all([
    rows(db, `SELECT p.id,p.community_id,p.kind,p.title,p.area,p.minutes,p.withdrawn,p.created_at,
      p.author_id,m.name AS author,COALESCE(m.origin_community_id,m.community_id) AS author_origin,
      (SELECT s.state FROM services s WHERE s.community_id=p.community_id AND s.post_id=p.id AND s.state<>'cancelled' LIMIT 1) AS match_state,
      EXISTS(SELECT 1 FROM services s WHERE s.community_id=p.community_id AND s.post_id=p.id AND s.state<>'cancelled') AS matched
      FROM help_posts p JOIN members m ON (m.community_id,m.id)=(p.community_id,p.author_id)
      WHERE p.community_id IN (${districtParameters}) AND m.account_state='active'
        AND (p.withdrawn=FALSE OR (p.admin_hidden=FALSE AND p.public_withdrawn_at > UTC_TIMESTAMP(6) - INTERVAL 1 MONTH
          AND (SELECT show_withdrawn_listings FROM app_settings WHERE id=1)=TRUE))
      ORDER BY COALESCE(p.public_withdrawn_at,p.created_at) DESC,p.community_id,p.id DESC`, [...communities]),
    rows(db, `SELECT i.id,i.community_id,i.owner_id,i.title,i.wanted,i.area,i.withdrawn,
      (i.reserved_by IS NOT NULL) AS reserved,COALESCE(m.origin_community_id,m.community_id) AS owner_origin,m.name AS owner
      FROM items i JOIN members m ON (m.community_id,m.id)=(i.community_id,i.owner_id)
      WHERE i.community_id IN (${districtParameters}) AND m.account_state='active'
        AND (i.withdrawn=FALSE AND i.exchanged=0 OR i.withdrawn=TRUE AND i.admin_hidden=FALSE AND i.public_withdrawn_at > UTC_TIMESTAMP(6) - INTERVAL 1 MONTH
          AND (SELECT show_withdrawn_listings FROM app_settings WHERE id=1)=TRUE)
      ORDER BY COALESCE(i.public_withdrawn_at,i.created_at) DESC,i.community_id,i.id DESC`, [...communities]),
  ])
  return { posts, items, fetchedAt: new Date().toISOString() }
}

export default defineEventHandler(async (event) => {
  const db = database(event)
  const [resource, id, action, ...extra] = (getRouterParam(event, 'path') ?? '').split('/')
  if (extra.length) fail(404, 'unknown_route')
  if (resource === 'admin-auth' && id && !action) return adminAuth(event, id)
  if (event.method === 'GET' && resource === 'board' && !id) {
    setResponseHeader(event, 'Cache-Control', 'no-store')
    return publicBoard(db, [...hongKongDistrictIds, 'demo'])
  }
  if (event.method === 'POST' && resource === 'moderation' && id === 'chat' && !action) {
    setResponseHeader(event, 'Cache-Control', 'no-store')
    return checkChatModeration(db, await jsonInput(event))
  }
  if (event.method === 'POST' && resource === 'moderation' && id === 'block-report' && !action) {
    loginRateLimit(event)
    const input = await jsonInput(event, 32768)
    return transaction(db, conn => reportContent(conn, null, input))
  }
  if (event.method === 'POST' && resource === 'auth' && !action) {
    setResponseHeader(event, 'Cache-Control', 'no-store')
    if (id === 'logout') {
      await db.execute('DELETE FROM member_sessions WHERE token_hash=?', [bearerDigest(event)])
      return { ok: true }
    }
    if (id === 'whatsapp-code') {
      loginRateLimit(event)
      return sendRegistrationCode(db, await jsonInput(event))
    }
    if (id === 'register' || id === 'login') {
      loginRateLimit(event)
      const input = await jsonInput(event)
      if (id === 'register') return registerMember(db, input)
      return loginMember(db, input)
    }
  }
  const actor = await authenticate(event, db)
  const community = actor.community_id
  if (event.method === 'POST' && resource === 'account' && !action &&
      (id === 'whatsapp-code' || id === 'whatsapp-verify')) {
    loginRateLimit(event)
    const input = await jsonInput(event)
    if (id === 'whatsapp-code') return sendRegistrationCode(db, input, actor)
    return verifyMemberPhone(db, actor, input)
  }
  if (event.method === 'GET' && resource === 'members' && !action) {
    const query = getQuery(event)
    if (!id) return memberDirectory(db, actor, query)
    return reputation(db, actor, boundedText(id, 36, 'invalid_member'), query.district)
  }
  if (event.method === 'GET' && resource === 'admin') {
    if (actor.role !== 'admin') fail(403, 'admin_required')
    const query = getQuery(event)
    if (!id && !action) return adminDashboard(db, actor)
    if (id === 'overview' && action === 'export') {
      const data = await adminDashboard(db, actor)
      const summary = excelSheet('總覽', ['項目', '數量或設定'], [
        ['待處理內容舉報', data.reports.filter(row => row.state === 'pending').length],
        ['待處理申訴', data.disputes.filter(row => !row.outcome).length],
        ['進行中服務', data.services.filter(row => row.state === 'agreement' || row.state === 'pending').length],
        ['保留中交收', data.exchanges.filter(row => statusKey('exchanges', row) === 'reserved').length],
        ['成員', data.districts.reduce((total, district) => total + district.count, 0)],
        ['App 顯示已下架項目', data.show_withdrawn_listings ? '開啟' : '關閉'],
      ])
      return downloadAdminExcel(event, id, [summary, excelSheet('地區成員', ['地區', '成員數量'], data.districts.map(row => [row.name, row.count]))])
    }
    if (id === 'members') {
      if (action === 'export') {
        const { members } = await adminMemberPage(db, actor, query, true)
        return downloadAdminExcel(event, id, [adminExcelSheet(id, members)])
      }
      if (action) return adminMemberPhone(db, actor, action, query.district)
      return adminMemberPage(db, actor, query)
    }
    if (Object.hasOwn(sections, id) && (!action || action === 'export')) {
      const section = id as Exclude<SectionKey, 'members'>
      const page = await adminSectionPage(db, actor, section, query, action === 'export')
      if (action === 'export') return downloadAdminExcel(event, id, [adminExcelSheet(section, page.records)])
      return page
    }
    fail(404, 'unknown_route')
  }
  if (event.method === 'GET' && !id && resource === 'home') {
    const { origin, districts } = await memberDistricts(db, actor)
    const scope = districts.map(() => '?').join(',')
    const [[account], board, services, entries, members, exchanges, ratings, disputes] = await Promise.all([
      rows(db, `SELECT m.community_id,m.id,m.name,m.role,original.balance,
        mc.verified_phone IS NOT NULL AS whatsapp_verified,
        mc.verified_phone AS verified_whatsapp_phone,
        c.minutes - c.repaid_minutes AS opening_credit_remaining
        FROM members m JOIN members original
          ON original.community_id=COALESCE(m.origin_community_id,m.community_id) AND original.id=m.id
        LEFT JOIN time_opening_credits c
          ON (c.community_id,c.member_id)=(original.community_id,original.id) AND c.applied_at IS NOT NULL
        LEFT JOIN member_credentials mc ON (mc.community_id,mc.member_id)=(m.community_id,m.id)
        WHERE m.community_id=? AND m.id=?`, [community, actor.id]),
      publicBoard(db, [...new Set([...hongKongDistrictIds, 'demo', community])]),
      rows(db, `SELECT s.*,p.title,p.area,p.kind AS post_kind,payer.name AS payer_name,provider.name AS provider_name,
        EXISTS(SELECT 1 FROM service_confirmation_locations loc
          WHERE (loc.community_id,loc.service_id,loc.member_id)=(s.community_id,s.id,?) AND loc.accuracy IS NOT NULL) AS my_location_saved,
        own_contact.phone AS my_contact,other_contact.phone AS partner_contact FROM services s JOIN help_posts p
        ON (p.community_id,p.id)=(s.community_id,s.post_id)
        JOIN members payer ON (payer.community_id,payer.id)=(s.community_id,s.payer_id)
        JOIN members provider ON (provider.community_id,provider.id)=(s.community_id,s.provider_id)
        LEFT JOIN service_contacts own_contact ON (own_contact.community_id,own_contact.service_id,own_contact.member_id)=(s.community_id,s.id,?)
        LEFT JOIN service_contacts other_contact ON (other_contact.community_id,other_contact.service_id)=(s.community_id,s.id)
          AND other_contact.member_id=IF(s.payer_id=?,s.provider_id,s.payer_id)
          AND EXISTS (SELECT 1 FROM members active_member WHERE active_member.id=other_contact.member_id
            AND active_member.account_state='active'
            AND COALESCE(active_member.origin_community_id,active_member.community_id)=IF(s.payer_id=?,COALESCE(provider.origin_community_id,provider.community_id),COALESCE(payer.origin_community_id,payer.community_id)))
        WHERE s.community_id IN (${scope}) AND (s.payer_id=? OR s.provider_id=?)
        ORDER BY s.updated_at IS NULL, s.updated_at DESC,s.id DESC LIMIT 100`, [actor.id, actor.id, actor.id, actor.id, ...districts, actor.id, actor.id]),
      rows<{ delta: number | string, entry_order: number }>(db, `SELECT e.service_id,e.kind,e.delta,j.created_at,p.title,0 AS entry_order
        FROM time_entries e JOIN time_journals j USING(community_id,service_id,kind)
        JOIN services s ON (s.community_id,s.id)=(e.community_id,e.service_id)
        JOIN help_posts p ON (p.community_id,p.id)=(s.community_id,s.post_id)
        WHERE e.community_id IN (${scope}) AND e.member_id=?
        UNION ALL
        SELECT e.service_id,IF(e.kind='settlement','opening_credit_repayment','opening_credit_repayment_reversal'),
          CAST(j.opening_credit_repayment AS SIGNED) * IF(e.kind='settlement',-1,1),j.created_at,p.title,1
        FROM time_entries e JOIN time_journals j USING(community_id,service_id,kind)
        JOIN services s ON (s.community_id,s.id)=(e.community_id,e.service_id) AND s.provider_id=e.member_id
        JOIN help_posts p ON (p.community_id,p.id)=(s.community_id,s.post_id)
        WHERE e.community_id IN (${scope}) AND e.member_id=? AND j.opening_credit_repayment>0
        UNION ALL
        SELECT NULL,'opening_credit',minutes,applied_at,NULL,0 FROM time_opening_credits
        WHERE community_id=? AND member_id=? AND applied_at IS NOT NULL
        ORDER BY created_at DESC,service_id DESC,entry_order,kind DESC LIMIT 100`,
        [...districts, actor.id, ...districts, actor.id, origin, actor.id]),
      memberReputations(db, [community], { limit: 100 }),
      rows(db, `SELECT e.*,e.expires_at<=UTC_TIMESTAMP(6) AS expired,
        o.title AS offered_title,w.title AS wanted_title,own_contact.phone AS my_contact,other_contact.phone AS partner_contact FROM exchanges e
        JOIN items o ON (o.community_id,o.id)=(e.offered_community_id,e.offered_id)
        JOIN items w ON (w.community_id,w.id)=(e.community_id,e.wanted_id)
        LEFT JOIN exchange_contacts own_contact ON (own_contact.community_id,own_contact.exchange_id,own_contact.member_id)=(e.community_id,e.id,?) AND e.state='reserved' AND e.expires_at>UTC_TIMESTAMP(6)
        LEFT JOIN exchange_contacts other_contact ON (other_contact.community_id,other_contact.exchange_id)=(e.community_id,e.id)
          AND other_contact.member_id=IF(e.proposer_id=?,e.owner_id,e.proposer_id) AND e.state='reserved' AND e.expires_at>UTC_TIMESTAMP(6)
          AND EXISTS (SELECT 1 FROM members cm JOIN members active ON active.id=cm.id
            AND COALESCE(active.origin_community_id,active.community_id)=COALESCE(cm.origin_community_id,cm.community_id)
            AND active.account_state='active' WHERE cm.community_id=e.community_id AND cm.id=other_contact.member_id)
        WHERE e.community_id IN (${scope}) AND (e.proposer_id=? OR e.owner_id=?)
        ORDER BY CASE e.state WHEN 'proposed' THEN 0 WHEN 'reserved' THEN 1 WHEN 'completed' THEN 2 ELSE 3 END,
          e.completed_at DESC,e.id DESC LIMIT 100`, [actor.id, actor.id, ...districts, actor.id, actor.id]),
      rows(db, `SELECT kind,trade_id,stars FROM ratings WHERE community_id IN (${scope}) AND reviewer_id=? LIMIT 200`, [...districts, actor.id]),
      rows(db, `SELECT d.kind,d.trade_id,d.reason,d.outcome,d.resolution_reason FROM disputes d
        LEFT JOIN services s ON d.kind='service' AND (s.community_id,s.id)=(d.community_id,d.trade_id)
        LEFT JOIN exchanges e ON d.kind='exchange' AND (e.community_id,e.id)=(d.community_id,d.trade_id)
        WHERE d.community_id IN (${scope}) AND ? IN (s.payer_id,s.provider_id,e.proposer_id,e.owner_id) LIMIT 200`,
        [...districts, actor.id]),
    ])
    return {
      ...board, account, services,
      entries: entries.map(({ entry_order, ...entry }) => ({
        ...entry, delta: Number(entry.delta),
      })),
      members, exchanges, ratings, disputes,
    }
  }
  if (event.method !== 'POST') fail(404, 'unknown_route')
  const input = await jsonInput(event, resource === 'reports' && !id ? 32768 : undefined)
  if (resource === 'admin-settings' && id === 'withdrawn-visibility' && !action) {
    if (actor.role !== 'admin') fail(403, 'admin_required')
    if (input.visible !== 'true' && input.visible !== 'false') fail(400, 'invalid_visibility')
    const visible = input.visible === 'true'
    return transaction(db, async conn => {
      await lockMembership(conn, actor)
      const current = await authenticate(event, conn)
      if (current.id !== actor.id || current.community_id !== community || current.role !== 'admin') fail(401, 'invalid_token')
      const [settings] = await rows<{ show_withdrawn_listings: number }>(conn,
        'SELECT show_withdrawn_listings FROM app_settings WHERE id=1 FOR UPDATE')
      if (!settings) fail(503, 'settings_unavailable')
      if (Boolean(settings.show_withdrawn_listings) !== visible) {
        await conn.execute('UPDATE app_settings SET show_withdrawn_listings=? WHERE id=1', [visible])
        await audit(conn, actor, 'withdrawn_visibility', 'app_settings', visible ? '顯示已下架刊登' : '隱藏已下架刊登')
      }
      return { visible }
    })
  }
  if ((resource === 'admin-posts' || resource === 'admin-items') && id && (action === 'withdraw' || action === 'hide')) {
    if (actor.role !== 'admin') fail(403, 'admin_required')
    const district = input.community_id
    if (typeof district !== 'string' || !adminDisputeDistrictIds(actor).includes(district)) fail(400, 'invalid_district')
    const reason = boundedText(input.reason, 400, 'reason_required')
    const listingId = uuid(id)
    const table = resource === 'admin-posts' ? 'help_posts' : 'items'
    return transaction(db, async conn => {
      await lockMembership(conn, actor)
      const current = await authenticate(event, conn)
      if (current.id !== actor.id || current.community_id !== community || current.role !== 'admin') fail(401, 'invalid_token')
      const [listing] = await rows<{ withdrawn: number, admin_hidden: number }>(conn,
        `SELECT withdrawn,admin_hidden FROM ${table} WHERE community_id=? AND id=? FOR UPDATE`, [district, listingId])
      if (!listing) fail(404, 'content_not_found')
      if (action === 'hide') {
        if (!listing.withdrawn) fail(409, 'listing_not_withdrawn')
        if (!listing.admin_hidden) {
          await conn.execute(`UPDATE ${table} SET admin_hidden=TRUE WHERE community_id=? AND id=?`, [district, listingId])
          await audit(conn, actor, resource === 'admin-posts' ? 'admin_hide_post' : 'admin_hide_item', listingId, `${district}: ${reason}`)
        }
      } else if (!listing.withdrawn) {
        await conn.execute(`UPDATE ${table} SET withdrawn=TRUE,public_withdrawn_at=UTC_TIMESTAMP(6) WHERE community_id=? AND id=?`, [district, listingId])
        await audit(conn, actor, resource === 'admin-posts' ? 'admin_withdraw_post' : 'admin_withdraw_item', listingId, `${district}: ${reason}`)
      }
      return { ok: true }
    })
  }
  if (resource === 'reports' && !id && !action) {
    return transaction(db, async conn => {
      await lockMembership(conn, actor)
      const current = await authenticate(event, conn)
      if (current.id !== actor.id || current.community_id !== actor.community_id) fail(401, 'invalid_token')
      return reportContent(conn, actor, input)
    })
  }
  if (resource === 'reports' && id && action === 'resolve') {
    if (actor.role !== 'admin') fail(403, 'admin_required')
    return transaction(db, conn => resolveReport(conn, actor, id, input))
  }
  const accountAction = resource === 'account' && id && !action
  const postingAction = resource === 'posts' || resource === 'items' || (resource === 'exchanges' && !id)
  if (resource === 'account' && (id === 'password' || id === 'delete') && !action) loginRateLimit(event)
  const chatAction = resource === 'chat' && id === 'messages' && !action
  if (accountAction || postingAction || chatAction) {
    return transaction(db, async conn => {
      const member = await lockMembership(conn, actor)
      const current = await authenticate(event, conn)
      if (current.id !== actor.id || current.community_id !== community) fail(401, 'invalid_token')
      if (accountAction) return changeMemberSettings(conn, member, id, input)
      if (chatAction) return prepareMemberMessage(conn, member, input)
      if (resource === 'posts' && !id) return publishHelp(conn, actor, input)
      if (resource === 'posts' && action === 'match') {
        const target = input.community_id ?? community
        if (typeof target !== 'string' || ![...hongKongDistrictIds, 'demo', community].includes(target)) fail(400, 'invalid_district')
        if (target === community) return matchHelp(conn, actor, uuid(id), input)
        const origin = member.origin_community_id ?? member.community_id
        const [existing] = await rows<{ origin_community_id: string | null, account_state: string }>(conn,
          'SELECT origin_community_id,account_state FROM members WHERE community_id=? AND id=? FOR UPDATE', [target, member.id])
        if (existing && ((existing.origin_community_id ?? target) !== origin || existing.account_state !== 'moved')) fail(409, 'district_conflict')
        if (!existing) {
          await conn.execute("INSERT INTO members (community_id,id,name,role,origin_community_id,account_state) VALUES (?,?,?,'member',?,'moved')", [target, member.id, member.name, origin])
        }
        return matchHelp(conn, { ...actor, community_id: target }, uuid(id), input)
      }
      if (resource === 'items' && !id) return publishItem(conn, actor, input)
      if (resource === 'exchanges' && !id) {
        const target = input.community_id ?? community
        if (typeof target !== 'string' || ![...hongKongDistrictIds, 'demo', community].includes(target)) fail(400, 'invalid_district')
        if (input.offered_community_id !== undefined && input.offered_community_id !== community) fail(400, 'invalid_district')
        if (target !== community) {
          const origin = member.origin_community_id ?? member.community_id
          const [existing] = await rows<{ origin_community_id: string | null, account_state: string }>(conn,
            'SELECT origin_community_id,account_state FROM members WHERE community_id=? AND id=? FOR UPDATE', [target, member.id])
          if (existing && ((existing.origin_community_id ?? target) !== origin || existing.account_state !== 'moved')) fail(409, 'district_conflict')
          if (!existing) await conn.execute("INSERT INTO members (community_id,id,name,role,origin_community_id,account_state) VALUES (?,?,?,'member',?,'moved')", [target, member.id, member.name, origin])
        }
        return proposeExchange(conn, { ...actor, community_id: target }, { ...input, offered_community_id: community })
      }
      fail(404, 'unknown_route')
    })
  }
  if ((resource !== 'services' && resource !== 'exchanges') || !action) fail(404, 'unknown_route')
  const tradeId = uuid(id)
  const kind = resource === 'services' ? 'service' : 'exchange'
  if (action === 'resolve') {
    if (actor.role !== 'admin') fail(403, 'admin_required')
    const district = input.community_id ?? community
    if (typeof district !== 'string' || !adminDisputeDistrictIds(actor).includes(district)) fail(400, 'invalid_district')
    return transaction(db, conn => changeRating(conn, actor, kind, tradeId, action, input, district))
  }
  let tradeDistrict: string | undefined
  if (actor.role === 'admin' && (kind === 'exchange' ? action === 'expire' : action === 'reverse')) {
    const district = input.community_id ?? community
    if (typeof district !== 'string' || !adminDisputeDistrictIds(actor).includes(district)) fail(400, 'invalid_district')
    tradeDistrict = district
  }
  let tradeActor = actor
  if (actor.role === 'member') {
    // Resolve the historical district before starting the transaction, so the
    // trade lock is acquired before establishing a transaction-wide read view.
    const { districts } = await memberDistricts(db, actor)
    if (districts.length > 1) {
      const participants = kind === 'service' ? 'payer_id,provider_id' : 'proposer_id,owner_id'
      const [trade] = await rows<{ community_id: string }>(db,
        `SELECT community_id FROM ${resource} WHERE id=? AND ? IN (${participants})
          AND community_id IN (${districts.map(() => '?').join(',')})
          ORDER BY community_id=? DESC LIMIT 1`, [tradeId, actor.id, ...districts, community])
      if (trade) tradeActor = { ...actor, community_id: trade.community_id }
    }
  }
  return transaction(db, async conn => {
    if (action === 'contact') {
      await lockMembership(conn, actor)
      const current = await authenticate(event, conn)
      if (current.id !== actor.id || current.community_id !== actor.community_id) fail(401, 'invalid_token')
      return kind === 'service' ? updateServiceContact(conn, tradeActor, tradeId, input) : updateExchangeContact(conn, tradeActor, tradeId, input)
    }
    if (action === 'rate' || action === 'dispute') {
      return changeRating(conn, tradeActor, kind, tradeId, action, input)
    }
    return kind === 'exchange'
      ? changeExchange(conn, tradeActor, tradeId, action, tradeDistrict)
      : changeService(conn, tradeActor, tradeId, action, input, tradeDistrict)
  })
})
