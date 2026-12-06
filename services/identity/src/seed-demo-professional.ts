import { randomUUID } from 'node:crypto'
import { Pool } from 'pg'
import { hashPassword } from './password.js'
import { normalizeRegistration } from './registration.js'

const required = (name: string): string => {
  const value = process.env[name]?.trim()
  if (!value) throw new Error(`${name} is required`)
  return value
}

const databaseUrl = required('IDENTITY_DATABASE_URL')
const displayName = required('IDENTITY_SEED_DISPLAY_NAME')
const registration = normalizeRegistration({ kind: required('IDENTITY_SEED_KIND'),
  issuer: required('IDENTITY_SEED_ISSUER'), number: required('IDENTITY_SEED_NUMBER') })
const password = process.env.IDENTITY_SEED_PASSWORD ?? ''
const roles = required('IDENTITY_SEED_ROLES').split(',').map((role) => role.trim())
const supportedRoles = new Set(['field', 'portal'])

if (!registration || roles.some((role) => !supportedRoles.has(role))) {
  throw new Error('Use supported registration kinds and field or portal roles')
}
if (password.length < 12 || password.length > 256) {
  throw new Error('Use a password of 12 to 256 characters')
}

const pool = new Pool({ connectionString: databaseUrl })
const client = await pool.connect()
const id = randomUUID()
const now = new Date()

try {
  await client.query('BEGIN')
  await client.query(`INSERT INTO identity.professionals (id, display_name, status, created_at, updated_at)
    VALUES ($1, $2, 'active', $3, $3)`, [id, displayName, now])
  await client.query(`INSERT INTO identity.professional_registrations
    (id, professional_id, kind, issuer, number_normalized) VALUES ($1, $2, $3, $4, $5)`,
  [randomUUID(), id, registration.kind, registration.issuer, registration.number])
  await client.query('INSERT INTO identity.credentials (professional_id, password_hash, changed_at) VALUES ($1, $2, $3)',
    [id, await hashPassword(password), now])
  for (const role of roles) {
    await client.query('INSERT INTO identity.professional_roles (professional_id, role) VALUES ($1, $2)', [id, role])
  }
  await client.query('COMMIT')
  process.stdout.write(`Profissional sintético criado: ${id}\n`)
} catch (error) {
  await client.query('ROLLBACK')
  throw error
} finally {
  client.release()
  await pool.end()
}
