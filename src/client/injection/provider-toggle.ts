import { isProviderEnabled, setProviderEnabled } from '../provider-enabled.js'
import type { HostLabels } from './models-page-editor.js'
import { providerIdOfRow, rowHeadOf, rowNameOf, rowsListOf } from './provider-order-drag.js'

const SWITCH_ATTR = 'data-bre-provider-switch'

const OFF_CLASS = 'bre-row-disabled'

export interface ProviderToggleState {
  readonly switches: WeakSet<Element>
}

export interface ProviderToggleDeps {
  t: (key: string, params?: Record<string, string | number>) => string
  labels: () => HostLabels
}

export function createProviderToggleState(): ProviderToggleState {
  return { switches: new WeakSet() }
}

export function reconcileProviderEnabled(
  root: HTMLElement,
  deps: ProviderToggleDeps,
  state: ProviderToggleState,
  list: HTMLElement | undefined = rowsListOf(root),
): void {
  if (!root.isConnected || list === undefined) return
  const labels = deps.labels()
  for (const child of Array.from(list.children)) {
    if (!(child instanceof HTMLElement)) continue
    // A row we cannot name (an unexpected card shape) is left alone: switching
    // off an unknown id would hide a provider the user never chose.
    const id = providerIdOfRow(child, labels)
    if (id === undefined) continue
    const head = rowHeadOf(child)
    if (head === undefined) continue
    ensureSwitch(child, head, id, deps, state)
    child.classList.toggle(OFF_CLASS, !isProviderEnabled(id))
  }
}

export function teardownProviderEnabled(): void {
  for (const switchButton of Array.from(document.querySelectorAll<HTMLElement>(`[${SWITCH_ATTR}]`))) {
    switchButton.remove()
  }
  for (const row of Array.from(document.querySelectorAll<HTMLElement>(`.${OFF_CLASS}`))) {
    row.classList.remove(OFF_CLASS)
  }
}

function ensureSwitch(
  row: HTMLElement,
  head: HTMLElement,
  id: string,
  deps: ProviderToggleDeps,
  state: ProviderToggleState,
): void {
  const existing = head.querySelector<HTMLElement>(`[${SWITCH_ATTR}]`)
  if (existing !== null) {
    syncSwitch(existing, row, id, deps)
    return
  }
  const control = document.createElement('button')
  control.className = 'bre-provider-switch'
  control.setAttribute('type', 'button')
  control.setAttribute('role', 'switch')
  control.setAttribute(SWITCH_ATTR, id)
  syncSwitch(control, row, id, deps)
  wireSwitch(control, row, state)
  const actions = head.querySelector<HTMLElement>('[class*="rowActions"]')
  // The action group is `margin-left: auto` and holds the card's own buttons:
  // the switch goes in FRONT of them, so the destructive control stays last and
  // the header keeps the children it had. Without a group the header itself
  // takes it, which is the same seat the grip uses.
  if (actions === null) head.appendChild(control)
  else actions.insertBefore(control, actions.firstChild)
}

function syncSwitch(
  control: HTMLElement,
  row: HTMLElement,
  id: string,
  deps: ProviderToggleDeps,
): void {
  const label = deps.t('providerToggleAria', { provider: rowNameOf(row) ?? id })
  const hint = deps.t('providerToggleHint')
  const checked = isProviderEnabled(id) ? 'true' : 'false'
  if (control.getAttribute(SWITCH_ATTR) !== id) control.setAttribute(SWITCH_ATTR, id)
  if (control.getAttribute('aria-checked') !== checked) control.setAttribute('aria-checked', checked)
  if (control.getAttribute('aria-label') !== label) control.setAttribute('aria-label', label)
  if (control.getAttribute('title') !== hint) control.setAttribute('title', hint)
}

function wireSwitch(control: HTMLElement, row: HTMLElement, state: ProviderToggleState): void {
  if (state.switches.has(control)) return
  state.switches.add(control)
  control.addEventListener('click', (event: MouseEvent) => {
    // The row is itself a button on the official page (it opens the editor) and
    // the header drags: neither may read this click as its own.
    event.preventDefault()
    event.stopPropagation()
    const id = control.getAttribute(SWITCH_ATTR)
    if (id === null) return
    const next = !isProviderEnabled(id)
    setProviderEnabled(id, next)
    // Paint it now — see the module note: the scan that would have done this is
    // debounced, and the switch must feel like a switch.
    control.setAttribute('aria-checked', next ? 'true' : 'false')
    row.classList.toggle(OFF_CLASS, !next)
  })
}
