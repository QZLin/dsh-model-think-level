import type { KeyManagerClient } from './key-manager-client.js'
import { storedKeyLists } from './key-list-store.js'

const WARM_DELAY_MS = 1_500
const WARM_CONCURRENCY = 2
const WARM_LIMIT = 8
const WARM_MIN_AGE_MS = 60_000

export interface KeyListWarmOptions {
  /** Delay before the first read, so boot work wins. */
  readonly delayMs?: number
  readonly concurrency?: number
  readonly limit?: number
  readonly minAgeMs?: number
  readonly now?: () => number
}

export function warmStoredKeyLists(
  client: Pick<KeyManagerClient, 'list'>,
  options: KeyListWarmOptions = {},
): () => void {
  const delayMs = options.delayMs ?? WARM_DELAY_MS
  const concurrency = Math.max(1, options.concurrency ?? WARM_CONCURRENCY)
  const limit = Math.max(1, options.limit ?? WARM_LIMIT)
  const minAgeMs = options.minAgeMs ?? WARM_MIN_AGE_MS
  const now = options.now ?? Date.now

  const at = now()
  const queue = storedKeyLists()
    .filter(entry => at - entry.savedAt >= minAgeMs)
    .slice(0, limit)
    .map(entry => entry.route)

  let cancelled = false
  let running = 0

  const drain = (): void => {
    while (!cancelled && running < concurrency) {
      const route = queue.shift()
      if (route === undefined) return
      running += 1
      // Starting inside a promise also catches a synchronous throw from an
      // older transport; both outcomes release the queue slot.
      void Promise.resolve()
        .then(() => client.list(route, { preferCache: true }))
        .catch(() => undefined)
        .finally(() => {
          running -= 1
          drain()
        })
    }
  }

  const timer = setTimeout(() => {
    if (!cancelled) drain()
  }, delayMs)

  return () => {
    cancelled = true
    clearTimeout(timer)
  }
}
