import { readdir, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Pool } from 'pg'
import { applyIdentityMigrations } from './migration-runner.js'

const databaseUrl = process.env.IDENTITY_DATABASE_URL ?? ''
if (!databaseUrl) throw new Error('IDENTITY_DATABASE_URL is required')

const migrationsDirectory = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations')
const filenames = (await readdir(migrationsDirectory))
  .filter((name) => /^\d+_[a-z0-9_-]+\.sql$/.test(name))
  .sort()
const migrations = await Promise.all(filenames.map(async (filename) => ({
  version: filename.slice(0, filename.indexOf('_')),
  sql: await readFile(join(migrationsDirectory, filename), 'utf8'),
})))
const pool = new Pool({ connectionString: databaseUrl })

try {
  const client = await pool.connect()
  try {
    await applyIdentityMigrations(client, migrations)
  } finally {
    client.release()
  }
} finally {
  await pool.end()
}
