/**
 * A provider route may hold more than one key, and the keys need not see the same models: an
 * Anthropic-pinned key answers a different listing than the OpenAI-family one, and a gateway can
 * give two OpenAI keys different quotas while advertising different catalogues. Probing each key
 * separately answers "what does THIS key serve" — the question routing needs — but a picker and a
 * "detect models" button both ask the other question: "what does this provider serve at all?".
 * This module answers that one by keeping, per model, the keys that advertised it. Two rules are
 * inherited from the gateway practice this mirrors (magpie's `fetchPerKey`): - a model advertised
 * by several keys is ONE model, listing every key that serves it; - a key whose listing could not
 * be read this time keeps the models it was last seen serving, instead of making them disappear
 * from the catalogue (those models are reported as `retained`, so a caller can say the scope is
 * stale rather than fresh).
 */

import type { KeyProbeResult } from './key-probe.js'

export const DEFAULT_PROBE_CONCURRENCY = 4

const MODEL_ORDER = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })

export interface MergedModel {
  readonly id: string
  readonly keys: readonly string[]
}

export interface MergedListing {
  readonly models: readonly MergedModel[]
  readonly ids: readonly string[]
  readonly answered: readonly string[]
  readonly unreadable: readonly string[]
  readonly retained: readonly string[]
}

function idsOf(models: readonly string[] | undefined): string[] {
  if (models === undefined) return []
  const out: string[] = []
  const seen = new Set<string>()
  for (const id of models) {
    const trimmed = typeof id === 'string' ? id.trim() : ''
    if (trimmed.length === 0 || seen.has(trimmed)) continue
    seen.add(trimmed)
    out.push(trimmed)
  }
  return out
}

export function mergeKeyListings(
  results: readonly KeyProbeResult[],
  lastKnown?: ReadonlyMap<string, readonly string[]>,
): MergedListing {
  const order: string[] = []
  const keysByModel = new Map<string, string[]>()
  const answered: string[] = []
  const unreadable: string[] = []
  const retained: string[] = []
  const seenKeys = new Set<string>()

  const add = (ref: string, ids: readonly string[]): void => {
    for (const id of ids) {
      const owners = keysByModel.get(id)
      if (owners === undefined) {
        keysByModel.set(id, [ref])
        order.push(id)
      } else if (!owners.includes(ref)) {
        owners.push(ref)
      }
    }
  }

  for (const result of results) {
    if (seenKeys.has(result.ref)) continue
    seenKeys.add(result.ref)
    if (result.models !== undefined) {
      answered.push(result.ref)
      add(result.ref, idsOf(result.models))
      continue
    }
    unreadable.push(result.ref)
    const known = idsOf(lastKnown?.get(result.ref))
    if (known.length === 0) continue
    retained.push(result.ref)
    add(result.ref, known)
  }

  order.sort(MODEL_ORDER.compare)
  const models = order.map(id => ({ id, keys: keysByModel.get(id) ?? [] }))
  return {
    models,
    ids: order,
    answered,
    unreadable,
    retained,
  }
}

export interface CollectKeyListingsOptions<Key> {
  readonly keys: readonly Key[]
  readonly probe: (key: Key) => Promise<KeyProbeResult>
  readonly refOf?: (key: Key) => string
  readonly concurrency?: number
  readonly lastKnown?: ReadonlyMap<string, readonly string[]>
}

/**
 * Probe every key with bounded concurrency, then merge the answers.
 *
 * Kept in key order regardless of which probe finished first: the per-key
 * bookkeeping reads in the keys' preference order, not by network luck. (The
 * catalogue itself reads in id order — see {@link mergeKeyListings}.) A probe
 * that throws contributes nothing for its key (the caller's own probe decides
 * what "no answer" means); the remaining probes still run.
 * @param options - the keys, how to probe one, and the concurrency bound.
 * @returns the results in key order, plus the merged catalogue.
 */
export async function collectKeyListings<Key>(
  options: CollectKeyListingsOptions<Key>,
): Promise<{ results: KeyProbeResult[]; merged: MergedListing }> {
  const total = options.keys.length
  const results: (KeyProbeResult | undefined)[] = new Array<KeyProbeResult | undefined>(total)
  const bound = Math.max(1, Math.min(options.concurrency ?? DEFAULT_PROBE_CONCURRENCY, Math.max(total, 1)))
  let next = 0

  const worker = async (): Promise<void> => {
    for (;;) {
      const index = next
      next += 1
      if (index >= total) return
      const key = options.keys[index] as Key
      try {
        results[index] = await options.probe(key)
      } catch {
        // A probe that cannot even report a failure answers "nothing this time";
        // recording it that way (rather than dropping the key) is what lets the
        // merge keep the models the key was last seen serving.
        const ref = options.refOf?.(key)
        if (ref !== undefined) results[index] = { ref, models: undefined }
      }
    }
  }

  await Promise.all(Array.from({ length: bound }, async () => worker()))
  const settled = results.filter((result): result is KeyProbeResult => result !== undefined)
  return { results: settled, merged: mergeKeyListings(settled, options.lastKnown) }
}
