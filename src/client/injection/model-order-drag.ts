/**
 * Older official editors render a provider's models as `div.modelList > div.modelEntry >
 * div.modelRow` (a four-column grid: id, display name, and two icon buttons), straight from
 * `models.map((model, index) => …)`. React owns those children, so — exactly as for the provider
 * rows — a model is moved with a CSS `order`, and the id sequence that results is stored per
 * provider by `../model-order.js`. Editors with a native `modelDragHandle` own both ordering and
 * responsive layout; those lists must not receive another grip or a legacy grid override. Two
 * differences from the provider list, and both are in the adapter: - the row is a grid of INPUTS,
 * so only the grip drags. A drag that began on the row body has to stay a text selection, which is
 * why `seatDrags` is false here and true for a provider header; - the model list lives inside the
 * provider's own `li.rowCard`, so the provider id — and with it which stored sequence to read and
 * to write — is recovered from the enclosing row on every call rather than captured, and a list
 * whose provider cannot be named is left completely alone. A model's id is the value of its own
 * "Model ID" input, not its position: the official `aria-label`s carry `position` (`Model ID 1`),
 * and a reorder that renumbered them would rename every field on the page. A row whose id input is
 * still blank (a model just added, not yet named) gets no grip and is never moved.
 */

import { orderedIds, reconcileRows, rowElements, teardownDrags, createDragState, clearRowOrder } from './row-drag.js'
import type { DragAdapter, DragState } from './row-drag.js'
import { setModelOrder, resolveModelOrder } from '../model-order.js'
import { rowModelIdOf, rowModelNameOf, type HostLabels } from './models-page-editor.js'
import { providerIdOfRow } from './provider-order-drag.js'

const ROW_ID_ATTR = 'data-bre-row-model'
const MODEL_ROW_CLASS = 'bre-model-grid'

export type ModelOrderState = DragState

export interface ModelOrderDeps {
  t: (key: string, params?: Record<string, string | number>) => string
  labels: () => HostLabels
}

export function createModelOrderState(): ModelOrderState {
  return createDragState()
}

export function modelListsOf(root: HTMLElement): HTMLElement[] {
  const lists: HTMLElement[] = []
  for (const hit of Array.from(root.querySelectorAll<HTMLElement>('[class*="modelList"]'))) {
    const entries = rowElements(hit).filter(child => child.matches('[class*="modelEntry"]'))
    if (entries.length === 0) continue
    lists.push(hit)
  }
  return lists
}

export function modelListMutation(records: readonly MutationRecord[]): boolean {
  for (const record of records) {
    if (record.type !== 'childList') continue
    // The list itself gaining or losing a row — the host's own add/remove.
    // (`modelListsOf`'s direct-children check also excludes the head, whose
    // class shares the `modelList` fragment.)
    const target = record.target
    if (target instanceof HTMLElement
      && target.matches('[class*="modelList"]')
      && rowElements(target).some(child => child.matches('[class*="modelEntry"]'))) return true
    // Or one of the changed nodes being a row: the list check misses the
    // removal that empties the list, and the node check reaches an add whose
    // record names the entry directly.
    for (const nodes of [record.addedNodes, record.removedNodes]) {
      for (const node of Array.from(nodes)) {
        if (node instanceof HTMLElement && node.matches('[class*="modelEntry"]')) return true
      }
    }
  }
  return false
}

function modelIdOf(entry: HTMLElement): string | undefined {
  const value = entry.getAttribute(ROW_ID_ATTR)
  return value === null || value.length === 0 ? undefined : value
}

function providerOfList(list: HTMLElement, deps: ModelOrderDeps): string | undefined {
  const row = list.closest('li')
  if (row === null) return undefined
  return providerIdOfRow(row, deps.labels())
}

function modelLabelOf(entry: HTMLElement, deps: ModelOrderDeps): string | undefined {
  const name = rowModelNameOf(entry, deps.labels().modelName)
  if (name.length > 0) return name
  return modelIdOf(entry)
}

function modelAdapter(list: HTMLElement, deps: ModelOrderDeps): DragAdapter {
  return {
    // A model row is the `modelEntry` a descendant belongs to; the engine checks
    // that it really is one of this list's own rows.
    rowOf: (node) => {
      const entry = node.closest('[class*="modelEntry"]')
      return entry instanceof HTMLElement ? entry : undefined
    },
    idOf: modelIdOf,
    labelOf: (entry) => modelLabelOf(entry, deps),
    // Read and write the provider at CALL time: the row this list sits in is the
    // only authority on which sequence applies, and a rescan can move the list
    // to another provider's card.
    order: (ids) => {
      const provider = providerOfList(list, deps)
      return provider === undefined ? ids : resolveModelOrder(provider, ids)
    },
    commit: (target) => {
      const provider = providerOfList(target, deps)
      if (provider === undefined) return
      setModelOrder(provider, orderedIds(target, modelIdOf))
    },
    seatOf: (entry) => entry.querySelector<HTMLElement>('[class*="modelRow"]') ?? undefined,
    // Only the grip drags: the row is a grid of inputs.
    seatDrags: false,
    gripLabel: (entry, id) => deps.t('modelReorderAria', { model: modelLabelOf(entry, deps) ?? id }),
    gripHint: () => deps.t('modelReorderHint'),
    // The official grid is `minmax(0,1.4fr) minmax(0,1fr) auto auto`. The grip
    // becomes a fifth child, so the grid needs a leading track to hold it —
    // added by our own class, because the official rule is a single class
    // selector and ours has to win on specificity, not on load order.
    decorate: (_entry, seat) => { seat.classList.add(MODEL_ROW_CLASS) },
  }
}

/**
 * A provider whose id cannot be recovered is skipped whole — reading a sequence that might belong
 * to another provider, or writing one there, is worse than leaving that editor without grips for a
 * scan.
 */
export function reconcileModelOrder(
  root: HTMLElement,
  deps: ModelOrderDeps,
  state: ModelOrderState,
  lists: readonly HTMLElement[] = modelListsOf(root),
): void {
  if (!root.isConnected) return
  const labels = deps.labels()
  for (const list of lists) {
    if (list.querySelector('[class*="modelDragHandle"], [class*="modelGrip"]') !== null) {
      // Native rows have their own grid positions, narrow layout and draft
      // ordering. Even a stored legacy order would fight their drag handlers.
      // Release old injections too, in case this list was upgraded in place.
      for (const seat of Array.from(list.querySelectorAll<HTMLElement>(`.${MODEL_ROW_CLASS}`))) {
        for (const grip of Array.from(seat.querySelectorAll('[data-bre-drag-handle]'))) grip.remove()
        seat.classList.remove(MODEL_ROW_CLASS)
      }
      const stamped = Array.from(list.querySelectorAll<HTMLElement>(`[${ROW_ID_ATTR}]`))
      clearRowOrder(stamped)
      for (const entry of stamped) entry.removeAttribute(ROW_ID_ATTR)
      continue
    }
    if (providerOfList(list, deps) === undefined) continue
    // Name the rows before the engine looks at them: a row with a blank id input
    // has no name, gets no grip, and is never moved.
    for (const entry of rowElements(list)) {
      const id = rowModelIdOf(entry, labels.modelId)
      if (id.length === 0) {
        entry.removeAttribute(ROW_ID_ATTR)
        continue
      }
      if (modelIdOf(entry) !== id) entry.setAttribute(ROW_ID_ATTR, id)
    }
    reconcileRows(root, list, modelAdapter(list, deps), state)
  }
}

export function teardownModelOrder(state: ModelOrderState): void {
  teardownDrags(state)
  for (const seat of Array.from(document.querySelectorAll<HTMLElement>(`.${MODEL_ROW_CLASS}`))) {
    seat.classList.remove(MODEL_ROW_CLASS)
  }
  const stamped = Array.from(document.querySelectorAll<HTMLElement>(`[${ROW_ID_ATTR}]`))
  clearRowOrder(stamped)
  for (const entry of stamped) entry.removeAttribute(ROW_ID_ATTR)
}
