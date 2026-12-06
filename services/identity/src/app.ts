import Fastify, { LogController, type FastifyInstance, type FastifyRequest } from 'fastify'
import { SignJWT } from 'jose'
import { normalizeRegistration, type RegistrationLookup } from './registration.js'

export type ProfessionalCredential = {
  id: string
  displayName: string
  status: string
  passwordHash: string
  roles: string[]
}

export type { RegistrationLookup } from './registration.js'

export interface IdentityRepository {
  findProfessional(registration: RegistrationLookup): Promise<ProfessionalCredential | null>
  close(): Promise<void>
  logAccess?(event: IdentityAccessEvent): Promise<void>
}

export type IdentityAccessEvent = {
  event: 'http_request'
  requestId: string
  occurredAt: string
  clientIp: string | null
  professionalId: string | null
  method: string
  route: string
  statusCode: number
  durationMs: number
}

export type IdentityAppOptions = {
  repository: IdentityRepository
  signingKey: Uint8Array
  issuer: string
  audiences: string[]
  verifyPassword: (password: string, hash: string) => Promise<boolean>
  dummyPasswordHash?: string
  trustedProxyAddresses?: string[]
  clock?: () => Date
  accessTokenTtlSeconds?: number
  logAccess?: (event: IdentityAccessEvent) => void | Promise<void>
}

type LoginRequest = RegistrationLookup & { password: string; deviceId?: string }

declare module 'fastify' {
  interface FastifyRequest {
    identityProfessionalId?: string
  }
}

const roleScopes: Record<string, string[]> = {
  field: ['clinical:read', 'clinical:sync'],
  portal: ['clinical:read', 'documents:read', 'documents:send'],
}

const uuidPattern = '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'

function scopesFor(roles: string[]): string[] {
  return [...new Set(roles.flatMap((role) => roleScopes[role] ?? []))].sort()
}

export function buildIdentityApp(options: IdentityAppOptions): FastifyInstance {
  if (options.signingKey.byteLength < 32 || !options.issuer.trim() || options.audiences.length === 0) {
    throw new Error('JWT signing key, issuer and audiences are required')
  }

  const app = Fastify({
    logger: options.logAccess ? { level: 'info' } : false,
    logController: new LogController({ disableRequestLogging: true }),
    trustProxy: options.trustedProxyAddresses ?? false,
  })
  const startTimes = new WeakMap<FastifyRequest, number>()
  const clock = options.clock ?? (() => new Date())
  const ttl = options.accessTokenTtlSeconds ?? 28_800
  app.addHook('onClose', async () => options.repository.close())

  app.addHook('onRequest', async (request) => {
    startTimes.set(request, Date.now())
  })
  app.addHook('onResponse', async (request, reply) => {
    const event: IdentityAccessEvent = {
      event: 'http_request',
      requestId: request.id,
      occurredAt: clock().toISOString(),
      clientIp: request.ip || null,
      professionalId: request.identityProfessionalId ?? null,
      method: request.method,
      route: request.routeOptions.url ?? 'unmatched',
      statusCode: reply.statusCode,
      durationMs: Math.max(0, Date.now() - (startTimes.get(request) ?? Date.now())),
    }
    try {
      await options.logAccess?.(event)
    } catch {
      request.log.error({ requestId: event.requestId }, 'identity_access_log_write_failed')
    }
  })
  app.setErrorHandler((error, _request, reply) => {
    const statusCode = typeof error === 'object' && error !== null && 'statusCode' in error &&
      typeof error.statusCode === 'number' ? error.statusCode : 500
    if (statusCode >= 400 && statusCode < 500) return reply.code(statusCode).send({ code: 'invalid_request' })
    return reply.code(500).send({ code: 'internal_error' })
  })

  app.post<{ Body: LoginRequest }>('/auth/login', {
    schema: {
      body: {
        type: 'object',
        additionalProperties: false,
        required: ['kind', 'issuer', 'number', 'password'],
        properties: {
          kind: { type: 'string', enum: ['crm', 'coren', 'rescuer'] },
          issuer: { type: 'string', minLength: 1, maxLength: 128 },
          number: { type: 'string', minLength: 1, maxLength: 64 },
          password: { type: 'string', minLength: 12, maxLength: 256 },
          deviceId: { type: 'string', pattern: uuidPattern },
        },
      },
      response: {
        200: {
          type: 'object',
          required: ['accessToken', 'expiresIn', 'displayName', 'professionalId'],
          properties: {
            accessToken: { type: 'string' },
            expiresIn: { type: 'integer' },
            displayName: { type: 'string' },
            professionalId: { type: 'string', format: 'uuid' },
          },
        },
        '4xx': { type: 'object', required: ['code'], properties: { code: { type: 'string' } } },
        500: { type: 'object', required: ['code'], properties: { code: { type: 'string' } } },
      },
    },
  }, async (request, reply) => {
    const registration = normalizeRegistration(request.body)
    if (!registration) return reply.code(400).send({ code: 'invalid_request' })
    const professional = await options.repository.findProfessional(registration)
    let passwordMatches = false
    try {
      passwordMatches = await options.verifyPassword(
        request.body.password, professional?.passwordHash ?? options.dummyPasswordHash ?? '',
      )
    } catch {
      passwordMatches = false
    }
    if (!professional || professional.status !== 'active' || !passwordMatches) {
      return reply.code(401).send({ code: 'invalid_credentials' })
    }

    const deviceId = request.body.deviceId
    const role = deviceId ? 'field' : professional.roles.includes('portal') ? 'portal' : 'field'
    const scopes = professional.roles.includes(role) ? scopesFor([role]) : []
    if (scopes.length === 0) return reply.code(403).send({ code: 'access_denied' })
    if (role === 'field' && !request.body.deviceId) {
      return reply.code(400).send({ code: 'invalid_request' })
    }

    const now = clock()
    const claims: Record<string, string> = { scope: scopes.join(' ') }
    if (role === 'field' && deviceId) claims.device_id = deviceId
    const accessToken = await new SignJWT(claims)
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject(professional.id)
      .setIssuer(options.issuer)
      .setAudience(options.audiences)
      .setIssuedAt(Math.floor(now.getTime() / 1_000))
      .setExpirationTime(Math.floor(now.getTime() / 1_000) + ttl)
      .sign(options.signingKey)

    request.identityProfessionalId = professional.id
    return { accessToken, expiresIn: ttl, displayName: professional.displayName, professionalId: professional.id }
  })

  return app
}
