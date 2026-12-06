import { expect, it, vi } from 'vitest'
import { applyIdentityMigrations } from '../src/migration-runner.js'

it('serializes schema setup and application behind a PostgreSQL transaction lock', async () => {
  const query = vi.fn(async (_sql: string, _values?: unknown[]) => ({ rowCount: 0 }))
  await applyIdentityMigrations({ query }, [{ version: '001', sql: 'MIGRATION_001' }])

  const commands = query.mock.calls.map(([sql]) => sql)
  expect(commands.slice(0, 3)).toEqual(['BEGIN ISOLATION LEVEL READ COMMITTED', expect.stringContaining('pg_advisory_xact_lock'),
    'CREATE SCHEMA IF NOT EXISTS identity'])
  expect(commands.at(-1)).toBe('COMMIT')
  expect(query).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO identity.schema_migrations'), ['001'])
})

it('preserves applied versions and rolls back a failed next migration', async () => {
  const query = vi.fn(async (sql: string, values?: unknown[]) => {
    if (sql === 'BROKEN_002') throw new Error('synthetic failure')
    return { rowCount: sql.startsWith('SELECT version') && values?.[0] === '001' ? 1 : 0 }
  })

  await expect(applyIdentityMigrations({ query }, [{ version: '001', sql: 'MIGRATION_001' },
    { version: '002', sql: 'BROKEN_002' }])).rejects.toThrow('synthetic failure')
  const commands = query.mock.calls.map(([sql]) => sql)
  expect(commands).not.toContain('MIGRATION_001')
  expect(query).not.toHaveBeenCalledWith(expect.stringContaining('INSERT INTO identity.schema_migrations'), ['002'])
  expect(commands.at(-1)).toBe('ROLLBACK')
})
