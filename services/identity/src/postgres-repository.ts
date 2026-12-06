import { randomUUID } from 'node:crypto'
import type { IdentityAccessEvent, IdentityRepository, ProfessionalCredential, RegistrationLookup } from './app.js'

type QueryResult = { rows: Array<Record<string, unknown>> }
type QueryPool = {
  query: (sql: string, values: unknown[]) => Promise<QueryResult>
  end: () => Promise<void>
}

export class PostgresIdentityRepository implements IdentityRepository {
  constructor(private readonly pool: QueryPool) {}

  async findProfessional(registration: RegistrationLookup): Promise<ProfessionalCredential | null> {
    const result = await this.pool.query(`
      SELECT professionals.id::text AS id, professionals.display_name AS "displayName",
        professionals.status AS status, credentials.password_hash AS "passwordHash",
        COALESCE(array_remove(array_agg(roles.role), NULL), ARRAY[]::text[]) AS roles
      FROM identity.professional_registrations AS registrations
      JOIN identity.professionals AS professionals ON professionals.id = registrations.professional_id
      JOIN identity.credentials AS credentials ON credentials.professional_id = professionals.id
      LEFT JOIN identity.professional_roles AS roles ON roles.professional_id = professionals.id
      WHERE registrations.kind = $1 AND registrations.issuer = $2
        AND registrations.number_normalized = $3
      GROUP BY professionals.id, credentials.password_hash`,
    [registration.kind, registration.issuer, registration.number])
    const row = result.rows[0]
    if (!row) return null
    return {
      id: String(row.id),
      displayName: String(row.displayName),
      status: String(row.status),
      passwordHash: String(row.passwordHash),
      roles: Array.isArray(row.roles) ? row.roles.map(String) : [],
    }
  }

  async logAccess(event: IdentityAccessEvent): Promise<void> {
    await this.pool.query(`
      INSERT INTO identity.http_access_logs
        (id, request_id, occurred_at, client_ip, professional_id, method, route, status_code, duration_ms)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [randomUUID(), event.requestId, event.occurredAt, event.clientIp, event.professionalId,
      event.method, event.route, event.statusCode, event.durationMs])
  }

  async close(): Promise<void> {
    await this.pool.end()
  }
}
