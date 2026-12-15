import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { test } from 'node:test'
import mysql from 'mysql2/promise'

test('Nitro and InnoDB time bank', { timeout: 60_000 }, async t => {
  const url = new URL(process.env.NUXT_DATABASE_URL ?? 'invalid:')
  assert.equal(url.hostname, '127.0.0.1')
  assert.equal(url.pathname, '/lifebuoy_test', 'Use the dedicated disposable test database')
  const db = await mysql.createConnection(url.href)
  t.after(() => db.end())
  const [[{ version }]] = await db.query('SELECT VERSION() AS version')
  t.diagnostic(`Database server: ${version}`)
  const port = Number(process.env.LIFEBUOY_TEST_PORT ?? 3391)
  const base = `http://127.0.0.1:${port}/api/v1/`
  const app = spawn(process.execPath, ['.output/server/index.mjs'], {
    env: { ...process.env, NITRO_HOST: '127.0.0.1', NITRO_PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const exited = once(app, 'exit')
  t.after(async () => {
    app.kill()
    await exited
  })
  let logs = ''
  for (const stream of [app.stdout, app.stderr]) {
    stream.on('data', chunk => { logs = (logs + chunk).slice(-4000) })
  }
  let ready = false
  for (let i = 0; i < 80; i++) {
    if (app.exitCode !== null) break
    const probe = await fetch(base + 'home').catch(() => null)
    if (probe?.status === 401) {
      ready = true
      break
    }
    await delay(100)
  }
  assert.ok(ready, logs)
  const community = randomUUID()
  const other = randomUUID()
  const tokens = new Map()
  for (const id of [community, other]) {
    await db.execute('INSERT INTO communities VALUES (?,?)', [id, '驗收社區'])
  }
  for (const [id, tenant, role, balance] of [
    ['payer', community, 'member', 60], ['provider', community, 'member', 0],
    ['new', community, 'member', 0], ['admin', community, 'admin', 0],
    ['helper', community, 'member', 0],
    ['repayment-payer', community, 'member', 60],
    ['repayment-provider', community, 'member', 60],
    ['location-payer', community, 'member', 30], ['location-provider', community, 'member', 0],
    ['outsider', other, 'member', 60],
  ]) {
    const token = randomBytes(32).toString('base64url')
    tokens.set(id, token)
    await db.execute('INSERT INTO members (community_id,id,name,role,balance,token_hash) VALUES (?,?,?,?,?,?)',
      [tenant, id, id, role, balance, createHash('sha256').update(token).digest()])
  }
  async function request(actor, path, body, status = 200) {
    if (body && body.minutes !== null && !Object.hasOwn(body, 'location') &&
        (path.endsWith('/match') || path.endsWith('/agree'))) {
      const longitude = 114.1 + [...tokens.keys()].indexOf(actor) / 1000
      body = { ...body, location: { latitude: 22.3, longitude, accuracy: 3, captured_at: Date.now() } }
    }
    const response = await fetch(base + path, {
      method: body == null ? 'GET' : 'POST',
      headers: { Authorization: 'Bearer ' + tokens.get(actor), 'Content-Type': 'application/json' },
      body: body == null ? undefined : JSON.stringify(body),
    })
    const value = await response.json()
    assert.equal(response.status, status, JSON.stringify(value) + '\n' + logs)
    return value
  }
  const agreement = { minutes: 30 }
  async function pending() {
    const id = randomUUID()
    const body = { id, kind: 'request', title: '修理腳踏車', area: '驗收區', minutes: 30 }
    await request('payer', 'posts', body)
    await request('payer', 'posts', body)
    await request('provider', `posts/${id}/match`, {})
    await request('provider', `posts/${id}/match`, {})
    await request('payer', `services/${id}/confirm`, agreement, 409)
    await request('payer', `services/${id}/agree`, { minutes: 31 }, 409)
    await request('payer', `services/${id}/agree`, agreement)
    await request('provider', `services/${id}/agree`, agreement)
    return id
  }
  async function balances() {
    const [result] = await db.execute(
      "SELECT balance FROM members WHERE community_id=? AND id IN ('payer','provider') ORDER BY id", [community])
    return result.map(row => row.balance)
  }
  async function entries(id) {
    const [result] = await db.execute(
      'SELECT delta FROM time_entries WHERE community_id=? AND service_id=? ORDER BY delta', [community, id])
    return result.map(row => row.delta)
  }

  await t.test('paid settlement can use saved locations and rejects nearby accounts', async () => {
    const id = randomUUID()
    const payer = 'location-payer'
    const provider = 'location-provider'
    await request(payer, 'posts', { id, kind: 'request', title: '定位驗收', area: '驗收區', ...agreement })
    const location = { latitude: 22.3, longitude: 114.1, accuracy: 1, captured_at: Date.now() }
    const payerLocation = { ...location, accuracy: 45 }
    const providerLocation = { ...location, latitude: 22.30004 }
    await request(provider, `posts/${id}/match`, { ...agreement, location: providerLocation })
    const savedCount = async (serviceId = id) => {
      const [[{ count }]] = await db.execute('SELECT COUNT(*) AS count FROM service_confirmation_locations WHERE community_id=? AND service_id=?', [community, serviceId])
      return count
    }
    assert.equal(await savedCount(), 1)
    await request(payer, `services/${id}/agree`, { ...agreement, location: undefined })
    const url = `services/${id}/confirm`
    const absent = await request(payer, url, agreement, 400)
    assert.match(JSON.stringify(absent), /confirmation_location_required/)
    await request(payer, `services/${id}/location`, { ...agreement, location: payerLocation })
    assert.equal(await savedCount(), 2)
    for (const actor of [payer, provider]) {
      const nearby = await request(actor, url, agreement, 409)
      assert.equal(nearby.statusMessage, 'confirmation_locations_too_close')
    }
    await request(provider, `services/${id}/location`, {
      ...agreement, location: { ...location, latitude: 22.3002, captured_at: Date.now() },
    })
    for (const actor of [provider, payer]) {
      const uncertain = await request(actor, url, agreement, 409)
      assert.equal(uncertain.statusMessage, 'confirmation_distance_uncertain')
    }
    assert.equal((await request(payer, 'home')).services.find(service => service.id === id).payer_confirmed, 0)
    assert.deepEqual(await entries(id), [])
    await request(provider, `services/${id}/cancel`, {})
    assert.equal(await savedCount(), 0)
    const capturedAt = Date.now()
    // The measured distance is about 8.9 m, or 6.9 m after both accuracy margins.
    const newProviderLocation = { ...location, latitude: 22.30008 }
    const newMatch = await request(provider, `posts/${id}/match`, { ...agreement, location: { ...newProviderLocation, captured_at: capturedAt } })
    await request(payer, `services/${newMatch.id}/agree`, { ...agreement, location: { ...location, captured_at: capturedAt } })
    const confirm = `services/${newMatch.id}/confirm`
    await db.execute('UPDATE service_confirmation_locations SET accuracy=NULL WHERE community_id=? AND service_id=? AND member_id=?',
      [community, newMatch.id, provider])
    const missing = await request(payer, confirm, agreement, 409)
    assert.equal(missing.statusMessage, 'partner_confirmation_location_required')
    const refreshLocation = `services/${newMatch.id}/location`
    await request(provider, refreshLocation, { ...agreement, location: { ...newProviderLocation, captured_at: Date.now() } })
    await request(payer, confirm, agreement)
    await request(payer, refreshLocation, { ...agreement, location: { ...location, captured_at: Date.now() } })
    const waiting = await request(provider, confirm, agreement)
    assert.equal(waiting.state, 'pending')
    assert.deepEqual(await entries(newMatch.id), [])
    const finished = await request(payer, confirm, agreement)
    assert.equal(finished.state, 'settled')
    assert.deepEqual(await entries(newMatch.id), [-30, 30])
    assert.equal(await savedCount(newMatch.id), 0)
  })

  await t.test('matching checks the payer balance for requests and offers', async () => {
    const requestId = randomUUID()
    await request('new', 'posts', { id: requestId, kind: 'request', title: '餘額不足求助', area: '驗收區', minutes: 30 })
    const rejectedRequest = await request('provider', `posts/${requestId}/match`, agreement, 409)
    assert.match(JSON.stringify(rejectedRequest), /match_insufficient_balance/)
    const offerId = randomUUID()
    await request('provider', 'posts', { id: offerId, kind: 'offer', title: '餘額不足支援', area: '驗收區', minutes: 30 })
    const rejectedOffer = await request('new', `posts/${offerId}/match`, agreement, 409)
    assert.match(JSON.stringify(rejectedOffer), /match_insufficient_balance/)
    const [[{ count }]] = await db.execute('SELECT COUNT(*) AS count FROM services WHERE community_id=? AND post_id IN (?,?)', [community, requestId, offerId])
    assert.equal(count, 0)
    await db.execute('UPDATE members SET balance=30 WHERE community_id=? AND id=?', [community, 'new'])
    await request('new', `posts/${offerId}/match`, agreement)
    await db.execute('UPDATE members SET balance=0 WHERE community_id=? AND id=?', [community, 'new'])
    await request('new', `posts/${offerId}/match`, agreement) // Retry remains idempotent.
    await request('new', `services/${offerId}/cancel`, {})
  })

  await t.test('free help can be matched, share contacts privately and complete without time entries', async () => {
    const id = randomUUID()
    await request('new', 'posts', { id, title: '免費求助', area: '驗收區', kind: 'free' })
    const joined = await request('provider', `posts/${id}/match`, { minutes: null })
    assert.equal(joined.minutes, null)
    assert.equal(joined.payer_id, 'new')
    await request('provider', `services/${id}/contact`, { phone: '12345678' })
    await request('new', `services/${id}/contact`, { phone: '87654321' })
    assert.equal((await request('new', 'home')).services.find(s => s.id === id).partner_contact, '12345678')
    assert.equal((await request('provider', 'home')).services.find(s => s.id === id).partner_contact, '87654321')
    assert.ok(!(await request('helper', 'home')).services.some(s => s.id === id))
    assert.ok(!JSON.stringify(await request('guest', 'board')).includes('12345678'))
    const [before] = await db.execute('SELECT id,balance FROM members WHERE community_id=? AND id IN (?,?) ORDER BY id', [community, 'new', 'provider'])
    await request('new', `services/${id}/agree`, { minutes: null })
    await request('provider', `services/${id}/confirm`, { minutes: null })
    assert.equal((await request('new', `services/${id}/confirm`, { minutes: null })).state, 'settled')
    const [after] = await db.execute('SELECT id,balance FROM members WHERE community_id=? AND id IN (?,?) ORDER BY id', [community, 'new', 'provider'])
    assert.deepEqual(after, before)
    assert.deepEqual(await entries(id), [])
    await request('new', `services/${id}/rate`, { stars: 5 })
    assert.equal((await request('new', 'home')).services.find(s => s.id === id).partner_contact, null)
  })

  await t.test('joining records consent and both participants can cancel before settlement', async () => {
    for (const accept of [false, true]) {
      const id = randomUUID()
      await request('payer', 'posts', { id, kind: 'request', title: '測試取消', area: '驗收區', minutes: 30 })
      await request('provider', `posts/${id}/match`, { minutes: 31 }, 409)
      const joined = await request('provider', `posts/${id}/match`, agreement)
      assert.equal(joined.provider_agreed, 1)
      assert.equal(joined.payer_agreed, 0)
      assert.ok(joined.updated_at, 'new services record an update time')
      await db.execute("UPDATE services SET updated_at='2001-01-01 00:00:00' WHERE community_id=? AND id=?", [community, id])
      await request('new', `services/${id}/contact`, { phone: '+85212345678' }, 403)
      await request('provider', `services/${id}/contact`, { phone: 'invalid' }, 400)
      await request('provider', `services/${id}/contact`, { phone: '+852 1234 5678' })
      assert.ok(new Date((await request('provider', 'home')).services.find(service => service.id === id).updated_at).getUTCFullYear() > 2001)
      await request('payer', `services/${id}/contact`, { phone: '87654321' })
      const payerView = (await request('payer', 'home')).services.find(service => service.id === id)
      const providerView = (await request('provider', 'home')).services.find(service => service.id === id)
      assert.equal(payerView.partner_contact, '+85212345678')
      assert.equal(providerView.partner_contact, '87654321')
      assert.ok(!(await request('new', 'home')).services.some(service => service.id === id))
      const publicBoard = await request('guest', 'board')
      assert.ok(!JSON.stringify(publicBoard).includes('12345678'))
      if (accept) {
        assert.equal((await request('payer', `services/${id}/agree`, agreement)).state, 'pending')
        await request('provider', `services/${id}/confirm`, agreement)
      }
      await request('new', `services/${id}/cancel`, {}, 403)
      const before = await balances()
      const canceller = accept ? 'payer' : 'provider'
      assert.equal((await request(canceller, `services/${id}/cancel`, {})).state, 'cancelled')
      const cancelled = (await request('payer', 'home')).services.find(service => service.id === id)
      assert.ok(cancelled.updated_at)
      assert.equal((await request('payer', 'home')).services.find(service => service.id === id).partner_contact, null)
      await request('provider', `services/${id}/contact`, { phone: '12345678' }, 409)
      assert.equal((await request(canceller, `services/${id}/cancel`, {})).state, 'cancelled')
      await request('payer', `services/${id}/confirm`, agreement, 409)
      assert.deepEqual(await balances(), before)
      assert.deepEqual(await entries(id), [])
      const board = await request('payer', 'home')
      assert.equal(Number(board.posts.find(post => post.id === id).matched), 0)
      const reopened = await request('new', `posts/${id}/match`, agreement)
      assert.notEqual(reopened.id, id)
      assert.equal(reopened.provider_id, 'new')
      assert.equal((await request('provider', `services/${id}/cancel`, {})).state, 'cancelled')
      assert.equal((await request('new', `services/${reopened.id}/cancel`, {})).state, 'cancelled')
      const history = await request('payer', 'home')
      assert.ok(history.services.some(service => service.id === id && service.state === 'cancelled'))
      assert.ok(history.services.some(service => service.id === reopened.id && service.state === 'cancelled'))
    }
  })

  await t.test('single confirmation, lost response retry and tenant isolation', async () => {
    const id = await pending()
    const path = `services/${id}/confirm`
    await request('new', path, agreement, 403)
    await request('outsider', path, agreement, 404)
    assert.equal((await request('payer', path, agreement)).state, 'pending')
    assert.deepEqual(await balances(), [60, 0])
    assert.deepEqual(await entries(id), [])
    // Consume the first response without applying it to any client state.
    await request('provider', path, agreement)
    assert.equal((await request('provider', path, agreement)).state, 'settled')
    assert.deepEqual(await balances(), [30, 30])
    assert.deepEqual(await entries(id), [-30, 30])
    const home = await request('provider', 'home')
    assert.equal(home.account.balance, 30)
    assert.equal(home.entries.find(entry => entry.service_id === id).delta, 30)
  })

  await t.test('concurrent confirmations produce one pair of entries', async () => {
    const id = await pending()
    await Promise.all(['payer', 'provider', 'provider', 'payer'].map(
      member => request(member, `services/${id}/confirm`, agreement)))
    assert.deepEqual(await balances(), [0, 60])
    assert.deepEqual(await entries(id), [-30, 30])
  })

  await t.test('opening credit repayment is capped, itemized and refunded on reversal', async () => {
    const payer = 'repayment-payer'
    const provider = 'repayment-provider'
    await db.execute('INSERT INTO time_opening_credits (community_id,member_id,minutes,applied_at) VALUES (?,?,60,UTC_TIMESTAMP(6))', [community, provider])
    async function settle(amount) {
      const id = randomUUID()
      const path = `services/${id}`
      const agreed = { minutes: amount }
      await request(payer, 'posts', { id, kind: 'request', title: '補時驗收', area: '驗收區', ...agreed })
      await request(provider, `posts/${id}/match`, {})
      await request(payer, path + '/agree', agreed)
      await request(provider, path + '/agree', agreed)
      await request(payer, path + '/confirm', agreed)
      await request(provider, path + '/confirm', agreed)
      return id
    }

    const short = await settle(3)
    const regular = await settle(10)
    const home = await request(provider, 'home')
    assert.equal(home.account.balance, 65)
    assert.equal(home.account.opening_credit_remaining, 52)
    assert.deepEqual(home.entries.filter(entry => entry.service_id === short).map(entry => entry.delta), [3, -3])
    assert.deepEqual(home.entries.filter(entry => entry.service_id === regular).map(entry => [entry.kind, entry.delta]),
      [['settlement', 10], ['opening_credit_repayment', -5]])
    assert.ok(!(await request(payer, 'home')).entries.some(entry => entry.kind === 'opening_credit_repayment'))

    // Represent a member whose earlier services have already repaid most of the grant.
    await db.execute('UPDATE time_opening_credits SET repaid_minutes=58 WHERE community_id=? AND member_id=?', [community, provider])
    const capped = await settle(10)
    const afterCap = await settle(10)
    const full = await request(provider, 'home')
    assert.equal(full.account.opening_credit_remaining, 0)
    assert.deepEqual(full.entries.filter(entry => entry.service_id === capped).map(entry => entry.delta), [10, -2])
    assert.deepEqual(full.entries.filter(entry => entry.service_id === afterCap).map(entry => entry.delta), [10])

    const reversal = { reason: '測試補時退回' }
    await request('admin', `services/${capped}/reverse`, reversal)
    await request('admin', `services/${capped}/reverse`, reversal)
    const reversed = await request(provider, 'home')
    assert.equal(reversed.account.opening_credit_remaining, 2)
    assert.equal(reversed.entries.find(entry => entry.service_id === capped && entry.kind === 'opening_credit_repayment_reversal').delta, 2)
  })

  await t.test('insufficient balance does not partially confirm; free help needs no balance', async () => {
    await db.execute('UPDATE members SET balance=30 WHERE community_id=? AND id=?', [community, 'payer'])
    const id = await pending()
    await db.execute('UPDATE members SET balance=0 WHERE community_id=? AND id=?', [community, 'payer'])
    await request('payer', `services/${id}/confirm`, agreement)
    await request('provider', `services/${id}/confirm`, agreement, 409)
    assert.deepEqual(await entries(id), [])
    const [[service]] = await db.execute('SELECT state,provider_confirmed FROM services WHERE community_id=? AND id=?', [community,id])
    assert.deepEqual(service, { state: 'pending', provider_confirmed: 0 })
    await request('new', 'posts', { id: randomUUID(), title: '免費求助', area: '驗收區', kind: 'free' })
  })

  await t.test('failure on credit entry rolls back debit, confirmation and journal', async () => {
    const [[{ id: prior }]] = await db.execute(
      "SELECT id FROM services WHERE community_id=? AND payer_id='payer' AND provider_id='provider' AND state='settled' LIMIT 1", [community])
    const reverse = `services/${prior}/reverse`
    await request('admin', reverse, { reason: '驗收更正' })
    await request('admin', reverse, { reason: '驗收更正' })
    assert.deepEqual(await balances(), [30, 30])
    const id = await pending()
    const path = `services/${id}/confirm`
    await request('payer', path, agreement)
    const trigger = 'test_credit_' + id.replaceAll('-', '')
    try {
      await db.query(`CREATE TRIGGER ${trigger} BEFORE INSERT ON time_entries FOR EACH ROW
        BEGIN IF NEW.service_id = '${id}' AND NEW.delta > 0 THEN
          SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='forced credit failure'; END IF; END`)
      await request('provider', path, agreement, 500)
      assert.deepEqual(await balances(), [30, 30])
      assert.deepEqual(await entries(id), [])
      const [[journal]] = await db.execute(
        'SELECT COUNT(*) AS count FROM time_journals WHERE community_id=? AND service_id=?', [community, id])
      assert.equal(journal.count, 0)
      const [[service]] = await db.execute(
        'SELECT state,provider_confirmed FROM services WHERE community_id=? AND id=?', [community, id])
      assert.deepEqual(service, { state: 'pending', provider_confirmed: 0 })
    } finally {
      await db.query(`DROP TRIGGER IF EXISTS ${trigger}`)
    }
    await request('provider', path, agreement)
    assert.deepEqual(await balances(), [0, 60])
    assert.deepEqual(await entries(id), [-30, 30])
  })

  let completedExchange
  await t.test('competing reservations, cancellation, and participant-only handoff', async () => {
    async function item(actor, title) {
      const id = randomUUID()
      await request(actor, 'items', { id, title, wanted: '電池', area: '驗收區' })
      return id
    }
    const [wanted, left, right] = await Promise.all([
      item('payer', '手電筒'), item('provider', '電池'), item('new', '水壺'),
    ])
    const first = randomUUID()
    const second = randomUUID()
    await request('provider', 'exchanges', { id: first, offered: left, wanted, meeting: '公共交收點' })
    await request('new', 'exchanges', { id: second, offered: right, wanted, meeting: '公共交收點' })
    const attempts = await Promise.all([first, second].map(async id => {
      const res = await fetch(base + `exchanges/${id}/accept`, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + tokens.get('payer'), 'Content-Type': 'application/json' },
        body: '{}',
      })
      return { id, status: res.status }
    }))
    assert.deepEqual(attempts.map(a => a.status).sort(), [200,409], logs)
    const loser = attempts.find(a => a.status === 409).id
    await request('payer', `exchanges/${attempts.find(a => a.status === 200).id}/cancel`, {})
    const partner = loser === first ? 'provider' : 'new'
    await request('payer', `exchanges/${loser}/accept`, {})
    await request('helper', `exchanges/${loser}/handoff`, {}, 403)
    assert.equal((await request('payer', `exchanges/${loser}/handoff`, {})).state, 'reserved')
    assert.equal((await request(partner, `exchanges/${loser}/handoff`, {})).state, 'completed')
    completedExchange = { id: loser, partner }
  })

  await t.test('ratings appear immediately, count every trade review, and respect disputes', async () => {
    const submissions = []
    for (const [reviewer, stars] of [['provider',5], ['new',4], ['helper',3]]) {
      const id = randomUUID()
      await request('payer', 'posts', { id, kind: 'offer', title: '驗收服務', area: '驗收區', minutes: 30 })
      // Restore fixture minutes directly in the isolated test database.
      await db.execute('UPDATE members SET balance=30 WHERE community_id=? AND id=?', [community,reviewer])
      await request(reviewer, `posts/${id}/match`, {})
      for (const action of ['agree','confirm']) {
        await request('payer', `services/${id}/${action}`, agreement)
        await request(reviewer, `services/${id}/${action}`, agreement)
      }
      const rate = `services/${id}/rate`
      await request('outsider', rate, { stars }, 404)
      if (reviewer !== 'helper') await request('helper', rate, { stars }, 403)
      await Promise.all([request(reviewer, rate, { stars }), request(reviewer, rate, { stars })])
      await request(reviewer, rate, { stars: 1 }, 409)
      const home = await request('payer', 'home')
      assert.equal(home.ratings.some(r => r.trade_id === id), false)
      const member = home.members.find(row => row.id === 'payer')
      assert.equal(member.count, submissions.length + 1)
      assert.equal(member.score, (5 + stars) / 2)
      assert.deepEqual(await request('payer', 'members/payer'), member)
      if (reviewer === 'helper') {
        await db.execute('UPDATE services SET completed_at=UTC_TIMESTAMP(6)-INTERVAL 7 DAY WHERE community_id=? AND id=?', [community,id])
        await request('payer', rate, { stars: 5 }, 409)
      } else {
        await request('payer', rate, { stars: 5 })
      }
      submissions.push(id)
    }
    const ratedMember = { id: 'payer', name: 'payer', community_id: community, district: '驗收社區', count: 3, score: 4, completed_count: 6 }
    assert.deepEqual(await request('payer', 'members/payer'), ratedMember)
    assert.deepEqual((await request('payer', 'home')).members.find(row => row.id === 'payer'), ratedMember)
    assert.deepEqual((await request('outsider', 'home')).members,
      [{ id: 'outsider', name: 'outsider', community_id: other, district: '驗收社區', count: 0, score: null, completed_count: 0 }])
    await request('outsider', 'members/payer', null, 404)
    await request('payer', `services/${submissions[0]}/dispute`, { reason: '驗收申訴' })
    assert.equal((await request('payer', 'members/payer')).score, 3.5)
    await request('payer', 'admin', null, 403)
    const dashboard = await request('admin', 'admin')
    assert.equal(dashboard.community, '驗收社區')
    assert.ok(dashboard.members.every(member => member.name !== 'outsider' && !('token_hash' in member)))
    const communityDisputes = dashboard.disputes.filter(row => row.community_id === community)
    assert.equal(communityDisputes.length, 1)
    assert.equal(communityDisputes[0].trade_title, '驗收服務')
    assert.equal(communityDisputes[0].reporter_name, 'payer')
    const service = dashboard.services.find(row => row.id === submissions[0])
    assert.equal(service.title, '驗收服務')
    assert.equal(service.provider_name, 'payer')
    assert.equal(service.payer_name, 'provider')
    assert.ok(dashboard.ledger.some(row => row.title === '驗收服務' && row.actor_name))
    assert.ok(dashboard.items.some(row => row.title === '手電筒' && row.owner_name === 'payer'))
    assert.ok(dashboard.exchanges.some(row => row.wanted_title === '手電筒' && row.meeting === '公共交收點'))
    assert.ok(dashboard.audit.some(row => row.action === 'service_dispute_open' && row.target_title === '驗收服務'))
    await request('admin', `services/${submissions[0]}/resolve`, { outcome: 'restore', reason: '驗收恢復' })
    assert.equal((await request('payer', 'members/payer')).score, 4)
    // This reviewer adds a rating for a separate trade on top of the service rating.
    await db.execute('UPDATE exchanges SET completed_at=UTC_TIMESTAMP(6) WHERE community_id=? AND id=?',
      [community, completedExchange.id])
    const rateExchange = `exchanges/${completedExchange.id}/rate`
    await request(completedExchange.partner, rateExchange, { stars: 1 })
    assert.deepEqual((await request('payer', 'home')).members.find(row => row.id === 'payer'),
      { ...ratedMember, count: 4, score: 3.25 })
    await request('payer', rateExchange, { stars: 5 })
  })

  await t.test('five 5-star and twenty 1-star reviews yield 36.00 out of 100', async () => {
    const subject = 'average-subject'
    await db.execute("INSERT INTO members (community_id,id,name,role,balance) VALUES (?,?,?,'member',0)",
      [community,subject,subject])
    for (let index = 0; index < 25; index++) {
      const id = randomUUID()
      await db.execute(`INSERT INTO help_posts (community_id,id,author_id,kind,title,area,minutes)
        VALUES (?,?,?,'offer','星級平均驗收','驗收區',30)`, [community,id,subject])
      await db.execute(`INSERT INTO services (community_id,id,post_id,payer_id,provider_id,minutes,state,completed_at)
        VALUES (?,?,?,'helper',?,30,'settled',UTC_TIMESTAMP(6))`, [community,id,id,subject])
      await request('helper', `services/${id}/rate`, { stars: index < 5 ? 5 : 1 })
    }
    const member = await request('new', `members/${subject}`)
    assert.equal(member.count, 25)
    assert.equal(member.score, 1.8)
    assert.equal((member.score * 20).toFixed(2), '36.00')
    assert.deepEqual((await request('new', 'home')).members.find(row => row.id === subject), member)
  })

  await t.test('self registration, password login, guest board and session revocation', async () => {
    const username = 'qa_' + randomBytes(8).toString('hex')
    const password = randomBytes(18).toString('base64url')
    const district = 'hk-sham-shui-po'
    const credentials = { username, password, community_id: district }
    const postId = randomUUID()
    const [[{ districtCount }]] = await db.query("SELECT COUNT(*) AS districtCount FROM communities WHERE id LIKE 'hk-%'")
    assert.equal(districtCount, 18)
    const missingDistrict = await request('guest', 'auth/register', { username, password, name: '驗收' }, 400)
    assert.match(JSON.stringify(missingDistrict), /district_required/)
    for (const invalid of ['demo', other]) {
      const rejected = await request('guest', 'auth/register', { ...credentials, name: '驗收', community_id: invalid }, 400)
      assert.match(JSON.stringify(rejected), /invalid_district/)
    }
    await request('guest', 'auth/register', { ...credentials, password: 'short', name: '驗收' }, 400)
    const signup = await request('guest', 'auth/register', {
      ...credentials, name: '註冊驗收', role: 'admin', balance: 100000,
    })
    tokens.set('signup', signup.token)
    const home = await request('signup', 'home')
    assert.equal(home.account.role, 'member')
    assert.equal(home.account.balance, 60)
    assert.deepEqual(home.entries.map(({ kind, delta }) => [kind, delta]), [['opening_credit', 60]])
    assert.equal(home.account.community_id, district)
    assert.equal(home.account.name, '註冊驗收')
    await request('signup', 'admin', null, 403)
    await request('guest', 'auth/register', { ...credentials, username: username.toUpperCase(), name: '重複帳號' }, 409)
    await request('guest', 'auth/login', { ...credentials, password: 'wrong-password' }, 401)
    const login = await request('guest', 'auth/login', { username: username.toUpperCase(), password })
    assert.notEqual(login.token, signup.token)
    tokens.set('login', login.token)
    const relogged = await request('login', 'home')
    assert.equal(relogged.account.id, home.account.id)
    assert.equal(relogged.account.balance, 60)
    assert.equal(relogged.entries.length, 1)
    const provider = await request('guest', 'auth/register', {
      username: username + '_helper', password, name: '協助驗收', community_id: district,
    })
    tokens.set('signup-helper', provider.token)
    const elsewhere = await request('guest', 'auth/register', {
      username: username + '_east', password, name: '跨區驗收', community_id: 'hk-eastern',
    })
    tokens.set('signup-elsewhere', elsewhere.token)
    const paid = randomUUID()
    const itemId = randomUUID()
    await request('login', 'posts', { id: paid, kind: 'request', title: '測試找支援', area: '驗收區', minutes: 30 })
    await request('login', 'items', { id: itemId, title: '測試物品', wanted: '書', area: '驗收區' })
    const elsewhereHome = await request('signup-elsewhere', 'home')
    assert.equal(elsewhereHome.account.community_id, 'hk-eastern')
    assert.ok(elsewhereHome.posts.some(post => post.id === paid))
    assert.ok(elsewhereHome.items.some(item => item.id === itemId))
    const crossMatch = await request('signup-elsewhere', `posts/${paid}/match`, { community_id: district })
    await request('signup-elsewhere', `services/${crossMatch.id}/contact`, { phone: '+85212345678' })
    assert.equal((await request('login', 'home')).services.find(service => service.id === crossMatch.id).partner_contact, '+85212345678')
    for (const action of ['agree', 'confirm']) {
      for (const actor of ['login', 'signup-elsewhere']) {
        await request(actor, `services/${crossMatch.id}/${action}`, { minutes: 30 })
      }
    }
    const payerHome = await request('login', 'home')
    const helperHome = await request('signup-elsewhere', 'home')
    assert.equal(payerHome.account.balance, 30)
    assert.equal(helperHome.account.balance, 85)
    const crossOffer = randomUUID()
    await request('signup-elsewhere', 'posts', { id: crossOffer, kind: 'offer', title: '跨區餘額驗收', area: '東區', minutes: 31 })
    const insufficient = await request('login', `posts/${crossOffer}/match`, { community_id: 'hk-eastern', minutes: 31 }, 409)
    assert.match(JSON.stringify(insufficient), /match_insufficient_balance/)
    assert.equal(helperHome.account.opening_credit_remaining, 55)
    assert.equal(payerHome.entries.find(entry => entry.service_id === paid).delta, -30)
    assert.equal(helperHome.entries.find(entry => entry.service_id === paid).delta, 30)
    assert.equal(helperHome.entries.find(entry => entry.service_id === paid && entry.kind === 'opening_credit_repayment').delta, -5)
    await request('login', `services/${crossMatch.id}/rate`, { stars: 5 })
    const updatedHelper = await request('signup-elsewhere', 'home')
    const ownReputation = updatedHelper.members.find(member => member.id === updatedHelper.account.id)
    assert.equal(ownReputation.score, 5)
    assert.equal(ownReputation.completed_count, 1)
    const offered = randomUUID()
    const exchange = randomUUID()
    await request('signup-elsewhere', 'items', { id: offered, title: '跨區提供書本', wanted: '物品', area: '東區' })
    const proposal = { id: exchange, offered, wanted: itemId, community_id: district, offered_community_id: 'hk-eastern', meeting: '公共地點' }
    await request('signup-elsewhere', 'exchanges', proposal)
    await request('signup-elsewhere', `exchanges/${exchange}/contact`, { phone: '12345678' }, 409)
    await request('signup-helper', `exchanges/${exchange}/contact`, { phone: '12345678' }, 403)
    await request('login', `exchanges/${exchange}/accept`, {})
    await request('signup-elsewhere', `exchanges/${exchange}/contact`, { phone: '+852 1234 5678' })
    await request('login', `exchanges/${exchange}/contact`, { phone: '87654321' })
    const ownerExchange = (await request('login', 'home')).exchanges.find(row => row.id === exchange)
    const proposerExchange = (await request('signup-elsewhere', 'home')).exchanges.find(row => row.id === exchange)
    assert.equal(ownerExchange.partner_contact, '+85212345678')
    assert.equal(proposerExchange.partner_contact, '87654321')
    assert.ok(!(await request('signup-helper', 'home')).exchanges.some(row => row.id === exchange))
    assert.ok(!JSON.stringify(await request('guest', 'board')).includes('12345678'))
    await request('signup-elsewhere', `exchanges/${exchange}/cancel`, {})
    assert.equal((await request('login', 'home')).exchanges.find(row => row.id === exchange).partner_contact, null)
    const afterCancel = await request('guest', 'board')
    assert.equal(Number(afterCancel.items.find(item => item.id === offered).reserved), 0)
    assert.equal(Number(afterCancel.items.find(item => item.id === itemId).reserved), 0)
    await request('signup-elsewhere', `exchanges/${exchange}/contact`, { phone: '12345678' }, 409)
    const completedExchange = randomUUID()
    await request('signup-elsewhere', 'exchanges', { ...proposal, id: completedExchange })
    await request('login', `exchanges/${completedExchange}/accept`, {})
    await request('login', `exchanges/${completedExchange}/contact`, { phone: '87654321' })
    await request('login', `exchanges/${completedExchange}/handoff`, {})
    await request('signup-elsewhere', `exchanges/${completedExchange}/handoff`, {})
    const finished = (await request('signup-elsewhere', 'home')).exchanges.find(row => row.id === completedExchange)
    assert.equal(finished.state, 'completed')
    assert.equal(finished.partner_contact, null)
    const [[contactCount]] = await db.execute('SELECT COUNT(*) AS count FROM exchange_contacts WHERE community_id=? AND exchange_id=?', [district, completedExchange])
    assert.equal(contactCount.count, 0)
    await request('login', 'posts', { id: postId, kind: 'free', title: '訪客看板驗收', area: '驗收區' })
    const board = await request('guest', 'board')
    assert.deepEqual(Object.keys(board).sort(), ['fetchedAt', 'items', 'posts'])
    assert.equal(board.posts.find(post => post.id === postId)?.community_id, district)
    await request('guest', 'home', null, 401)
    await request('guest', 'items', {}, 401)
    await request('login', 'auth/logout', {})
    await request('login', 'home', null, 401)
    await db.execute('UPDATE member_sessions SET expires_at=UTC_TIMESTAMP(6) WHERE token_hash=?',
      [createHash('sha256').update(signup.token).digest()])
    await request('signup', 'home', null, 401)
  })

  await t.test('dashboard lists and searches members in all Hong Kong districts', async () => {
    const dashboard = await request('admin', 'admin')
    const districts = dashboard.districts.filter(district => district.id.startsWith('hk-'))
    assert.equal(districts.length, 18)
    assert.equal(districts.find(district => district.id === 'hk-eastern').name, '東區')
    const east = await request('admin', 'admin/members?district=hk-eastern&search=' + encodeURIComponent('跨區驗收'))
    assert.ok(east.total > 0)
    assert.ok(east.members.every(member => member.district === '東區' && member.username.endsWith('_east')))
    const username = east.members[0].username
    const byUsername = await request('admin', 'admin/members?search=' + encodeURIComponent(username.toUpperCase()))
    assert.deepEqual(byUsername.members.map(member => member.username), [username])
    assert.deepEqual(Object.keys(byUsername.members[0]).sort(), ['balance', 'community_id', 'created_at', 'district', 'id', 'name', 'role', 'username'])
    const member = byUsername.members[0]
    const memberPath = `admin/members/${member.id}?district=${member.community_id}`
    const [[credential]] = await db.execute('SELECT verified_phone FROM member_credentials WHERE username=?', [username])
    assert.deepEqual(await request('admin', memberPath), credential)
    await request('payer', memberPath, null, 403)
    await request('guest', memberPath, null, 401)
    await request('payer', 'admin/members?district=hk-eastern', null, 403)
    await request('admin', 'admin/members?district=' + other, null, 400)

    const district = 'hk-islands'
    const prefix = randomUUID()
    for (let i = 0; i < 11; i++) {
      const id = randomUUID()
      await db.execute("INSERT INTO members (community_id,id,name) VALUES (?,?,?)", [district, id, `${prefix} ${i}`])
    }
    const path = `admin/members?district=${district}&search=${prefix}`
    const first = await request('admin', path)
    const second = await request('admin', path + '&page=2')
    assert.equal(first.total, 11)
    assert.equal(first.members.length, 10)
    assert.equal(second.members.length, 1)
    assert.equal(second.page, 2)
    assert.ok(!first.members.some(member => member.id === second.members[0].id))
    assert.deepEqual(await request('admin', path + 'unmatched'), { members: [], total: 0, page: 1 })
  })

  await t.test('administrators can find and resolve disputes outside their own district', async () => {
    const district = 'hk-eastern'
    const trade = randomUUID()
    const reporter = randomUUID()
    const provider = randomUUID()
    for (const id of [reporter, provider]) {
      await db.execute('INSERT INTO members (community_id,id,name) VALUES (?,?,?)', [district, id, '跨區申訴測試'])
    }
    await db.execute("INSERT INTO help_posts (community_id,id,author_id,kind,title,area,minutes) VALUES (?,?,?,'request',?,?,?)",
      [district, trade, reporter, '跨區互助', '東區', 20])
    await db.execute("INSERT INTO services (community_id,id,post_id,payer_id,provider_id,minutes,state) VALUES (?,?,?,?,?,20,'pending')",
      [district, trade, trade, reporter, provider])
    await db.execute("INSERT INTO disputes (community_id,kind,trade_id,reporter_id,reason) VALUES (?,'service',?,?,?)",
      [district, trade, reporter, '核對跨區申訴'])

    const findDispute = async () => (await request('admin', 'admin')).disputes.find(row => row.trade_id === trade)
    const before = await findDispute()
    assert.equal(before.district, '東區')
    assert.equal(before.outcome, null)
    const action = { community_id: district, outcome: 'restore', reason: '已核對' }
    const path = 'services/' + trade + '/resolve'
    await request('payer', path, action, 403)
    await request('admin', path, { ...action, community_id: other }, 400)
    await request('admin', path, action)
    assert.equal((await findDispute()).outcome, 'restore')
    const [[entry]] = await db.execute("SELECT community_id,actor_id FROM audit_log WHERE action='service_dispute_restore' AND target_id=?", [trade])
    assert.equal(entry.community_id, community)
    assert.equal(entry.actor_id, 'admin')
  })
})
