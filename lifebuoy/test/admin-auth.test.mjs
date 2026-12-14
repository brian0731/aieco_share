import { createServer } from 'node:net'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import mysql from 'mysql2/promise'
import { adminLocalDate, displayValue } from '../app/utils/admin-display.ts'

test('back office shows Hong Kong time from local creation and UTC event dates', () => {
  const local = '2026-12-06T18:05:00.000Z'
  const utc = '2026-12-06T10:05:00.000Z'
  for (const section of ['reports', 'disputes', 'members', 'posts', 'services', 'ledger', 'items', 'exchanges', 'audit']) {
    assert.match(displayValue(section, { created_at: local }, 'created_at'), /18:05/)
  }
  for (const [section, key] of [['services', 'completed_at'], ['exchanges', 'completed_at'], ['exchanges', 'expires_at'], ['reports', 'resolved_at']]) {
    assert.match(displayValue(section, { [key]: utc }, key), /18:05/)
    assert.equal(adminLocalDate(utc, key).toISOString(), local)
  }
  assert.equal(adminLocalDate('2026-12-06 18:05:00.000000').toISOString(), local)
  assert.equal(adminLocalDate('2026-12-06T16:05:00.000Z', 'completed_at').toISOString(), '2026-12-07T00:05:00.000Z')
  assert.equal(adminLocalDate(null), undefined)
})

test('administrator email verification and account management', { timeout: 60000 }, async t => {
  const url = new URL(process.env.NUXT_DATABASE_URL ?? 'invalid:')
  assert.equal(url.hostname, '127.0.0.1')
  assert.equal(url.pathname, '/lifebuoy_admin_test', 'Use the dedicated disposable test database')
  const db = await mysql.createConnection(url.href)
  t.after(() => db.end())
  await db.execute('DELETE FROM admin_sessions')
  await db.execute('DELETE FROM admin_challenges')
  await db.execute('DELETE FROM admin_accounts')
  const delivered = []
  const smtp = createServer(socket => {
    socket.setEncoding('utf8')
    socket.write('220 localhost ESMTP\r\n')
    let buffer = '', data = false, message = ''
    socket.on('data', chunk => {
      buffer += chunk
      let end
      while ((end = buffer.indexOf('\r\n')) >= 0) {
        const line = buffer.slice(0, end)
        buffer = buffer.slice(end + 2)
        if (data) {
          if (line === '.') {
            data = false
            delivered.push(message)
            message = ''
            socket.write('250 queued\r\n')
          } else message += line + '\n'
        } else if (/^EHLO/i.test(line)) socket.write('250-localhost\r\n250 AUTH PLAIN LOGIN\r\n')
        else if (/^AUTH PLAIN/i.test(line)) socket.write('235 authenticated\r\n')
        else if (/^DATA/i.test(line)) { data = true; socket.write('354 send message\r\n') }
        else if (/^QUIT/i.test(line)) socket.end('221 bye\r\n')
        else socket.write('250 ok\r\n')
      }
    })
  })
  await new Promise(resolve => smtp.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise(resolve => smtp.close(resolve)))
  const setup = 'test-initial-setup-code-1234567890'
  const port = 33372
  let logs = ''
  const base = `http://127.0.0.1:${port}/api/v1/`
  let app, exited
  async function start() {
    app = spawn(process.execPath, ['.output/server/index.mjs'], {
      env: { ...process.env, NITRO_HOST: '127.0.0.1', NITRO_PORT: String(port), ADMIN_SETUP_CODE: setup,
        MAIL_HOST: '127.0.0.1', MAIL_PORT: String(smtp.address().port), MAIL_USERNAME: 'test', MAIL_PASSWORD: 'test',
        MAIL_ENCRYPTION: '', MAIL_FROM: 'test@example.com', MAIL_NAME: 'Test' },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    exited = once(app, 'exit')
    app.stderr.on('data', chunk => { logs = (logs + chunk).slice(-4000) })
    for (let i = 0; i < 100; i++) {
      if (await fetch(base + 'home').catch(() => null)) return
      await delay(100)
    }
    assert.fail('Server did not start: ' + logs)
  }
  await start()
  t.after(async () => { app.kill(); await exited })
  async function request(path, body, token, status = 200) {
    const response = await fetch(base + path, { method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: body ? JSON.stringify(body) : undefined })
    const result = await response.json()
    assert.equal(response.status, status, JSON.stringify(result) + '\n' + logs)
    return result
  }
  function code() {
    const message = delivered.at(-1) ?? ''
    const body = message.split('\n\n').slice(1).join('\n')
    const decoded = /content-transfer-encoding: base64/i.test(message)
      ? Buffer.from(body.replace(/\s/g, ''), 'base64').toString('utf8')
      : body.replace(/=\n/g, '').replace(/=([a-f0-9]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    const match = decoded.match(/\b\d{6}\b/)
    assert.ok(match, 'SMTP message contains a verification code')
    return match[0]
  }
  const credentials = { username: 'first_admin', password: 'a-long-password-123', email: 'first@example.com' }
  assert.deepEqual(await request('admin-auth/status'), { bootstrapRegistrationAvailable: true })
  await request('admin-auth/register-code', { ...credentials, setup_code: 'wrong' }, null, 403)
  const reg = await request('admin-auth/register-code', { ...credentials, setup_code: setup })
  const validCode = code()
  await request('admin-auth/verify', { challenge: reg.challenge, code: validCode, setup_code: 'wrong' }, null, 403)
  await request('admin-auth/verify', { challenge: reg.challenge, code: 'abcdef', setup_code: setup }, null, 400)
  const first = await request('admin-auth/verify', { challenge: reg.challenge, code: validCode, setup_code: setup })
  const [[created]] = await db.execute(`SELECT TIMESTAMPDIFF(SECOND,a.created_at,UTC_TIMESTAMP(6)+INTERVAL 8 HOUR) AS age,
    TIMESTAMPDIFF(SECOND,m.created_at,a.created_at) AS difference
    FROM admin_accounts a JOIN members m ON (m.community_id,m.id)=(a.community_id,a.member_id)
    WHERE a.username=?`, [credentials.username])
  assert.ok(created.age >= 0 && created.age < 10)
  assert.equal(created.difference, 0)
  assert.deepEqual(await request('admin-auth/status'), { bootstrapRegistrationAvailable: false })
  await request('admin-auth/verify', { challenge: reg.challenge, code: validCode, setup_code: setup }, null, 400)
  const tradeDistrict = 'hk-eastern'
  const offeredDistrict = 'hk-north'
  const proposer = randomUUID()
  const owner = randomUUID()
  const offered = randomUUID()
  const wanted = randomUUID()
  const trade = randomUUID()
  await db.execute('INSERT INTO members (community_id,id,name) VALUES (?,?,?),(?,?,?),(?,?,?)',
    [tradeDistrict, proposer, '交收提議人', offeredDistrict, proposer, '交收提議人', tradeDistrict, owner, '交收物主'])
  await db.execute(`INSERT INTO items (community_id,id,owner_id,title,wanted,area,exchanged) VALUES
    (?,?,?,'書本','棋盤','北區',1),(?,?,?,'棋盤','書本','東區',1)`,
    [offeredDistrict, offered, proposer, tradeDistrict, wanted, owner])
  await db.execute(`INSERT INTO exchanges
    (community_id,id,offered_community_id,offered_id,wanted_id,proposer_id,owner_id,meeting,state,completed_at)
    VALUES (?,?,?,?,?,?,?,'公共交收點','completed',UTC_TIMESTAMP(6))`,
    [tradeDistrict, trade, offeredDistrict, offered, wanted, proposer, owner])
  const post = randomUUID()
  const service = randomUUID()
  await db.execute(`INSERT INTO help_posts (community_id,id,author_id,kind,title,area,minutes)
    VALUES (?,?,?,'request','陪診','東區',15)`, [tradeDistrict, post, proposer])
  await db.execute(`INSERT INTO services (community_id,id,post_id,payer_id,provider_id,minutes,state,completed_at)
    VALUES (?,?,?,?,?,15,'settled',UTC_TIMESTAMP(6))`, [tradeDistrict, service, post, proposer, owner])
  await db.execute('UPDATE members SET balance=15 WHERE community_id=? AND id=?', [tradeDistrict, owner])
  await db.execute(`INSERT INTO time_journals (community_id,service_id,kind,actor_community_id,actor_id)
    VALUES (?,?,'settlement',?,?)`, [tradeDistrict, service, tradeDistrict, owner])
  await db.execute(`INSERT INTO audit_log (community_id,actor_id,action,target_id)
    VALUES (?,?,'settle_service',?)`, [tradeDistrict, owner, service])
  await db.execute(`INSERT INTO ratings (community_id,kind,trade_id,reviewer_id,subject_id,stars)
    VALUES (?,'exchange',?,?,?,4)`, [tradeDistrict, trade, proposer, owner])
  const directoryToken = randomBytes(32).toString('base64url')
  await db.execute('UPDATE members SET token_hash=? WHERE (community_id,id)=(?,?)',
    [createHash('sha256').update(directoryToken).digest(), tradeDistrict, proposer])
  const directorySearch = '街坊' + randomUUID().slice(0, 8)
  const movedId = randomUUID()
  const sharedId = randomUUID()
  await db.execute(`INSERT INTO members (community_id,id,name,account_state,origin_community_id) VALUES
    (?,?,?,'moved',NULL),(?,?,?,'active',?),(?,?,?,'suspended',NULL),(?,?,?,'active',NULL),(?,?,?,'active',NULL)`,
    [tradeDistrict, movedId, directorySearch + ' 舊資料',
      offeredDistrict, movedId, directorySearch + ' 轉區', tradeDistrict,
      offeredDistrict, randomUUID(), directorySearch + ' 停用',
      offeredDistrict, sharedId, directorySearch + ' 北區',
      tradeDistrict, sharedId, directorySearch + ' 東區'])
  await db.query('INSERT INTO members (community_id,id,name) VALUES ?',
    [Array.from({ length: 26 }, (_, index) => [tradeDistrict, randomUUID(), directorySearch + ' ' + index])])
  const directoryPath = 'members?search=' + encodeURIComponent(directorySearch)
  await request(directoryPath, undefined, null, 401)
  await request('members?district=unknown', undefined, directoryToken, 400)
  const firstDirectoryPage = await request(directoryPath, undefined, directoryToken)
  const lastDirectoryPage = await request(directoryPath + '&page=2', undefined, directoryToken)
  assert.equal(firstDirectoryPage.members.length, 25)
  assert.equal(firstDirectoryPage.has_more, true)
  assert.equal(lastDirectoryPage.members.length, 4)
  assert.equal(lastDirectoryPage.has_more, false)
  const north = await request(directoryPath + '&district=' + offeredDistrict, undefined, directoryToken)
  assert.equal(north.members.length, 2)
  assert.ok(north.members.every(member => member.district === '北區'))
  const moved = north.members.find(member => member.id === movedId)
  assert.equal(moved.community_id, offeredDistrict)
  assert.deepEqual(await request(`members/${movedId}?district=${offeredDistrict}`, undefined, directoryToken), moved)
  assert.equal((await request(`members/${sharedId}?district=${tradeDistrict}`, undefined, directoryToken)).name, directorySearch + ' 東區')
  assert.deepEqual(Object.keys(moved).sort(), ['community_id', 'completed_count', 'count', 'district', 'id', 'name', 'score'])
  const ratedOwner = await request(`members/${owner}?district=${tradeDistrict}`, undefined, directoryToken)
  assert.equal(ratedOwner.score, 4)
  assert.equal(ratedOwner.completed_count, 2)
  const dashboard = await request('admin', undefined, first.token)
  const completed = dashboard.exchanges.find(row => row.id === trade)
  assert.equal(completed?.state, 'completed')
  assert.equal(completed.community_id, tradeDistrict)
  assert.equal(completed.district, '東區')
  assert.equal(completed.offered_title, '書本')
  assert.equal(completed.wanted_title, '棋盤')
  assert.ok(completed.completed_at)
  assert.ok(dashboard.services.some(row => row.id === service && row.district === '東區' && row.state === 'settled'))
  assert.ok(dashboard.ledger.some(row => row.service_id === service && row.actor_name === '交收物主' && row.district === '東區'))
  assert.ok(dashboard.audit.some(row => row.target_id === service && row.target_title === '陪診' && row.district === '東區'))
  const batch = randomUUID().slice(0, 8)
  const records = Array.from({ length: 105 }, (_, index) => [tradeDistrict, randomUUID(), owner,
    `${batch} ${index}`, '棋盤', '東區', new Date(Date.UTC(2026, 0, 1, 0, index))])
  await db.query('INSERT INTO items (community_id,id,owner_id,title,wanted,area,created_at) VALUES ?', [records])
  const oldest = await request(`admin/items?search=${batch}&sort=asc&page=1`, undefined, first.token)
  const newest = await request(`admin/items?search=${batch}&sort=desc&page=1`, undefined, first.token)
  assert.equal(oldest.total, records.length)
  assert.equal(oldest.records[0].title, `${batch} 0`)
  assert.equal(newest.records[0].title, `${batch} 104`)
  assert.equal((await request(`admin/items?search=${batch}&sort=asc&page=11`, undefined, first.token)).records.length, 5)
  await request('admin/items/export', undefined, null, 401)
  for (const path of ['admin/overview/export', 'admin/members/export?district=hk-eastern&sort=asc',
    `admin/items/export?search=${batch}&sort=asc`, 'admin/posts/export', 'admin/services/export', 'admin/ledger/export',
    'admin/exchanges/export', 'admin/disputes/export', 'admin/reports/export', 'admin/audit/export', 'admin-auth/export']) {
    const response = await fetch(base + path, { headers: { Authorization: `Bearer ${first.token}` } })
    assert.equal(response.status, 200, path + '\n' + logs)
    assert.match(response.headers.get('content-disposition') ?? '', /attachment;.*\.xlsx/)
    assert.equal(Buffer.from(await response.arrayBuffer()).subarray(0, 4).toString('hex'), '504b0304')
  }
  await request('admin-auth/register-code', { ...credentials, username: 'second_admin', email: 'second@example.com', setup_code: setup }, null, 401)
  await request('admin-auth/login-code', { username: credentials.username, password: 'incorrect-password' }, null, 401)
  const login = await request('admin-auth/login-code', credentials)
  const current = await request('admin-auth/verify', { challenge: login.challenge, code: code() })
  const secondCreds = { ...credentials, username: 'second_admin', email: 'second@example.com' }
  const invite = await request('admin-auth/register-code', secondCreds, current.token)
  const second = await request('admin-auth/verify', { challenge: invite.challenge, code: code() }, current.token)
  const list = await request('admin-auth/list', undefined, first.token)
  assert.equal(list.admins.length, 2)
  app.kill()
  await exited
  await start()
  const expired = randomUUID()
  await db.execute(`INSERT INTO exchanges
    (community_id,id,offered_community_id,offered_id,wanted_id,proposer_id,owner_id,meeting,state,expires_at)
    VALUES (?,?,?,?,?,?,?,'公共交收點','reserved',UTC_TIMESTAMP(6)-INTERVAL 1 HOUR)`,
    [tradeDistrict, expired, offeredDistrict, offered, wanted, proposer, owner])
  const released = await request(`exchanges/${expired}/expire`, { community_id: tradeDistrict }, current.token)
  assert.equal(released.state, 'cancelled')
  const reversal = await request(`services/${service}/reverse`, { community_id: tradeDistrict, reason: '驗收更正' }, current.token)
  assert.equal(reversal.state, 'reversed')
  const updated = await request('admin', undefined, current.token)
  assert.ok(updated.ledger.some(row => row.service_id === service && row.kind === 'reversal' && row.actor_name === credentials.username))
  assert.ok(updated.audit.some(row => row.target_id === service && row.action === 'reverse_service' && row.target_title === '陪診' && row.district === '東區'))
  assert.ok(updated.audit.some(row => row.target_id === expired && row.action === 'expire_exchange' && row.district === '東區'))
  await request('admin-auth/delete', { id: list.admins.find(a => a.username === 'second_admin').id }, current.token)
  await request('admin', undefined, second.token, 401)
  await request('admin-auth/password', { current_password: credentials.password, new_password: 'a-different-password-456' }, current.token)
  await request('admin', undefined, first.token, 401)
  await request('admin-auth/login-code', credentials, null, 401)
  const changed = await request('admin-auth/login-code', { username: credentials.username, password: 'a-different-password-456' })
  const final = await request('admin-auth/verify', { challenge: changed.challenge, code: code() })
  await request('admin-auth/logout', {}, final.token)
  await request('admin', undefined, final.token, 401)
})
