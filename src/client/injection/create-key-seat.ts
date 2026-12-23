import { createElement } from 'react'
import type { ReactNode } from 'react'
import type { Translate } from '@deepseek-ai/dsh-client-ui-slots'
import { CreateKeysPane } from './create-keys-pane.js'
import { setAttr, setClass } from './dom.js'
import { KEY_MANAGED_CLASS } from './key-manager.js'
import { writeInputValue } from './key-reveal.js'
import { isLegalKeyValue } from '../../key-refs.js'
import { EffortBoundary, mountReact, unmountReact, type ForeignMount } from './mount.js'
import type { DraftKeyStore, StagedKeysState } from './staged-keys.js'
import type { RemoteApi } from '../types.js'

const CREATE_KEYS_HOST_ATTR = 'data-bre-create-keys'

const KEY_HOST_CLASS = 'bre-keys-host'

const KEY_INPUT_ATTR = 'data-bre-key-input'

const KEY_REGION_ATTR = 'data-bre-region'

export interface CreateKeySeatDeps {
  readonly t: Translate
  readonly api: RemoteApi
  readonly routeIdLabels: () => readonly string[]
  readonly staged: StagedKeysState
  readonly refreshed: (children: () => ReactNode) => ReactNode
}

interface FieldState {
  readonly host: HTMLDivElement
  readonly mount: ForeignMount
}

const FIELDS = new WeakMap<HTMLElement, FieldState>()

function keyInputOf(field: HTMLElement): HTMLInputElement | undefined {
  const marked = field.querySelector(`input[${KEY_INPUT_ATTR}]`)
  if (marked instanceof HTMLInputElement) return marked
  // Before the reveal pass has marked it — or with that pass off — the key input
  // is still the field's only password input.
  const secret = field.querySelector('input[type="password"]')
  return secret instanceof HTMLInputElement ? secret : undefined
}

function hostOf(field: HTMLElement): HTMLDivElement | undefined {
  const known = FIELDS.get(field)?.host
  if (known !== undefined && known.isConnected) return known
  const next = field.nextElementSibling
  return next instanceof HTMLDivElement && next.hasAttribute(CREATE_KEYS_HOST_ATTR) ? next : undefined
}

export function enhanceCreateKeySeat(field: HTMLElement, deps: CreateKeySeatDeps): void {
  // A field that lives inside a list this module mounted is the plugin's own
  // rendering — the draft form's key box — and never the page's to adopt.
  // Seating it would mount a list under that field, whose own form carries
  // another key box, and so on: one nested host per pass until the card is
  // metres tall ("点开新增供应商，出现了无限向下扩展", 2026-10-25). `add-card`
  // filters these out of its field scan as well; this is the seat's own guard,
  // so no future caller can re-open the hole.
  if (field.closest(`[${CREATE_KEYS_HOST_ATTR}]`) !== null) {
    resetCreateKeySeat(field)
    return
  }
  const input = keyInputOf(field)
  if (input === undefined) {
    resetCreateKeySeat(field)
    return
  }
  // A field the page has already dropped cannot take a sibling.
  if (field.parentElement === null) return
  setClass(field, KEY_MANAGED_CLASS, true)

  const known = FIELDS.get(field)
  let host = hostOf(field)
  if (host === undefined) {
    // The field has no host: either this is the first pass over it, or the page
    // re-rendered and took the old host with it. Either way the state's own
    // root is taken down before a new host takes its place after the field.
    if (known !== undefined) drop(field, known)
    host = field.ownerDocument.createElement('div')
    host.className = KEY_HOST_CLASS
    field.after(host)
  }
  setAttr(host, CREATE_KEYS_HOST_ATTR, '')
  // The list belongs to the pane the field belongs to, so it mirrors the
  // field's own region — otherwise it would stay on screen in the Models and
  // Advanced panes, under a field those panes hide.
  const region = field.getAttribute(KEY_REGION_ATTR)
  if (region === null) {
    if (host.hasAttribute(KEY_REGION_ATTR)) host.removeAttribute(KEY_REGION_ATTR)
  } else setAttr(host, KEY_REGION_ATTR, region)

  if (known !== undefined && known.host === host) return
  if (known !== undefined) drop(field, known)
  // The official form uses its own key draft for both Fetch models and Save.
  // Keep it in sync with the first enabled list entry. Seed a pre-filled key so
  // adding another entry cannot silently replace a key hidden by the handover.
  const store: DraftKeyStore = {
    drafts: isLegalKeyValue(input.value)
      ? [{ ref: 'key-1', value: input.value, enabled: true }]
      : [],
  }
  // `sync`: the card's height is what the settings scroller measures, so the
  // list must be in the tree before this microtask ends. The host is bound to a
  // const here: the pane holds it in a ref, and the closure must not see a
  // narrowing it can lose.
  const seatHost: HTMLDivElement = host
  const mount = mountReact(
    host,
    deps.refreshed(() =>
      createElement(
        EffortBoundary,
        { fallbackText: deps.t('keysPanelFailed') },
        createElement(CreateKeysPane, {
          host: { current: seatHost },
          store,
          api: deps.api,
          t: deps.t,
          routeIdLabels: deps.routeIdLabels,
          staged: deps.staged,
          onChange: drafts => {
            const official = keyInputOf(field)
            if (official === undefined || official.disabled) return
            const value = drafts.find(draft => draft.enabled)?.value ?? ''
            if (official.value !== value) writeInputValue(official, value)
          },
        }),
      ),
    ),
    { sync: true },
  )
  FIELDS.set(field, { host, mount })
}

function drop(field: HTMLElement, state: FieldState): void {
  FIELDS.delete(field)
  unmountReact(state.mount)
}

export function resetCreateKeySeat(field: HTMLElement): void {
  setClass(field, KEY_MANAGED_CLASS, false)
  const state = FIELDS.get(field)
  if (state !== undefined) drop(field, state)
  // Whatever the map knew, nothing of this module may stay in the field.
  hostOf(field)?.remove()
}

export function teardownCreateKeySeats(): void {
  for (const host of Array.from(document.querySelectorAll<HTMLElement>(`[${CREATE_KEYS_HOST_ATTR}]`))) {
    // A host sits directly after the field it was built for, so the field is
    // the host's previous sibling; one whose field is already gone is removed.
    const field = host.previousElementSibling
    if (field instanceof HTMLElement && FIELDS.has(field)) resetCreateKeySeat(field)
    else host.remove()
  }
}
