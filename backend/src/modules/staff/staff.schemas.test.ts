import assert from 'node:assert/strict'
import { test } from 'node:test'
import { staffInviteCreateSchema, staffMemberUpdateSchema } from './staff.schemas.js'

test('staff invite defaults to a bounded three-day expiry', () => {
  const parsed = staffInviteCreateSchema.parse({
    email: 'chef@example.com',
    firstName: 'Mina',
    lastName: 'Khan',
    role: 'KITCHEN',
  })
  assert.equal(parsed.email, 'chef@example.com')
  assert.equal(parsed.expiresInHours, 72)
})

test('staff invite rejects administrator role escalation', () => {
  assert.throws(() => staffInviteCreateSchema.parse({
    email: 'admin@example.com',
    firstName: 'Ari',
    lastName: 'Khan',
    role: 'ADMIN',
  }))
})

test('staff member updates require at least one operational role', () => {
  assert.throws(() => staffMemberUpdateSchema.parse({ roles: [], status: 'ACTIVE' }))
  assert.deepEqual(staffMemberUpdateSchema.parse({ roles: ['DELIVERY', 'SUPPORT'], status: 'SUSPENDED' }), {
    roles: ['DELIVERY', 'SUPPORT'],
    status: 'SUSPENDED',
  })
})
