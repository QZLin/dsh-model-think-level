import type { KeyManagerClient } from '../key-manager-client.js'
import type { HostLabels } from './models-page-editor.js'
import { providerIdOfRow, rowsListOf } from './provider-order-drag.js'

interface PendingKeyList {
  readonly route: string
  readonly client: KeyManagerClient
}

export interface KeyPrefetchState {
  readonly requested: Set<string>
  readonly pending: PendingKeyList[]
  readonly running: Set<string>
  visible: boolean
}

export function createKeyPrefetchState(): KeyPrefetchState {
  return { requested: new Set(), pending: [], running: new Set(), visible: false }
}

const KEY_PREFETCH_CONCURRENCY = 2

/** Background warm-ups only; an editor's direct list read never waits here. */
function drainKeyPrefetch(state: KeyPrefetchState): void {
  while (state.visible && state.running.size < KEY_PREFETCH_CONCURRENCY) {
    const next = state.pending.shift()
    if (next === undefined) return
    state.running.add(next.route)
    // Starting in a promise also catches a synchronous throw from a test/older
    // client; both thrown and rejected reads release their queue slot.
    void Promise.resolve().then(() => next.client.list(next.route, { preferCache: true }))
      .catch(() => undefined)
      .finally(() => {
        state.running.delete(next.route)
        drainKeyPrefetch(state)
      })
  }
}

export interface KeyPrefetchDeps {
  readonly labels: () => HostLabels
  readonly client?: KeyManagerClient
}

export function reconcileKeyPrefetch(
  root: HTMLElement,
  deps: KeyPrefetchDeps,
  state: KeyPrefetchState,
  list: HTMLElement | undefined = rowsListOf(root),
): void {
  if (list === undefined) {
    // The Models page is gone: the opening is over, the next one re-asks.
    state.visible = false
    state.pending.length = 0
    return
  }
  if (!state.visible) {
    state.visible = true
    state.requested.clear()
  }
  const client = deps.client
  if (client === undefined) return
  const labels = deps.labels()
  for (const child of Array.from(list.children)) {
    if (!(child instanceof HTMLElement)) continue
    const id = providerIdOfRow(child, labels)
    if (id === undefined || state.requested.has(id)) continue
    state.requested.add(id)
    if (!state.running.has(id)) state.pending.push({ route: id, client })
  }
  drainKeyPrefetch(state)
}
