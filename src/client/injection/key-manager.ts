import { createElement } from 'react'
import type { ReactNode } from 'react'
import { KeyManager } from '../KeyManager.js'
import type { KeyManagerClient } from '../key-manager-client.js'
import { setAttr, setClass } from './dom.js'
import { EffortBoundary, mountReact, unmountReact, type ForeignMount } from './mount.js'

export const KEY_MANAGED_CLASS = 'bre-key-managed'

const KEY_HOST_CLASS = 'bre-keys-host'

const KEY_PROBE_HOST_CLASS = 'bre-keys-probe-host'

const KEY_HOST_ATTR = 'data-bre-key-host'

const KEY_INPUT_ATTR = 'data-bre-key-input'

const KEY_REGION_ATTR = 'data-bre-region'

export type Translator = (key: string, params?: Record<string, string | number>) => string

export interface KeyManagerFieldDeps {
  readonly t: Translator
  readonly route?: string | undefined
  readonly client?: KeyManagerClient | undefined
}

interface FieldState {
  route: string
  readonly host: HTMLElement
  readonly probeHost: HTMLElement
  readonly mount: ForeignMount
  t: Translator
  client?: KeyManagerClient | undefined
}

const FIELDS = new WeakMap<HTMLElement, FieldState>()

function isKeyField(field: HTMLElement): boolean {
  if (field.querySelector(`input[${KEY_INPUT_ATTR}]`) instanceof HTMLInputElement) return true
  if (field.querySelector('input[type="password"]') instanceof HTMLInputElement) return true
  return field.querySelector('[class*="keyDisplay"]') instanceof HTMLElement
}

function hostOf(field: HTMLElement): HTMLElement | undefined {
  const known = FIELDS.get(field)?.host
  if (known !== undefined && known.isConnected) return known
  const next = field.nextElementSibling
  return next instanceof HTMLElement && next.hasAttribute(KEY_HOST_ATTR) ? next : undefined
}

export function enhanceKeyManagerField(field: HTMLElement, deps: KeyManagerFieldDeps): void {
  const route = deps.route
  if (route === undefined || route.length === 0) return
  if (!isKeyField(field)) return
  // A field the page has already dropped cannot take a sibling, and the sweep
  // that removed it has already taken the list down.
  if (field.parentElement === null) return
  setClass(field, KEY_MANAGED_CLASS, true)

  const known = FIELDS.get(field)
  let host = hostOf(field)
  if (host === undefined) {
    // The field has no host: either this is the first pass over it, or the page
    // re-rendered and took the old host with it. Either way the state's own host
    // is gone, so its root is taken down (the element is already detached)
    // before a new host takes its place after the field.
    if (known !== undefined) drop(field, known)
    host = field.ownerDocument.createElement('div')
    host.className = KEY_HOST_CLASS
    field.after(host)
  }
  setAttr(host, KEY_HOST_ATTR, route)
  // The list belongs to the pane the field belongs to and the pane rules key on
  // the region, so the list mirrors the field's own — otherwise it would stay on
  // screen in the Models and Advanced panes, under a field those panes hide.
  const region = field.getAttribute(KEY_REGION_ATTR)
  if (region === null) {
    if (host.hasAttribute(KEY_REGION_ATTR)) host.removeAttribute(KEY_REGION_ATTR)
  } else setAttr(host, KEY_REGION_ATTR, region)

  const state = FIELDS.get(field)
  const probeHost = state?.probeHost ?? field.ownerDocument.createElement('span')
  if (state === undefined) probeHost.className = KEY_PROBE_HOST_CLASS
  // Reattach the SAME leaf if a host render removed it. React still owns its
  // button, so this preserves probe/edit state without moving official DOM.
  if (probeHost.parentElement !== field) field.appendChild(probeHost)

  const subtree = (): ReactNode =>
    createElement(
      EffortBoundary,
      { fallbackText: deps.t('keysPanelFailed') },
      createElement(KeyManager, { route, t: deps.t, client: deps.client, probeHost }),
    )

  if (state !== undefined && state.route === route) {
    // The same list for the same route: nothing the official page did can change
    // what it shows, so only a new language or transport is worth a render — and
    // React writes no DOM for props that did not change.
    if (state.t !== deps.t || state.client !== deps.client) {
      state.t = deps.t
      state.client = deps.client
      state.mount.root.render(subtree())
    }
    return
  }
  if (state !== undefined) {
    // The field outlived its list: the card switched provider, or the page
    // reused the field. The old root goes, the host stays where it is.
    FIELDS.delete(field)
    state.mount.root.unmount()
  }
  FIELDS.set(field, { route, host, probeHost, mount: mountReact(host, subtree(), { sync: true }), t: deps.t, client: deps.client })
}

function drop(field: HTMLElement, state: FieldState): void {
  FIELDS.delete(field)
  unmountReact(state.mount)
  state.probeHost.remove()
}

export function resetKeyManagerField(field: HTMLElement): void {
  setClass(field, KEY_MANAGED_CLASS, false)
  const state = FIELDS.get(field)
  if (state !== undefined) drop(field, state)
  // Whatever the map knew, nothing of this module may stay in the field: both
  // the state's own host and any host the field picked up along the way go.
  hostOf(field)?.remove()
  for (const child of Array.from(field.children)) {
    if (child.classList.contains(KEY_PROBE_HOST_CLASS)) child.remove()
  }
}

export function teardownKeyManager(): void {
  for (const host of Array.from(document.querySelectorAll<HTMLElement>(`[${KEY_HOST_ATTR}]`))) {
    // A host sits directly after the field it was built for, so the field is the
    // host's previous sibling; one whose field is already gone is removed.
    const field = host.previousElementSibling
    if (field instanceof HTMLElement && FIELDS.has(field)) resetKeyManagerField(field)
    else host.remove()
  }
}

export function keyManagerRoute(field: HTMLElement): string | undefined {
  return hostOf(field)?.getAttribute(KEY_HOST_ATTR) ?? undefined
}
