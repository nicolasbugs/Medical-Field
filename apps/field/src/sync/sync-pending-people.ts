import {
  confirmPersonOperation,
  readReadyOperations,
  type PendingOperation,
  type PersonCreationReceipt,
} from '../storage/field-database.ts'
import { confirmClinicalEntry } from '../storage/clinical-database.ts'

type SyncResult = {
  status: 'completed' | 'session' | 'conflict' | 'retry'
  confirmed: PersonCreationReceipt[]
}

function matchesOperation(value: unknown, operation: PendingOperation): value is PersonCreationReceipt {
  if (typeof value !== 'object' || value === null) return false

  const receipt: Partial<PersonCreationReceipt> = value
  return receipt.status === 'confirmed' && receipt.operationId === operation.operationId &&
    receipt.resourceId === operation.resourceId && receipt.version === (operation.baseVersion ?? 0) + 1
}

export async function syncPendingPeople(
  database: IDBDatabase,
  endpoint: string,
  token: string,
  fetchOperation: typeof fetch = fetch,
): Promise<SyncResult> {
  const confirmed: PersonCreationReceipt[] = []
  if (!token.trim()) return { status: 'session', confirmed }

  let conflictFound = false
  const attempted = new Set<string>()
  try {
    while (true) {
      const ready = (await readReadyOperations(database)).filter((operation) => !attempted.has(operation.operationId))
      if (ready.length === 0) break
      for (const operation of ready) {
        attempted.add(operation.operationId)
        const { operationId, resourceId, resourceType, action, payload, baseVersion, createdAt } = operation
        const command = { operationId, resourceType, resourceId, action, payload, baseVersion, createdAt }
        const response = await fetchOperation(endpoint, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          credentials: 'omit',
          redirect: 'error',
          cache: 'no-store',
          body: JSON.stringify(command),
        })
        if (response.status === 401 || response.status === 403) return { status: 'session', confirmed }
        if (response.status === 409) {
          conflictFound = true
          continue
        }
        if (response.status !== 200) return { status: 'retry', confirmed }

        const receipt: unknown = await response.json()
        if (!matchesOperation(receipt, operation)) return { status: 'retry', confirmed }

        if (operation.resourceType === 'person') await confirmPersonOperation(database, receipt)
        else await confirmClinicalEntry(database, operation, receipt.version)
        confirmed.push(receipt)
      }
    }
  } catch {
    return { status: 'retry', confirmed }
  }
  return { status: conflictFound ? 'conflict' : 'completed', confirmed }
}
