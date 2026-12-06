import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import type { ScryptOptions } from 'node:crypto'

const cost = 32_768
const blockSize = 8
const parallelization = 1
const keyLength = 64
const options: ScryptOptions = { N: cost, r: blockSize, p: parallelization, maxmem: 64 * 1024 * 1024 }

function deriveKey(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, keyLength, options, (error, key) => {
      if (error) reject(error)
      else resolve(key as Buffer)
    })
  })
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16)
  const key = await deriveKey(password, salt)
  return `scrypt$${cost}$${blockSize}$${parallelization}$${salt.toString('base64url')}$${key.toString('base64url')}`
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const [algorithm, storedCost, storedBlockSize, storedParallelization, saltValue, keyValue, extra] = storedHash.split('$')
  if (algorithm !== 'scrypt' || extra !== undefined || storedCost !== String(cost) ||
      storedBlockSize !== String(blockSize) || storedParallelization !== String(parallelization) || !saltValue || !keyValue) {
    return false
  }

  try {
    const salt = Buffer.from(saltValue, 'base64url')
    const expected = Buffer.from(keyValue, 'base64url')
    if (salt.byteLength !== 16 || expected.byteLength !== keyLength) return false
    const actual = await deriveKey(password, salt)
    return timingSafeEqual(actual, expected)
  } catch {
    return false
  }
}
