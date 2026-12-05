import { committedWrite, readRequest } from './indexed-db.ts'

export type ClinicalFields = {
  'medical-record': { personId: string }
  encounter: { medicalRecordId: string; occurredAt: string; notes?: string }
  assessment: { encounterId: string; observedAt: string; systolic?: number; diastolic?: number; heartRate?: number;
    respiratoryRate?: number; oxygenSaturation?: number; temperature?: number; glasgowEye?: number; glasgowVerbal?: number; glasgowMotor?: number }
  'triage-assessment': { encounterId: string; assessedAt: string; protocolCode: 'Manchester' | 'START'; classificationCode: string }
  'medication-administration': { encounterId: string; medicationId: string; medicationLabel: string; administeredAt: string;
    quantity: number; unit: string; route: string }
}

export type ClinicalResource = keyof ClinicalFields

export type ClinicalEntry<K extends ClinicalResource> = ClinicalFields[K] & {
  id: string
  createdAt: string
  confirmedVersion: number | null
  syncStatus: 'pending' | 'synced'
}

export type PendingClinicalCreation = {
  operationId: string
  resourceType: ClinicalResource
  resourceId: string
  action: 'create'
  payload: ClinicalFields[ClinicalResource] & { id: string }
  baseVersion: null
  status: 'pending'
  createdAt: string
  prerequisiteOperationId?: string
}

export type CatalogMedication = { id: string; code: string; name: string }

const clinicalStores = {
  'medical-record': { name: 'medicalRecords', parent: 'people', field: 'personId' },
  encounter: { name: 'encounters', parent: 'medicalRecords', field: 'medicalRecordId' },
  assessment: { name: 'assessments', parent: 'encounters', field: 'encounterId' },
  'triage-assessment': { name: 'triageAssessments', parent: 'encounters', field: 'encounterId' },
  'medication-administration': { name: 'medicationAdministrations', parent: 'encounters', field: 'encounterId' },
}

export function createClinicalStores(database: IDBDatabase) {
  for (const { name, field } of Object.values(clinicalStores)) {
    const store = database.createObjectStore(name, { keyPath: 'id' })
    store.createIndex('parentId', field, { unique: name === 'medicalRecords' })
  }
  database.createObjectStore('medications', { keyPath: 'id' })
}

export async function readClinicalEntries<K extends ClinicalResource>(
  database: IDBDatabase, resource: K, parentId: string,
): Promise<ClinicalEntry<K>[]> {
  const name = clinicalStores[resource].name
  const entries: ClinicalEntry<K>[] = await readRequest(database.transaction(name).objectStore(name).index('parentId').getAll(parentId))
  return entries.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

export async function readMedicationCatalog(database: IDBDatabase): Promise<CatalogMedication[]> {
  const medications: CatalogMedication[] = await readRequest(database.transaction('medications').objectStore('medications').getAll())
  return medications.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
}

export function replaceMedicationCatalog(database: IDBDatabase, medications: CatalogMedication[]): Promise<void> {
  return committedWrite(database, ['medications'], (transaction) => {
    const catalog = transaction.objectStore('medications')
    catalog.clear()
    medications.forEach((medication) => catalog.add(medication))
  })
}

export async function saveClinicalEntry<K extends ClinicalResource>(
  database: IDBDatabase, resource: K, fields: ClinicalFields[K],
): Promise<ClinicalEntry<K>> {
  const { name, parent: parentStore } = clinicalStores[resource]
  const parentId = 'personId' in fields ? fields.personId
    : 'medicalRecordId' in fields ? fields.medicalRecordId : fields.encounterId
  const id = crypto.randomUUID()
  const operationId = crypto.randomUUID()
  const createdAt = new Date().toISOString()
  const entry: ClinicalEntry<K> = { ...fields, id, createdAt, confirmedVersion: null, syncStatus: 'pending' }
  await committedWrite(database, [name, parentStore, 'outbox'], (transaction) => {
    const outbox = transaction.objectStore('outbox')
    function save(prerequisiteOperationId?: string) {
      const operation: PendingClinicalCreation = {
        operationId, resourceType: resource, resourceId: id, action: 'create', payload: { ...fields, id },
        baseVersion: null, status: 'pending', createdAt,
        ...(prerequisiteOperationId ? { prerequisiteOperationId } : {}),
      }
      transaction.objectStore(name).add(entry)
      outbox.add(operation)
    }

    const parent = transaction.objectStore(parentStore).get(parentId)
    parent.onsuccess = () => {
      const saved: { confirmedVersion: number | null } | undefined = parent.result
      if (!saved) {
        transaction.abort()
        return
      }
      if (saved.confirmedVersion !== null) {
        save()
        return
      }

      const operations = outbox.index('resourceId').getAll(parentId)
      operations.onsuccess = () => {
        const prerequisite = operations.result.find((operation) => operation.action === 'create')
        if (prerequisite) save(prerequisite.operationId)
        else transaction.abort()
      }
    }
  })
  return entry
}

export function confirmClinicalEntry(database: IDBDatabase, operation: PendingClinicalCreation, version: number): Promise<void> {
  const { name } = clinicalStores[operation.resourceType]
  return committedWrite(database, [name, 'outbox'], (transaction) => {
    const outbox = transaction.objectStore('outbox')
    const queued = outbox.get(operation.operationId)
    queued.onsuccess = () => {
      if (!queued.result) return
      const entries = transaction.objectStore(name)
      const entry = entries.get(operation.resourceId)
      entry.onsuccess = () => {
        if (!entry.result) {
          transaction.abort()
          return
        }
        entries.put({ ...entry.result, confirmedVersion: version, syncStatus: 'synced' })
        outbox.delete(operation.operationId)
      }
    }
  })
}
