import {
  confirmPersonCreation,
  readPendingPersonCreations,
  type PendingPersonCreation,
  type PersonCreationReceipt,
} from '../storage/field-database.ts'

type SyncResult = {
  status: 'completed' | 'session' | 'conflict' | 'retry'
  confirmed: PersonCreationReceipt[]
}

function matchesOperation(value: unknown, operation: PendingPersonCreation): value is PersonCreationReceipt {
  if (typeof value !== 'object' || value === null) return false

  const receipt: Partial<PersonCreationReceipt> = value
  return receipt.status === 'confirmed' && receipt.operationId === operation.operationId &&
    receipt.resourceId === operation.resourceId && typeof receipt.version === 'number' &&
    Number.isSafeInteger(receipt.version) && receipt.version > 0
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
  try {
    for (const operation of await readPendingPersonCreations(database)) {
      const { status: _status, ...command } = operation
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

      await confirmPersonCreation(database, receipt)
      confirmed.push(receipt)
    }
  } catch {
    return { status: 'retry', confirmed }
  }
  return { status: conflictFound ? 'conflict' : 'completed', confirmed }
}
