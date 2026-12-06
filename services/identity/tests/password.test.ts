import { describe, expect, it } from 'vitest'
import { hashPassword, verifyPassword } from '../src/password.js'

describe('password hashing', () => {
  it('stores a salted scrypt hash and verifies the matching password', async () => {
    const firstHash = await hashPassword('synthetic-password')
    const secondHash = await hashPassword('synthetic-password')

    expect(firstHash).not.toContain('synthetic-password')
    expect(firstHash).not.toBe(secondHash)
    await expect(verifyPassword('synthetic-password', firstHash)).resolves.toBe(true)
  })

  it('rejects a wrong password and malformed stored hash', async () => {
    const hash = await hashPassword('synthetic-password')

    await expect(verifyPassword('different-password', hash)).resolves.toBe(false)
    await expect(verifyPassword('synthetic-password', 'invalid')).resolves.toBe(false)
  })
})
