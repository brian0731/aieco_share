import { createServer } from 'node:net'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import mysql from 'mysql2/promise'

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
  assert.deepEqual(await request('admin-auth/status'), { bootstrapRegistrationAvailable: false })
  await request('admin-auth/verify', { challenge: reg.challenge, code: validCode, setup_code: setup }, null, 400)
  await request('admin', undefined, first.token)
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
