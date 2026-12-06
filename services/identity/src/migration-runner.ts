type Migration = { version: string; sql: string }
type MigrationConnection = { query(sql: string, values?: unknown[]): Promise<{ rowCount?: number | null }> }

export async function applyIdentityMigrations(connection: MigrationConnection, migrations: Migration[]): Promise<void> {
  await connection.query('BEGIN ISOLATION LEVEL READ COMMITTED')
  try {
    await connection.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['medical-field.identity.schema-migrations'])
    await connection.query('CREATE SCHEMA IF NOT EXISTS identity')
    await connection.query(`CREATE TABLE IF NOT EXISTS identity.schema_migrations (
      version text PRIMARY KEY,
      applied_at timestamptz NOT NULL
    )`)
    for (const { version, sql } of migrations) {
      const existing = await connection.query('SELECT version FROM identity.schema_migrations WHERE version = $1', [version])
      if (!existing.rowCount) {
        await connection.query(sql)
        await connection.query('INSERT INTO identity.schema_migrations (version, applied_at) VALUES ($1, now())', [version])
      }
    }
    await connection.query('COMMIT')
  } catch (error) {
    await connection.query('ROLLBACK')
    throw error
  }
}
