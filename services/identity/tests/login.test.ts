import { afterEach, describe, expect, it, vi } from 'vitest'
import { jwtVerify } from 'jose'
import { buildIdentityApp, type IdentityRepository } from '../src/app.js'

const signingKey = new TextEncoder().encode('medical-field-test-secret-at-least-thirty-two-bytes')
const professionalId = 'd901f67e-771d-4c78-b197-8c5dd42ad940'
const deviceId = '278426b5-f183-4efc-bf3f-c7cc79d73012'
const activeProfessional = {
  id: professionalId,
  displayName: 'Socorrista Sintético',
  status: 'active',
  passwordHash: 'test-hash',
  roles: ['field'],
}

function createApp(
  professional = activeProfessional,
  passwordMatches = true,
  logAccess?: (event: { professionalId: string | null; route: string; statusCode: number }) => void,
) {
  const repository: IdentityRepository = {
    findProfessional: vi.fn(async () => professional),
    close: vi.fn(async () => {}),
  }
  const app = buildIdentityApp({
    repository,
    signingKey,
    issuer: 'medical-field-test',
    audiences: ['clinical-api', 'documents-api'],
    verifyPassword: async () => passwordMatches,
    logAccess,
  })
  return { app, repository }
}

const loginBody = {
  kind: 'rescuer',
  issuer: 'Univates',
  number: 'SOC-001',
  password: 'synthetic-password',
  deviceId,
}

afterEach(() => vi.restoreAllMocks())

describe('POST /auth/login', () => {
  it.each([{ issuer: '   ' }, { number: ' .- ' }])('rejects a registration empty after normalization: %o', async (invalid) => {
    const { app, repository } = createApp()
    try {
      const response = await app.inject({ method: 'POST', url: '/auth/login', payload: { ...loginBody, ...invalid } })
      expect(response.statusCode).toBe(400)
      expect(response.json()).toEqual({ code: 'invalid_request' })
      expect(repository.findProfessional).not.toHaveBeenCalled()
    } finally {
      await app.close()
    }
  })

  it('issues a scoped session for an active field professional', async () => {
    const { app, repository } = createApp()
    const response = await app.inject({ method: 'POST', url: '/auth/login', payload: loginBody })

    expect(response.statusCode).toBe(200)
    const body = response.json()
    expect(body.professionalId).toBe(professionalId)
    const { payload } = await jwtVerify(body.accessToken, signingKey, {
      issuer: 'medical-field-test', audience: ['clinical-api', 'documents-api'],
    })
    expect(payload).toMatchObject({
      sub: professionalId,
      device_id: deviceId,
      scope: 'clinical:read clinical:sync',
    })
    expect(body.expiresIn).toBeGreaterThan(0)
    expect(repository.findProfessional).toHaveBeenCalledWith({
      kind: 'rescuer', issuer: 'UNIVATES', number: 'SOC001',
    })
    await app.close()
  })

  it('returns the same unauthorized response for a wrong password', async () => {
    const { app } = createApp(activeProfessional, false)
    const response = await app.inject({ method: 'POST', url: '/auth/login', payload: loginBody })

    expect(response.statusCode).toBe(401)
    expect(response.json()).toEqual({ code: 'invalid_credentials' })
    await app.close()
  })

  it('does not issue a session to an inactive professional', async () => {
    const { app } = createApp({ ...activeProfessional, status: 'inactive' })
    const response = await app.inject({ method: 'POST', url: '/auth/login', payload: loginBody })

    expect(response.statusCode).toBe(401)
    expect(response.json()).toEqual({ code: 'invalid_credentials' })
    await app.close()
  })

  it('requires a stable device ID for a field session', async () => {
    const { app } = createApp()
    const { deviceId: _deviceId, ...missingDevice } = loginBody
    const response = await app.inject({ method: 'POST', url: '/auth/login', payload: missingDevice })

    expect(response.statusCode).toBe(400)
    expect(response.json()).toMatchObject({ code: 'invalid_request' })
    await app.close()
  })

  it('issues portal scopes without requiring a device ID', async () => {
    const { app } = createApp({ ...activeProfessional, roles: ['portal'] })
    const { deviceId: _deviceId, ...portalLogin } = loginBody
    const response = await app.inject({ method: 'POST', url: '/auth/login', payload: portalLogin })
    const { payload } = await jwtVerify(response.json().accessToken, signingKey, {
      issuer: 'medical-field-test', audience: ['clinical-api', 'documents-api'],
    })

    expect(response.statusCode).toBe(200)
    expect(payload.scope).toBe('clinical:read documents:read documents:send')
    expect(payload.device_id).toBeUndefined()
    await app.close()
  })

  it('selects portal scopes for a professional with both roles when no device is supplied', async () => {
    const { app } = createApp({ ...activeProfessional, roles: ['field', 'portal'] })
    const { deviceId: _deviceId, ...portalLogin } = loginBody
    const response = await app.inject({ method: 'POST', url: '/auth/login', payload: portalLogin })
    const { payload } = await jwtVerify(response.json().accessToken, signingKey, {
      issuer: 'medical-field-test', audience: ['clinical-api', 'documents-api'],
    })

    expect(response.statusCode).toBe(200)
    expect(payload.scope).toBe('clinical:read documents:read documents:send')
    expect(payload.device_id).toBeUndefined()
    await app.close()
  })

  it('selects field scopes for a professional with both roles when a device is supplied', async () => {
    const { app } = createApp({ ...activeProfessional, roles: ['field', 'portal'] })
    const response = await app.inject({ method: 'POST', url: '/auth/login', payload: loginBody })
    const { payload } = await jwtVerify(response.json().accessToken, signingKey, {
      issuer: 'medical-field-test', audience: ['clinical-api', 'documents-api'],
    })

    expect(response.statusCode).toBe(200)
    expect(payload.scope).toBe('clinical:read clinical:sync')
    expect(payload.device_id).toBe(deviceId)
    await app.close()
  })

  it('records login metadata without writing the credential to the audit event', async () => {
    const events: Array<{ professionalId: string | null; route: string; statusCode: number }> = []
    const { app } = createApp(activeProfessional, true, (event) => events.push(event))
    await app.inject({ method: 'POST', url: '/auth/login', payload: loginBody })

    expect(events).toEqual([expect.objectContaining({
      professionalId,
      route: '/auth/login',
      statusCode: 200,
    })])
    expect(JSON.stringify(events)).not.toContain(loginBody.password)
    await app.close()
  })

  it('keeps the raw request URL out of automatic logs', async () => {
    const event = vi.fn()
    const { app } = createApp(activeProfessional, true, event)
    const info = vi.spyOn(app.log, 'info').mockImplementation(() => {})
    app.setChildLoggerFactory(() => app.log)
    try {
      await app.inject({ method: 'POST', url: '/auth/login?unexpected=synthetic-private-value', payload: loginBody })
      expect(event).toHaveBeenCalledWith(expect.objectContaining({ route: '/auth/login' }))
      expect(JSON.stringify(info.mock.calls)).not.toContain('synthetic-private-value')
    } finally {
      await app.close()
    }
  })

  it('records the forwarded client address only from an explicitly trusted proxy', async () => {
    const events: Array<{ clientIp: string | null }> = []
    const repository: IdentityRepository = {
      findProfessional: vi.fn(async () => activeProfessional),
      close: vi.fn(async () => {}),
    }
    const app = buildIdentityApp({
      repository, signingKey, issuer: 'medical-field-test', audiences: ['clinical-api'],
      verifyPassword: async () => true, trustedProxyAddresses: ['127.0.0.1'],
      logAccess: (event) => { events.push(event) },
    })

    await app.inject({
      method: 'POST', url: '/auth/login', payload: loginBody,
      headers: { 'x-forwarded-for': '192.0.2.10' },
    })

    expect(events[0].clientIp).toBe('192.0.2.10')
    await app.close()
  })

  it('returns client errors for malformed JSON and unsupported media types', async () => {
    const { app } = createApp()
    const malformed = await app.inject({
      method: 'POST', url: '/auth/login', headers: { 'content-type': 'application/json' }, payload: '{',
    })
    const unsupported = await app.inject({
      method: 'POST', url: '/auth/login', headers: { 'content-type': 'text/plain' }, payload: 'invalid',
    })

    expect(malformed.statusCode).toBe(400)
    expect(malformed.json()).toEqual({ code: 'invalid_request' })
    expect([400, 415]).toContain(unsupported.statusCode)
    expect(unsupported.json()).toEqual({ code: 'invalid_request' })
    await app.close()
  })

  it('verifies a dummy password hash when the registration does not exist', async () => {
    const verifyPassword = vi.fn(async () => false)
    const repository: IdentityRepository = {
      findProfessional: vi.fn(async () => null), close: vi.fn(async () => {}),
    }
    const app = buildIdentityApp({
      repository, signingKey, issuer: 'medical-field-test', audiences: ['clinical-api'],
      verifyPassword, dummyPasswordHash: 'dummy-hash',
    })
    const response = await app.inject({ method: 'POST', url: '/auth/login', payload: loginBody })

    expect(response.statusCode).toBe(401)
    expect(verifyPassword).toHaveBeenCalledWith(loginBody.password, 'dummy-hash')
    await app.close()
  })

  it('rejects a professional without a field or portal role', async () => {
    const { app } = createApp({ ...activeProfessional, roles: ['unrecognized'] })
    const response = await app.inject({ method: 'POST', url: '/auth/login', payload: loginBody })

    expect(response.statusCode).toBe(403)
    expect(response.json()).toEqual({ code: 'access_denied' })
    await app.close()
  })
})
