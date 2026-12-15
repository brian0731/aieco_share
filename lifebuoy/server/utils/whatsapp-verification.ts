import { createHmac, randomInt, randomUUID, timingSafeEqual } from 'node:crypto'
import type { Pool, PoolConnection } from 'mysql2/promise'
import { fail, lockMembership, rows, transaction, type Actor } from './database'

const template = 'HXa26e0d4152536f7413e3078ede510f41'
const resendSeconds = 120
const maxSends = 5

function config() {
  const account = process.env.TWILIO_ACCOUNT_SID ?? ''
  const token = process.env.TWILIO_AUTH_TOKEN ?? ''
  const from = process.env.TWILIO_WHATSAPP_FROM ?? ''
  const secret = process.env.WHATSAPP_VERIFICATION_SECRET ?? ''
  if (!/^AC[0-9a-f]{32}$/i.test(account) || !token || !/^\+[1-9]\d{7,14}$/.test(from) || Buffer.byteLength(secret) < 32) fail(503, 'verification_unavailable')
  return { account, token, from, secret }
}

export function phoneNumber(value: unknown) {
  if (typeof value !== 'string') fail(400, 'invalid_verification_phone')
  let phone = value.trim().replace(/[\s()-]/g, '')
  if (/^[0-9]{8}$/.test(phone)) phone = '+852' + phone
  if (!/^\+[1-9]\d{7,14}$/.test(phone)) fail(400, 'invalid_verification_phone')
  return phone
}

function digest(secret: string, value: string) {
  return createHmac('sha256', secret).update(value).digest()
}

async function memberPhoneStatus(conn: PoolConnection, actor: Actor) {
  const member = await lockMembership(conn, actor)
  if (member.role !== 'member') fail(403, 'member_account_required')
  const [credential] = await rows<{ verified_phone: string | null }>(conn,
    'SELECT verified_phone FROM member_credentials WHERE community_id=? AND member_id=? FOR UPDATE',
    [member.community_id, member.id])
  if (!credential) fail(403, 'member_account_required')
  return {
    verified: credential.verified_phone !== null,
    scope: `member:${member.origin_community_id ?? member.community_id}:${member.id}:`,
  }
}

export async function sendRegistrationCode(db: Pool, input: Record<string, unknown>, actor?: Actor) {
  const { account, token, from, secret } = config()
  const phone = phoneNumber(input.phone)
  const key = digest(secret, 'phone:' + phone)
  const challenge = randomUUID()
  const code = String(randomInt(1_000_000)).padStart(6, '0')
  const limits = await transaction(db, async conn => {
    const member = actor ? await memberPhoneStatus(conn, actor) : undefined
    if (member?.verified) return null
    const codeHash = digest(secret, (member?.scope ?? '') + challenge + ':' + code)
    await conn.execute(`INSERT INTO registration_verifications
      (phone_hash,challenge_id,code_hash,expires_at,last_sent_at,window_started_at,send_count,attempts,consumed)
      VALUES (?,?,?,UTC_TIMESTAMP(6),UTC_TIMESTAMP(6)-INTERVAL 1 HOUR,UTC_TIMESTAMP(6)-INTERVAL 1 HOUR,0,0,FALSE)
      ON DUPLICATE KEY UPDATE phone_hash=phone_hash`, [key, challenge, codeHash])
    // Both verification flows lock this row before binding a phone.
    const [registered] = await rows<{ present: number }>(conn,
      'SELECT 1 AS present FROM member_credentials WHERE verified_phone=? LIMIT 1', [phone])
    if (registered) fail(409, 'verified_phone_taken')
    const [entry] = await rows<{ cooldown: number; window_remaining: number; send_count: number }>(conn,
      `SELECT TIMESTAMPDIFF(MICROSECOND,UTC_TIMESTAMP(6),last_sent_at+INTERVAL ? SECOND) AS cooldown,
        TIMESTAMPDIFF(MICROSECOND,UTC_TIMESTAMP(6),window_started_at+INTERVAL 1 HOUR) AS window_remaining,
        send_count FROM registration_verifications WHERE phone_hash=? FOR UPDATE`, [resendSeconds, key])
    const sent = entry.window_remaining > 0 ? entry.send_count : 0
    const retryAfter = Math.ceil(Math.max(entry.cooldown, sent >= maxSends ? entry.window_remaining : 0) / 1_000_000)
    if (retryAfter > 0) {
      throw createError({
        statusCode: 429,
        statusMessage: 'verification_rate_limited',
        data: { retry_after_seconds: retryAfter, sends_remaining: Math.max(0, maxSends - sent) },
      })
    }
    await conn.execute(`UPDATE registration_verifications SET challenge_id=?,code_hash=?,expires_at=UTC_TIMESTAMP(6)+INTERVAL 10 MINUTE,
      send_count=IF(window_started_at>UTC_TIMESTAMP(6)-INTERVAL 1 HOUR,send_count+1,1),
      window_started_at=IF(window_started_at>UTC_TIMESTAMP(6)-INTERVAL 1 HOUR,window_started_at,UTC_TIMESTAMP(6)),
      last_sent_at=UTC_TIMESTAMP(6),attempts=0,consumed=FALSE WHERE phone_hash=?`,
      [challenge, codeHash, key])
    const sendsRemaining = maxSends - sent - 1
    return {
      challenge_id: challenge,
      retry_after_seconds: sendsRemaining === 0
        ? Math.max(resendSeconds, Math.ceil(entry.window_remaining / 1_000_000))
        : resendSeconds,
      sends_remaining: sendsRemaining,
    }
  })
  if (!limits) return { whatsapp_verified: true }
  const body = new URLSearchParams({ From: 'whatsapp:' + from, To: 'whatsapp:' + phone,
    ContentSid: template, ContentVariables: JSON.stringify({ 1: code }) })
  let response: Response
  try {
    response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${account}/Messages.json`, {
      method: 'POST', headers: { Authorization: 'Basic ' + Buffer.from(account + ':' + token).toString('base64'),
        'Content-Type': 'application/x-www-form-urlencoded' }, body, signal: AbortSignal.timeout(12_000),
    })
  } catch { fail(503, 'verification_send_failed') }
  if (!response.ok) fail(503, 'verification_send_failed')
  return limits
}

export async function consumeRegistrationCode(conn: PoolConnection, input: Record<string, unknown>, scope = '') {
  const { secret } = config()
  const phone = phoneNumber(input.phone)
  if (typeof input.challenge_id !== 'string' || !/^[a-f0-9-]{36}$/.test(input.challenge_id) ||
      typeof input.verification_code !== 'string' || !/^\d{6}$/.test(input.verification_code)) fail(400, 'invalid_verification_code')
  const key = digest(secret, 'phone:' + phone)
  const [entry] = await rows<{ challenge_id: string, code_hash: Buffer, valid: number, attempts: number, consumed: number }>(conn,
    `SELECT challenge_id,code_hash,expires_at>UTC_TIMESTAMP(6) AS valid,attempts,consumed
     FROM registration_verifications WHERE phone_hash=? FOR UPDATE`, [key])
  if (!entry || entry.challenge_id !== input.challenge_id || !entry.valid || entry.consumed || entry.attempts >= 5) return null
  const actual = digest(secret, scope + entry.challenge_id + ':' + input.verification_code)
  if (!timingSafeEqual(entry.code_hash, actual)) {
    await conn.execute('UPDATE registration_verifications SET attempts=attempts+1 WHERE phone_hash=?', [key])
    return null
  }
  await conn.execute('UPDATE registration_verifications SET consumed=TRUE WHERE phone_hash=?', [key])
  return phone
}

export async function verifyMemberPhone(db: Pool, actor: Actor, input: Record<string, unknown>) {
  const verified = await transaction(db, async conn => {
    const member = await memberPhoneStatus(conn, actor)
    if (member.verified) return true
    const phone = await consumeRegistrationCode(conn, input, member.scope)
    if (!phone) return false
    try {
      await conn.execute('UPDATE member_credentials SET verified_phone=? WHERE community_id=? AND member_id=?',
        [phone, actor.community_id, actor.id])
    } catch (error) {
      if ((error as { code?: string }).code === 'ER_DUP_ENTRY') fail(409, 'verified_phone_taken')
      throw error
    }
    return true
  })
  if (!verified) fail(400, 'invalid_verification_code')
  return { whatsapp_verified: true }
}
