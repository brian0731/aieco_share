import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto'
import type { H3Event } from 'h3'
import type { Pool, PoolConnection } from 'mysql2/promise'
import nodemailer from 'nodemailer'
import { bearerDigest, database, fail, jsonInput, rows, transaction } from './database'
import { loginRateLimit, passwordHash, validPassword } from './member-auth'
import { adminDateOrder } from './admin-dashboard'
import { downloadAdminExcel, excelSheet } from './admin-export'
import { adminLocalDate } from '../../app/utils/admin-display'

type Account = { id: string, username: string, email: string, password_salt: Buffer, password_hash: Buffer }
type Challenge = { purpose: 'register' | 'login', username: string, email: string, password_salt: Buffer, password_hash: Buffer, code_hash: Buffer, attempts: number, valid: number }
const dummySalt = randomBytes(16)
const digest = (value: string) => createHash('sha256').update(value).digest()

function credentials(input: Record<string, unknown>) {
  const username = typeof input.username === 'string' ? input.username.trim().toLowerCase() : ''
  if (!/^[a-z0-9_]{3,32}$/.test(username)) fail(400, 'invalid_username')
  if (!validPassword(input.password)) fail(400, 'invalid_password')
  return { username, password: input.password }
}

async function adminSession(event: H3Event, db: Pool | PoolConnection) {
  const [admin] = await rows<{ id: string }>(db, `SELECT a.id FROM admin_sessions s
    JOIN admin_accounts a ON a.id=s.admin_id JOIN members m ON (m.community_id,m.id)=(a.community_id,a.member_id)
    WHERE s.token_hash=? AND s.expires_at>UTC_TIMESTAMP(6) AND m.account_state='active' AND m.role='admin'`, [bearerDigest(event)])
  if (!admin) fail(401, 'invalid_token')
  return admin
}

async function authorizeRegistration(event: H3Event, db: Pool | PoolConnection, input: Record<string, unknown>) {
  const [counts] = await rows<{ count: number }>(db, 'SELECT COUNT(*) AS count FROM admin_accounts')
  if (Number(counts.count) === 0) {
    const expected = process.env.ADMIN_SETUP_CODE ?? ''
    const provided = typeof input.setup_code === 'string' ? input.setup_code : ''
    if (Buffer.byteLength(expected) < 24 || !timingSafeEqual(digest(expected), digest(provided))) fail(403, 'invalid_setup_code')
    return 'bootstrap' as const
  }
  await adminSession(event, db)
  return 'admin' as const
}

async function sendEmail(email: string, code: string) {
  const { MAIL_HOST, MAIL_PORT, MAIL_USERNAME, MAIL_PASSWORD, MAIL_ENCRYPTION, MAIL_FROM, MAIL_NAME } = process.env
  if (!MAIL_HOST || !MAIL_PORT || !MAIL_USERNAME || !MAIL_PASSWORD || !MAIL_FROM) fail(503, 'mail_unavailable')
  const port = Number(MAIL_PORT)
  if (!Number.isInteger(port) || port < 1 || port > 65535) fail(503, 'mail_unavailable')
  const transport = nodemailer.createTransport({ host: MAIL_HOST, port, secure: MAIL_ENCRYPTION === 'ssl',
    requireTLS: MAIL_ENCRYPTION === 'tls', auth: { user: MAIL_USERNAME, pass: MAIL_PASSWORD }, connectionTimeout: 15000 })
  try {
    await transport.sendMail({ from: { name: MAIL_NAME || 'AIECO.HK', address: MAIL_FROM }, to: email,
      subject: '社區救生圈管理員驗證碼', text: `你的驗證碼是 ${code}。驗證碼十分鐘內有效，請勿轉交他人。` })
  } catch {
    fail(503, 'mail_send_failed')
  } finally { transport.close() }
}

export async function adminAuth(event: H3Event, action: string) {
  const db = database(event)
  setResponseHeader(event, 'Cache-Control', 'no-store')
  if (action === 'status' && event.method === 'GET') {
    const [counts] = await rows<{ count: number }>(db, 'SELECT COUNT(*) AS count FROM admin_accounts')
    return { bootstrapRegistrationAvailable: Number(counts.count) === 0 && Buffer.byteLength(process.env.ADMIN_SETUP_CODE ?? '') >= 24 }
  }
  if ((action === 'list' || action === 'export') && event.method === 'GET') {
    await adminSession(event, db)
    const order = adminDateOrder(getQuery(event).sort)
    const admins = await rows<{ id: string, username: string, email: string, created_at: Date }>(db,
      `SELECT id,username,email,created_at FROM admin_accounts ORDER BY created_at ${order},id`)
    if (action === 'export') return downloadAdminExcel(event, 'admins', [excelSheet('管理員帳號',
      ['帳號', '電郵', '建立日期'], admins.map(admin => [admin.username, admin.email, adminLocalDate(admin.created_at)]))])
    return { admins }
  }
  if (event.method !== 'POST') fail(404, 'unknown_route')
  loginRateLimit(event)
  const input = await jsonInput(event)
  if (action === 'logout') {
    await db.execute('DELETE FROM admin_sessions WHERE token_hash=?', [bearerDigest(event)])
    return { ok: true }
  }
  if (action === 'password') {
    const admin = await adminSession(event, db)
    if (!validPassword(input.current_password) || !validPassword(input.new_password)) fail(400, 'invalid_password')
    const currentPassword = input.current_password
    const newPassword = input.new_password
    await transaction(db, async conn => {
      const [account] = await rows<Account>(conn, 'SELECT * FROM admin_accounts WHERE id=? FOR UPDATE', [admin.id])
      if (!account || !timingSafeEqual(await passwordHash(currentPassword, account.password_salt), account.password_hash)) fail(401, 'incorrect_credentials')
      const salt = randomBytes(16)
      const hash = await passwordHash(newPassword, salt)
      await conn.execute('UPDATE admin_accounts SET password_salt=?,password_hash=? WHERE id=?', [salt, hash, admin.id])
      await conn.execute('DELETE FROM admin_sessions WHERE admin_id=?', [admin.id])
      await conn.execute('DELETE FROM admin_challenges WHERE username=?', [account.username])
    })
    return { ok: true }
  }
  if (action === 'delete') {
    const admin = await adminSession(event, db)
    const id = typeof input.id === 'string' ? input.id : ''
    await transaction(db, async conn => {
      await conn.execute('SELECT id FROM admin_setup_lock WHERE id=1 FOR UPDATE')
      if (id === admin.id) fail(400, 'cannot_delete_self')
      const [target] = await rows<{community_id: string, member_id: string}>(conn, 'SELECT community_id,member_id FROM admin_accounts WHERE id=? FOR UPDATE', [id])
      if (!target) fail(404, 'admin_not_found')
      await conn.execute('DELETE FROM admin_accounts WHERE id=?', [id])
      await conn.execute("UPDATE members SET account_state='deleted',token_hash=NULL WHERE community_id=? AND id=?",
        [target.community_id,target.member_id])
    })
    return { ok: true }
  }
  if (action === 'register-code' || action === 'login-code') {
    const { username, password } = credentials(input)
    let email: string, salt: Buffer, hash: Buffer
    if (action === 'register-code') {
      await authorizeRegistration(event, db, input)
      email = typeof input.email === 'string' ? input.email.trim().toLowerCase() : ''
      if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400, 'invalid_email')
      const [existing] = await rows(db, 'SELECT id FROM admin_accounts WHERE username=? OR email=?', [username,email])
      if (existing) fail(409, 'admin_exists')
      salt = randomBytes(16)
      hash = await passwordHash(password, salt)
    } else {
      const [account] = await rows<Account>(db, 'SELECT * FROM admin_accounts WHERE username=?', [username])
      const calculated = await passwordHash(password, account?.password_salt ?? dummySalt)
      if (!account || !timingSafeEqual(calculated, account.password_hash)) fail(401, 'incorrect_credentials')
      email = account.email
      salt = account.password_salt
      hash = account.password_hash
    }
    const id = randomBytes(32).toString('hex')
    const code = String(randomInt(1000000)).padStart(6, '0')
    await db.execute('DELETE FROM admin_challenges WHERE expires_at<=UTC_TIMESTAMP(6)')
    await db.execute(`INSERT INTO admin_challenges (id,purpose,username,email,password_salt,password_hash,code_hash,expires_at)
      VALUES (?,?,?,?,?,?,?,UTC_TIMESTAMP(6)+INTERVAL 10 MINUTE)`, [id, action === 'login-code' ? 'login' : 'register', username, email, salt, hash, digest(id + code)])
    try { await sendEmail(email, code) } catch (error) { await db.execute('DELETE FROM admin_challenges WHERE id=?', [id]); throw error }
    return { challenge: id }
  }
  if (action === 'verify') {
    const id = typeof input.challenge === 'string' ? input.challenge : ''
    const code = typeof input.code === 'string' ? input.code.trim() : ''
    if (!/^[a-f0-9]{64}$/.test(id) || !/^\d{6}$/.test(code)) fail(400, 'invalid_code')
    const result = await transaction(db, async conn => {
      const [challenge] = await rows<Challenge>(conn, `SELECT *,expires_at>UTC_TIMESTAMP(6) AS valid FROM admin_challenges WHERE id=? FOR UPDATE`, [id])
      if (!challenge || !challenge.valid || challenge.attempts >= 5) return null
      if (!timingSafeEqual(challenge.code_hash, digest(id + code))) {
        await conn.execute('UPDATE admin_challenges SET attempts=attempts+1 WHERE id=?', [id])
        return null
      }
      let account: Account
      let registrationByAdmin = false
      if (challenge.purpose === 'register') {
        await conn.execute('SELECT id FROM admin_setup_lock WHERE id=1 FOR UPDATE')
        registrationByAdmin = await authorizeRegistration(event, conn, input) === 'admin'
        const accountId = randomUUID(), memberId = randomUUID()
        await conn.execute(`INSERT INTO members (community_id,id,name,role,balance,created_at)
          VALUES ('demo',?,?,'admin',0,UTC_TIMESTAMP(6)+INTERVAL 8 HOUR)`, [memberId,challenge.username])
        try {
          await conn.execute(`INSERT INTO admin_accounts (id,username,email,community_id,member_id,password_salt,password_hash,created_at)
            VALUES (?,?,?,'demo',?,?,?,UTC_TIMESTAMP(6)+INTERVAL 8 HOUR)`, [accountId,challenge.username,challenge.email,memberId,challenge.password_salt,challenge.password_hash])
        } catch (error) { if ((error as {code?: string}).code === 'ER_DUP_ENTRY') fail(409, 'admin_exists'); throw error }
        account = { id: accountId, username: challenge.username, email: challenge.email, password_salt: challenge.password_salt, password_hash: challenge.password_hash }
      } else {
        const [found] = await rows<Account>(conn, 'SELECT * FROM admin_accounts WHERE username=? FOR UPDATE', [challenge.username])
        if (!found || !timingSafeEqual(found.password_hash, challenge.password_hash)) return null
        account = found
      }
      await conn.execute('DELETE FROM admin_challenges WHERE id=?', [id])
      if (registrationByAdmin) return { registered: true }
      const token = randomBytes(32).toString('base64url')
      await conn.execute('INSERT INTO admin_sessions VALUES (?,?,UTC_TIMESTAMP(6)+INTERVAL 12 HOUR)', [digest(token),account.id])
      return { token }
    })
    if (!result) fail(400, 'invalid_code')
    return result
  }
  fail(404, 'unknown_route')
}
