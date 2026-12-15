import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { createJiti } from 'jiti'

process.env.TWILIO_ACCOUNT_SID = 'AC' + 'a'.repeat(32)
process.env.TWILIO_AUTH_TOKEN = 'test-token'
process.env.TWILIO_WHATSAPP_FROM = '+85212345678'
process.env.WHATSAPP_VERIFICATION_SECRET = 'test-only-secret-at-least-32-characters'
globalThis.createError = ({ statusCode, statusMessage, data }) => Object.assign(new Error(statusMessage), { statusCode, data })
const { phoneNumber, consumeRegistrationCode, sendRegistrationCode, verifyMemberPhone } = await createJiti(import.meta.url).import('../server/utils/whatsapp-verification.ts')
const { registerMember } = await createJiti(import.meta.url).import('../server/utils/member-auth.ts')

test('phone numbers and one-time codes are checked against the same phone and challenge', async () => {
  assert.equal(phoneNumber('9123 4567'), '+85291234567')
  assert.equal(phoneNumber('+44 1234567890'), '+441234567890')
  assert.throws(() => phoneNumber('123'), /invalid_verification_phone/)
  const challenge = '12345678-1234-1234-1234-123456789abc'
  const codeHash = createHmac('sha256', process.env.WHATSAPP_VERIFICATION_SECRET).update(challenge + ':123456').digest()
  const phoneHash = createHmac('sha256', process.env.WHATSAPP_VERIFICATION_SECRET).update('phone:+85291234567').digest()
  let attempts = 0
  let consumed = false
  const db = { async execute(sql, args) {
    if (sql.startsWith('SELECT')) return [args[0].equals(phoneHash) ? [{ challenge_id: challenge, code_hash: codeHash, valid: 1, attempts, consumed }] : []]
    if (sql.includes('attempts=attempts+1')) attempts++
    if (sql.includes('consumed=TRUE')) consumed = true
    return [{}]
  } }
  const input = { phone: '91234567', challenge_id: challenge, verification_code: '000000' }
  assert.equal(await consumeRegistrationCode(db, input), null)
  assert.equal(attempts, 1)
  assert.equal(await consumeRegistrationCode(db, { ...input, phone: '98765432', verification_code: '123456' }), null)
  assert.equal(await consumeRegistrationCode(db, { ...input, verification_code: '123456' }), '+85291234567')
  assert.equal(await consumeRegistrationCode(db, { ...input, verification_code: '123456' }), null)
})

test('Twilio is called only after the resend delay and before the five-send cap', async t => {
  const send = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 201 }))
  let entry = { cooldown: 119_100_000, window_remaining: 3_000_000_000, send_count: 4 }
  const connection = {
    async beginTransaction() {},
    async commit() {},
    async rollback() {},
    release() {},
    async execute(sql, args) {
      if (sql.includes('FROM member_credentials')) return [[]]
      if (sql.startsWith('SELECT')) {
        assert.equal(args[0], 120)
        return [[entry]]
      }
      return [{}]
    },
  }
  const db = { async getConnection() { return connection } }
  const input = { phone: '91234567' }
  await assert.rejects(sendRegistrationCode(db, input), {
    statusCode: 429, data: { retry_after_seconds: 120, sends_remaining: 1 },
  })
  assert.equal(send.mock.callCount(), 0)
  entry = { ...entry, cooldown: 0 }
  const fifth = await sendRegistrationCode(db, input)
  assert.equal(fifth.sends_remaining, 0)
  assert.equal(fifth.retry_after_seconds, 3000)
  entry = { ...entry, send_count: 5 }
  await assert.rejects(sendRegistrationCode(db, input), {
    statusCode: 429, data: { retry_after_seconds: 3000, sends_remaining: 0 },
  })
  assert.equal(send.mock.callCount(), 1)
})

test('a registered number is rejected before issuing a challenge or sending a message', async t => {
  const dispatch = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 201 }))
  let registered = true
  const connection = {
    async beginTransaction() {},
    async commit() {},
    async rollback() {},
    release() {},
    async execute(sql, args) {
      if (sql.includes('FROM registration_verifications')) {
        return [[{ cooldown: 0, window_remaining: 0, send_count: 0 }]]
      }
      if (sql.includes('FROM member_credentials')) {
        assert.deepEqual(args, ['+85291234567'])
        return [registered ? [{ present: 1 }] : []]
      }
      if (sql.startsWith('UPDATE registration_verifications') && registered) assert.fail('Must not issue a code')
      return [{}]
    },
  }
  const db = { async getConnection() { return connection } }
  await assert.rejects(sendRegistrationCode(db, { phone: '9123 4567' }), {
    statusCode: 409,
    message: 'verified_phone_taken',
    data: undefined,
  })
  assert.equal(dispatch.mock.callCount(), 0)
  registered = false
  const delivered = await sendRegistrationCode(db, { phone: '+85291234567' })
  assert.equal(dispatch.mock.callCount(), 1)
  assert.match(delivered.challenge_id, /^[a-f0-9-]{36}$/)
  assert.deepEqual(Object.keys(delivered).sort(), ['challenge_id', 'retry_after_seconds', 'sends_remaining'])
})

test('a verified phone already bound to an account rolls registration back', async () => {
  const challenge = '12345678-1234-1234-1234-123456789abc'
  const code = '123456'
  const codeHash = createHmac('sha256', process.env.WHATSAPP_VERIFICATION_SECRET).update(challenge + ':' + code).digest()
  let rolledBack = false
  const connection = {
    async beginTransaction() {},
    async rollback() { rolledBack = true },
    release() {},
    async execute(sql, args) {
      if (sql.startsWith('SELECT id FROM communities')) return [[{ id: 'hk-north' }]]
      if (sql.includes('FROM registration_verifications')) {
        return [[{ challenge_id: challenge, code_hash: codeHash, valid: 1, attempts: 0, consumed: 0 }]]
      }
      if (sql.startsWith('UPDATE registration_verifications') || sql.startsWith('INSERT INTO members ')) return [{}]
      if (sql.startsWith('INSERT INTO member_credentials')) {
        assert.equal(args[5], '+85291234567')
        throw Object.assign(new Error('duplicate'), {
          code: 'ER_DUP_ENTRY',
          sqlMessage: "Duplicate entry '+85291234567' for key 'member_credentials.member_credentials_verified_phone_key'",
        })
      }
      assert.fail('Duplicate phone must not create a session or opening credit')
    },
  }
  await assert.rejects(registerMember({ async getConnection() { return connection } }, {
    name: '驗收成員', community_id: 'hk-north', username: 'other_account', password: 'example-password',
    phone: '9123 4567', challenge_id: challenge, verification_code: code,
  }), { statusCode: 409, message: 'verified_phone_taken' })
  assert.equal(rolledBack, true)
})

test('settings binds a verification code to its member and skips sending once verified', async t => {
  const send = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 201 }))
  const actor = { community_id: 'hk-north', id: 'member', role: 'member' }
  const other = { ...actor, id: 'other' }
  let verifiedPhone = null
  let saved
  const connection = {
    async beginTransaction() {},
    async commit() {},
    async rollback() {},
    release() {},
    async execute(sql, args) {
      if (sql.includes('FROM members WHERE')) {
        return [[{ ...actor, id: args[1], account_state: 'active', origin_community_id: null }]]
      }
      if (sql.startsWith('SELECT verified_phone')) return [[{ verified_phone: args[1] === actor.id ? verifiedPhone : null }]]
      if (sql.startsWith('SELECT 1 AS present')) return [[]]
      if (sql.includes('SELECT TIMESTAMPDIFF')) return [[{ cooldown: 0, window_remaining: 0, send_count: 0 }]]
      if (sql.startsWith('UPDATE registration_verifications SET challenge_id')) {
        saved = { challenge_id: args[0], code_hash: args[1], valid: 1, attempts: 0, consumed: 0 }
      }
      if (sql.startsWith('SELECT challenge_id')) return [[saved]]
      if (sql.includes('attempts=attempts+1')) saved.attempts++
      if (sql.includes('consumed=TRUE')) saved.consumed = 1
      if (sql.startsWith('UPDATE member_credentials SET verified_phone')) {
        assert.equal(args[2], actor.id)
        verifiedPhone = args[0]
      }
      return [{}]
    },
  }
  const db = { async getConnection() { return connection } }
  const phone = '91234567'
  const { challenge_id } = await sendRegistrationCode(db, { phone }, actor)
  const verification_code = JSON.parse(send.mock.calls[0].arguments[1].body.get('ContentVariables'))['1']
  const input = { phone, challenge_id, verification_code }
  await assert.rejects(verifyMemberPhone(db, other, input), { statusCode: 400 })
  assert.equal(await consumeRegistrationCode(connection, input), null)
  assert.equal(saved.attempts, 2)
  assert.deepEqual(await verifyMemberPhone(db, actor, input), { whatsapp_verified: true })
  assert.equal(verifiedPhone, '+85291234567')
  assert.equal(saved.consumed, 1)
  assert.deepEqual(await sendRegistrationCode(db, { phone: '98765432' }, actor), { whatsapp_verified: true })
  assert.deepEqual(await verifyMemberPhone(db, actor, { phone: '98765432' }), { whatsapp_verified: true })
  assert.equal(verifiedPhone, '+85291234567')
  assert.equal(send.mock.callCount(), 1)
})
