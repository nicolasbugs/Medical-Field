import { describe, expect, it, vi } from 'vitest'
import { PostgresIdentityRepository } from '../src/postgres-repository.js'

describe('PostgresIdentityRepository', () => {
  it('looks up a normalized professional registration and returns its roles', async () => {
    const query = vi.fn(async () => ({ rows: [{
      id: 'd901f67e-771d-4c78-b197-8c5dd42ad940',
      displayName: 'Socorrista Sintético',
      status: 'active',
      passwordHash: 'scrypt-hash',
      roles: ['field'],
    }] }))
    const end = vi.fn(async () => {})
    const repository = new PostgresIdentityRepository({ query, end })

    await expect(repository.findProfessional({ kind: 'rescuer', issuer: 'UNIVATES', number: 'SOC001' }))
      .resolves.toEqual({
        id: 'd901f67e-771d-4c78-b197-8c5dd42ad940',
        displayName: 'Socorrista Sintético',
        status: 'active',
        passwordHash: 'scrypt-hash',
        roles: ['field'],
      })
    expect(query).toHaveBeenCalledWith(expect.stringContaining('identity.professional_registrations'),
      ['rescuer', 'UNIVATES', 'SOC001'])
    await repository.close()
    expect(end).toHaveBeenCalledOnce()
  })

  it('returns null when no registration matches', async () => {
    const repository = new PostgresIdentityRepository({
      query: vi.fn(async () => ({ rows: [] })),
      end: vi.fn(async () => {}),
    })

    await expect(repository.findProfessional({ kind: 'crm', issuer: 'RS', number: '123' })).resolves.toBeNull()
  })

  it('stores request metadata without a body or credential field', async () => {
    const query = vi.fn(async (_sql: string, _values: unknown[]) => ({ rows: [] }))
    const repository = new PostgresIdentityRepository({ query, end: vi.fn(async () => {}) })
    const event = {
      event: 'http_request' as const,
      requestId: 'request-1',
      occurredAt: '2026-12-05T20:00:00.000Z',
      clientIp: '127.0.0.1',
      professionalId: null,
      method: 'POST',
      route: '/auth/login',
      statusCode: 401,
      durationMs: 2,
    }

    await repository.logAccess(event)

    expect(query.mock.calls[0]?.[0]).toContain('identity.http_access_logs')
    expect(query.mock.calls[0]?.[1].slice(1)).toEqual([
      'request-1', '2026-12-05T20:00:00.000Z', '127.0.0.1', null, 'POST', '/auth/login', 401, 2,
    ])
    expect(query.mock.calls[0]?.[1][0]).toMatch(/[0-9a-f-]{36}/)
    expect(JSON.stringify(query.mock.calls)).not.toContain('password')
    expect(JSON.stringify(query.mock.calls)).not.toContain('synthetic-password')
  })
})
