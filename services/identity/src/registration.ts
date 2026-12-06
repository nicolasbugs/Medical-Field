export type RegistrationLookup = { kind: string; issuer: string; number: string }

export function normalizeRegistration(registration: RegistrationLookup): RegistrationLookup | null {
  const kind = registration.kind.trim().toLowerCase()
  const issuer = registration.issuer.trim().toLocaleUpperCase('en-US')
  const number = registration.number.replace(/[\s.-]/g, '').toLocaleUpperCase('en-US')
  if (!['crm', 'coren', 'rescuer'].includes(kind) || !issuer || !number || issuer.length > 128 || number.length > 64) return null
  return { kind, issuer, number }
}
