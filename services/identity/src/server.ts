import { randomBytes } from 'node:crypto'
import { Pool } from 'pg'
import { buildIdentityApp } from './app.js'
import { PostgresIdentityRepository } from './postgres-repository.js'
import { hashPassword, verifyPassword } from './password.js'

const address = process.env.IDENTITY_ADDR ?? '127.0.0.1:8083'
const separator = address.lastIndexOf(':')
const host = address.slice(0, separator)
const port = Number(address.slice(separator + 1))
const secret = process.env.IDENTITY_JWT_SECRET ?? ''
const issuer = process.env.IDENTITY_JWT_ISSUER ?? ''
const audiences = (process.env.IDENTITY_JWT_AUDIENCES ?? '').split(',').map((item) => item.trim()).filter(Boolean)
const databaseUrl = process.env.IDENTITY_DATABASE_URL ?? ''

if (!host || !Number.isInteger(port) || port < 1 || port > 65_535 || Buffer.byteLength(secret) < 32 ||
    !issuer || audiences.length === 0 || !databaseUrl) {
  throw new Error('Identity service requires address, database, JWT secret, issuer and audiences')
}

const pool = new Pool({ connectionString: databaseUrl })
const repository = new PostgresIdentityRepository(pool)
const dummyPasswordHash = await hashPassword(randomBytes(32).toString('hex'))
const app = buildIdentityApp({
  repository,
  signingKey: Buffer.from(secret, 'utf8'),
  issuer,
  audiences,
  verifyPassword,
  dummyPasswordHash,
  trustedProxyAddresses: ['127.0.0.1', '::1'],
  logAccess: (event) => repository.logAccess(event),
})

await app.listen({ host, port })
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => void app.close())
}
