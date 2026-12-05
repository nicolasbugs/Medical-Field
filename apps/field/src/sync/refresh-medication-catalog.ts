import { replaceMedicationCatalog, type CatalogMedication } from '../storage/clinical-database.ts'

function isActiveMedication(item: unknown): item is CatalogMedication & { active: true } {
  if (typeof item !== 'object' || item === null) return false
  const medication: Partial<CatalogMedication & { active: boolean }> = item
  return medication.active === true && typeof medication.id === 'string' && medication.id.length > 0 &&
    typeof medication.name === 'string' && medication.name.trim().length > 0 &&
    typeof medication.code === 'string' && medication.code.trim().length > 0
}

export async function refreshMedicationCatalog(
  database: IDBDatabase, endpoint: string, token: string, fetchCatalog: typeof fetch = fetch,
): Promise<'completed' | 'session' | 'retry'> {
  if (!token.trim()) return 'session'
  try {
    const response = await fetchCatalog(endpoint, { method: 'GET', headers: { Authorization: `Bearer ${token}` },
      credentials: 'omit', redirect: 'error', cache: 'no-store' })
    if (response.status === 401 || response.status === 403) return 'session'
    if (response.status !== 200) return 'retry'
    const items: unknown = await response.json()
    if (!Array.isArray(items) || !items.every(isActiveMedication)) return 'retry'
    await replaceMedicationCatalog(database, items.map(({ id, name, code }) => ({ id, name, code })))
    return 'completed'
  } catch {
    return 'retry'
  }
}
