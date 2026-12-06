import { committedWrite, readRequest } from './indexed-db.ts'

export const fieldProfileStore = 'fieldProfile'
const activeProfileKey = 'active'

export type FieldProfile = { professionalId: string; displayName: string; activationId: string }
type StoredFieldProfile = FieldProfile & { logoutPending?: true }

export class InactiveFieldProfileError extends DOMException {
  constructor() { super('A ativação do perfil foi encerrada.', 'AbortError') }
}

export function sameFieldProfile(current: FieldProfile | undefined, expected: FieldProfile): boolean {
  return current?.professionalId === expected.professionalId && current.activationId === expected.activationId
}

function logoutKey(database: IDBDatabase, activationId: string) {
  return `medical-field-logout-${database.name}-${activationId}`
}

export function isFieldProfileRevoked(database: IDBDatabase, profile: StoredFieldProfile): boolean {
  if (profile.logoutPending) return true
  try { return localStorage.getItem(logoutKey(database, profile.activationId)) === profile.activationId } catch { return false }
}

export function readStoredFieldProfile(database: IDBDatabase): Promise<StoredFieldProfile | undefined> {
  return readRequest(database.transaction(fieldProfileStore).objectStore(fieldProfileStore).get(activeProfileKey))
}

export async function readFieldProfile(database: IDBDatabase): Promise<FieldProfile | undefined> {
  const profile = await readStoredFieldProfile(database)
  return profile && !isFieldProfileRevoked(database, profile) ? profile : undefined
}

export async function requireActiveFieldProfile(database: IDBDatabase, profile: FieldProfile): Promise<void> {
  if (!sameFieldProfile(await readFieldProfile(database), profile)) throw new InactiveFieldProfileError()
}

export function writeFieldProfile(database: IDBDatabase, profile: FieldProfile): Promise<void> {
  return committedWrite(database, [fieldProfileStore], (transaction) => {
    transaction.objectStore(fieldProfileStore).put(profile, activeProfileKey)
  })
}

export function revokeFieldProfile(database: IDBDatabase, profile: FieldProfile): Promise<void> {
  try { localStorage.setItem(logoutKey(database, profile.activationId), profile.activationId) } catch { /* IndexedDB can still revoke the profile. */ }
  return committedWrite(database, [fieldProfileStore], (transaction) => {
    const profiles = transaction.objectStore(fieldProfileStore)
    const active = profiles.get(activeProfileKey)
    active.onsuccess = () => {
      const stored: StoredFieldProfile | undefined = active.result
      if (!stored || stored.logoutPending || !sameFieldProfile(stored, profile)) return
      profiles.put({ ...stored, logoutPending: true }, activeProfileKey)
    }
  })
}

export async function removeFieldProfile(database: IDBDatabase, profile: FieldProfile): Promise<void> {
  await committedWrite(database, [fieldProfileStore], (transaction) => {
    const profiles = transaction.objectStore(fieldProfileStore)
    const active = profiles.get(activeProfileKey)
    active.onsuccess = () => {
      if (!sameFieldProfile(active.result, profile)) return
      try { profiles.delete(activeProfileKey) } catch { transaction.abort() }
    }
  })
  try {
    const key = logoutKey(database, profile.activationId)
    if (localStorage.getItem(key) === profile.activationId) localStorage.removeItem(key)
  } catch { /* The removed activation will no longer match the marker. */ }
}

export async function writeAsActiveProfile(database: IDBDatabase, stores: string[], profile: FieldProfile,
  write: (transaction: IDBTransaction) => void, signal?: AbortSignal): Promise<void> {
  let revoked = false
  try {
    await committedWrite(database, [...stores, fieldProfileStore], (transaction) => {
      const active = transaction.objectStore(fieldProfileStore).get(activeProfileKey)
      active.onsuccess = () => {
        const stored: StoredFieldProfile | undefined = active.result
        if (!stored || isFieldProfileRevoked(database, stored) || !sameFieldProfile(stored, profile)) {
          revoked = true
          transaction.abort()
          return
        }
        write(transaction)
      }
    }, signal)
  } catch (error) {
    if (revoked) throw new InactiveFieldProfileError()
    throw error
  }
}
