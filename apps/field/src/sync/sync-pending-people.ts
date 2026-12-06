import {
  confirmPersonOperation,
  readAllPendingOperations,
  readReadyOperations,
  type PendingOperation,
  type PersonCreationReceipt,
} from '../storage/field-database.ts'
import { confirmClinicalEntry } from '../storage/clinical-database.ts'
import { InactiveFieldProfileError, requireActiveFieldProfile, type FieldProfile } from '../storage/field-profile.ts'

type SyncResult = {
  status: 'completed' | 'session' | 'conflict' | 'retry' | 'blocked' | 'revoked'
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
  profile: FieldProfile,
  fetchOperation: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<SyncResult> {
  const confirmed: PersonCreationReceipt[] = []
  if (!token.trim() || signal?.aborted) return { status: 'session', confirmed }
  const { professionalId } = profile

  let conflictFound = false
  const attempted = new Set<string>()
  try {
    while (true) {
      await requireActiveFieldProfile(database, profile)
      signal?.throwIfAborted()
      const ready = (await readReadyOperations(database)).filter((operation) =>
        !attempted.has(operation.operationId) && operation.professionalId === professionalId)
      signal?.throwIfAborted()
      if (ready.length === 0) {
        if (conflictFound) return { status: 'conflict', confirmed }
        const pending = await readAllPendingOperations(database)
        signal?.throwIfAborted()
        return { status: pending.some((operation) => operation.professionalId === professionalId) ? 'blocked' : 'completed', confirmed }
      }
      for (const operation of ready) {
        await requireActiveFieldProfile(database, profile)
        signal?.throwIfAborted()
        attempted.add(operation.operationId)
        const { operationId, resourceId, resourceType, action, payload, baseVersion, createdAt } = operation
        const command = { operationId, resourceType, resourceId, action, payload, baseVersion, createdAt }
        const response = await fetchOperation(endpoint, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          credentials: 'omit',
          redirect: 'error',
          cache: 'no-store',
          signal,
          body: JSON.stringify(command),
        })
        signal?.throwIfAborted()
        if (response.status === 401 || response.status === 403) return { status: 'session', confirmed }
        if (response.status === 409) {
          conflictFound = true
          continue
        }
        if (response.status !== 200) return { status: 'retry', confirmed }

        const receipt: unknown = await response.json()
        signal?.throwIfAborted()
        if (!matchesOperation(receipt, operation)) return { status: 'retry', confirmed }

        if (operation.resourceType === 'person') await confirmPersonOperation(database, receipt, profile, signal)
        else await confirmClinicalEntry(database, operation, receipt.version, profile, signal)
        confirmed.push(receipt)
      }
    }
  } catch (error) {
    if (error instanceof InactiveFieldProfileError) return { status: 'revoked', confirmed }
    return { status: signal?.aborted ? 'session' : 'retry', confirmed }
  }
}
