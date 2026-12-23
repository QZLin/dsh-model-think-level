/**
 * The bar is NOT part of that DOM, and this module never inserts it. It is React-rendered by
 * {@link EditorTabBar} inside the plugin's own request-header mount, which the provider-card slot
 * already guarantees is a child of the card; the stylesheet reveals it the moment the card carries
 * the takeover class. An earlier revision inserted the bar straight into the official child list
 * from here, which made it a foreign node in a React-reconciled list: it was at the mercy of the
 * next render, and the insertion itself needed the headers mount to be a DIRECT child of the card
 * — an anchor this module cannot verify and which threw (aborting the whole scan) when it did not
 * hold. Owning the bar inside our own subtree removes both hazards: the pass below only ever
 * writes attributes, and the slot component publishes the card's open state the same way.
 * Everything degrades to the official page: a card whose structure this pass cannot recognise
 * (host redesign, partial render) is left exactly as the official page built it, a card whose
 * takeover throws is rolled back the same way, and every attribute write is compared before it
 * lands so the scan never feeds the MutationObserver its own tail. The same visit also dresses the
 * provider's API-key field with its reveal eye ({@link revealKeyField}) and its key controls
 * ({@link enhanceKeyManagerField}), because that field's shape is decided by exactly the same
 * classification and its affordances have to come and go with the takeover.
 */

import { setAttr, setClass, setHidden, setText } from './dom.js'
import { KEY_MANAGED_CLASS, enhanceKeyManagerField, resetKeyManagerField, teardownKeyManager } from './key-manager.js'
import { KEY_FIELD_CLASS, resetKeyField, revealKeyField } from './key-reveal.js'
import { scrollHostOf } from './row-drag.js'

const TABS_CLASS = 'bre-editor-tabs'

const TAB_BUTTON_CLASS = 'bre-editor-tab'

const TAB_ID_ATTR = 'data-bre-tab-id'

const TABBED_CLASS = 'bre-tabbed'

const TAB_ATTR = 'data-bre-tab'

const PROVIDER_ROUTE_ATTR = 'data-bre-provider'

const REGION_ATTR = 'data-bre-region'

const BODY_ATTR = 'data-bre-editor-body'
const RETRY_HIDDEN_ATTR = 'data-bre-hide-retry'

/**
 * Tags the official commit/cancel row — and the wrappers between it and the body — on a card that
 * must keep that row on EVERY tab. Only the create card gets the mark: there the row's 创建提供商 is
 * the save the 高级配置 pane's draft is written with, while an existing provider's advanced pane
 * carries a save of its own and its footer stays out of the way.
 */
const FOOTER_ATTR = 'data-bre-footer'

const FOOTER_ROW = 'row'

const FOOTER_PATH = 'path'

/**
 * Remembers a `<details>` this pass forced open (the official "Customized" group starts collapsed;
 * with the tab bar in charge it must stay expanded). The value records the state the pass found,
 * so cleanup can restore it.
 */
const DETAILS_MEMO_ATTR = 'data-bre-details'
const FOLD_BODY_MEMO_ATTR = 'data-bre-fold-body'

const HEADERS_HOST_SELECTOR = '.bre-headers-host'

const HEADERS_SECTION_SELECTOR = '.bre-headers'

const TAB_PROVIDER = 'provider'
const TAB_MODELS = 'models'
const TAB_ADVANCED = 'advanced'
const TAB_IDS = [TAB_PROVIDER, TAB_MODELS, TAB_ADVANCED] as const

/**
 * A region id that is NEVER a tab. The pane rules only ever reveal the tab ids above, so a region
 * tagged with this one stays hidden on every tab — which is exactly what a part of the editor that
 * the card already shows elsewhere needs. Today that is the editor's own header (its title repeats
 * the card row's provider name, and its route tag repeats the row's route tag).
 */
const REGION_NONE = 'none'

export type EditorTabId = (typeof TAB_IDS)[number]

export const EDITOR_TAB_IDS: readonly EditorTabId[] = TAB_IDS

export const EDITOR_TABS_CLASS = TABS_CLASS
export const EDITOR_TAB_BUTTON_CLASS = TAB_BUTTON_CLASS
export const EDITOR_TAB_ID_ATTR = TAB_ID_ATTR

const EDITOR_PROBE =
  '[class*="editorActions"], [class*="modelList"], [class*="modelCatalog"], [class*="modelEntry"]'

/**
 * Elements that ARE the model list itself — classified as the models pane on sight. The live
 * editor nests the catalog inside the "Customized" disclosure together with the identity fields;
 * anything up to this boundary is a group to step inside, and the boundary itself is where the
 * sorting stops (model rows carry inputs of their own, which must never sort as provider fields).
 */
const MODELS_TERMINAL =
  '[class*="modelCatalog"], [class*="modelList"], [class*="modelEntry"], section[class*="fold"]:has([class*="modelList"], [class*="modelEntry"], [class*="addModelButton"])'

const CARD_PROBE = '[class*="rowCard"], [class*="addCard"], li'

const ADD_PANEL_SELECTOR = '[class*="addPanel"]'

const CREATE_HOST_SELECTOR = '.bre-create-host'

export interface EditorTabsState {
  /**
   * Cards whose takeover threw and had to be rolled back. A card that cannot be taken over must
   * not repeat its complaint on every scan.
   */
  readonly warned: WeakSet<Element>
}

export interface EditorTabsDeps {
  t: (key: string, params?: Record<string, string | number>) => string
}

export function createEditorTabsState(): EditorTabsState {
  return { warned: new WeakSet() }
}

/**
 * The card a plugin mount sits in. Both the slot component (publishing the card's open state,
 * switching tabs) and this pass resolve the card through this one rule, so a card can never be
 * taken over by one and addressed by the other.
 */
export function editorCardOf(element: Element | null): HTMLElement | null {
  return element === null ? null : element.closest<HTMLElement>(CARD_PROBE)
}

/**
 * A provider ROW has one editor and this returns the card itself. The create-provider card has TWO
 * form halves — the built-in catalogue and the custom API declaration — and the official page
 * mounts each once it is visited and hides the inactive one with `hidden`. Every lookup below is
 * scoped to the visible half, because the hidden one carries a provider-card slot of its own: the
 * plugin's mount inside it publishes a route, a tab bar and a headers section, and reading those
 * would dress the visible form with the hidden form's provider.
 */
export function activeScopeOf(card: HTMLElement): HTMLElement {
  for (const child of Array.from(card.children)) {
    if (child instanceof HTMLElement && child.matches(ADD_PANEL_SELECTOR) && !child.hidden) return child
  }
  return card
}

/**
 * The restore ADDS the delta to the offset, the way {@link pinCardTop} does: a card that has moved
 * down the screen is brought back by scrolling down the document. Subtracting it works only while
 * the delta is 0 — which is the common case here, because the suppression below is what stops the
 * browser from moving the offset in the first place — and drives the card the wrong way on the
 * occasion the swap really did move it.
 */
export function selectEditorTab(card: HTMLElement, id: EditorTabId): void {
  // A repeat click changes no pane. Keep the foreign bar's aria state in step,
  // but do not force pending layout or queue another scroll correction.
  if (card.getAttribute(TAB_ATTR) === id) {
    syncSelected(card)
    return
  }
  const host = scrollHostOf(card)
  // The card's viewport Y before the pane swap — the number the restore below
  // re-earns. The scroll host's offset is captured with it because the swap
  // may reset the host's own scrollTop as its content shrinks and grows.
  const topBefore = card.getBoundingClientRect().top
  const scrollTopBefore = host?.scrollTop ?? 0
  // Suppress the host's scroll anchoring across the swap: anchoring keeps a
  // node near the card's BOTTOM stable, which is exactly the walk-up this
  // restores. With it off, the host's scrollTop stays where it was put.
  if (host !== undefined) host.style.overflowAnchor = 'none'
  setAttr(card, TAB_ATTR, id)
  syncSelected(card)
  if (host === undefined) return
  // The pane swap is pure CSS: the reflow it costs lands in the same frame, so
  // one rAF later the new height is measurable and the top can be re-pinned.
  requestAnimationFrame(() => {
    host.style.overflowAnchor = ''
    // A scroll of our own (or of the user, mid-restore) must not be fought.
    if (host.scrollTop !== scrollTopBefore) return
    const delta = card.getBoundingClientRect().top - topBefore
    if (delta !== 0) host.scrollTop += delta
  })
}

export function reconcileEditorTabs(root: HTMLElement, deps: EditorTabsDeps, state: EditorTabsState): void {
  if (!root.isConnected) return
  const open = new Set<HTMLElement>()
  for (const probe of Array.from(root.querySelectorAll<HTMLElement>(EDITOR_PROBE))) {
    const card = probe.closest<HTMLElement>(CARD_PROBE)
    if (card !== null) open.add(card)
  }
  for (const card of Array.from(root.querySelectorAll<HTMLElement>(`.${TABBED_CLASS}`))) {
    if (!open.has(card)) cleanupCard(card)
  }
  for (const card of open) {
    try {
      applyTabs(card, deps)
    } catch (error) {
      // One unprocessable card must not cost the page its other cards. Roll the
      // takeover back — the official editor then renders exactly as the
      // official page built it — and say so once per card rather than on every
      // scan. `cleanupCard` only removes attributes and classes, so the
      // rollback cannot throw a second time.
      if (!state.warned.has(card)) {
        state.warned.add(card)
        console.warn('[bre] editor tabs: rolled a provider card back to the official layout:', error)
      }
      cleanupCard(card)
    }
  }
}

export function teardownEditorTabs(): void {
  for (const card of Array.from(document.querySelectorAll<HTMLElement>(`.${TABBED_CLASS}`))) {
    card.classList.remove(TABBED_CLASS)
    card.removeAttribute(TAB_ATTR)
    card.removeAttribute(BODY_ATTR)
    for (const el of Array.from(card.querySelectorAll<HTMLElement>(`[${REGION_ATTR}]`))) {
      el.removeAttribute(REGION_ATTR)
    }
  }
  // Stray marks on cards the class already left (mid-cleanup shapes) — cheap
  // to sweep document-wide once, on teardown only.
  for (const el of Array.from(document.querySelectorAll<HTMLElement>(`[${TAB_ATTR}]`))) el.removeAttribute(TAB_ATTR)
  for (const el of Array.from(document.querySelectorAll<HTMLElement>(`[${REGION_ATTR}]`))) {
    el.removeAttribute(REGION_ATTR)
  }
  for (const el of Array.from(document.querySelectorAll<HTMLElement>(`[${BODY_ATTR}]`))) {
    el.removeAttribute(BODY_ATTR)
  }
  for (const el of Array.from(document.querySelectorAll<HTMLElement>(`[${FOOTER_ATTR}]`))) {
    el.removeAttribute(FOOTER_ATTR)
  }
  for (const el of Array.from(document.querySelectorAll<HTMLElement>(`[${RETRY_HIDDEN_ATTR}]`))) {
    el.removeAttribute(RETRY_HIDDEN_ATTR)
  }
  for (const group of Array.from(document.querySelectorAll<HTMLDetailsElement>(`details[${DETAILS_MEMO_ATTR}]`))) {
    group.removeAttribute('open')
    group.removeAttribute(DETAILS_MEMO_ATTR)
  }
  for (const foldBody of Array.from(document.querySelectorAll<HTMLElement>(`[${FOLD_BODY_MEMO_ATTR}]`))) {
    if (foldBody.getAttribute(FOLD_BODY_MEMO_ATTR) === 'hidden') foldBody.hidden = true
    foldBody.removeAttribute(FOLD_BODY_MEMO_ATTR)
  }
  // The reveal eye is the one node this pass inserts into official DOM, so it
  // needs the same stray sweep: whatever card it was left on, it goes — with
  // the mask restored to the input it was unmasking.
  for (const field of Array.from(document.querySelectorAll<HTMLElement>(`.${KEY_FIELD_CLASS}`))) {
    resetKeyField(field)
  }
  // The alias chip and the add button are the other two nodes this pass
  // inserts into official DOM, and the panel they open is a body-level layer:
  // both go the same way, and the layer is closed outright.
  for (const field of Array.from(document.querySelectorAll<HTMLElement>(`.${KEY_MANAGED_CLASS}`))) {
    resetKeyManagerField(field)
  }
  teardownKeyManager()
}

function editorBodyOf(scope: HTMLElement): HTMLElement | undefined {
  for (const child of Array.from(scope.children)) {
    if (!(child instanceof HTMLElement)) continue
    // The card's header and action rows are "editor"-classed too; the body is
    // the remaining editor-classed child that actually holds the form.
    if (child.matches('[class*="editorHeader"], [class*="editorTitle"], [class*="editorActions"], [class*="editorRoute"]')) {
      continue
    }
    if (!child.matches('[class*="editor"]')) continue
    if (child.querySelector(EDITOR_PROBE) !== null || child.querySelector('input, select') !== null) return child
  }
  // Climb from the probes instead: the body is the probe's ancestor hanging
  // directly off the scope.
  let node: HTMLElement | null = scope.querySelector<HTMLElement>(EDITOR_PROBE)
  while (node !== null && node.parentElement !== scope) node = node.parentElement
  return node !== null && node !== scope ? node : undefined
}

interface BodyRegions {
  header?: HTMLElement
  models?: HTMLElement
  actions: HTMLElement
  fields: HTMLElement[]
}

/**
 * Sort the body into panes. Undefined when the shape is not the editor this module knows: the
 * identity fields and the action row must be present, or the card is left alone. The live editor
 * does not keep its panes as flat siblings: identity fields and the model catalog share one
 * `<details>` group ("Customized"), so a child that carries the model probes *and* form controls
 * is treated as a grouping wrapper — its children are sorted instead of the group itself becoming
 * one pane. The sort never steps past `MODELS_TERMINAL`, where the catalog's own model rows
 * (inputs of their own) live.
 */
function classifyBody(body: HTMLElement): BodyRegions | undefined {
  const regions = {
    header: undefined as HTMLElement | undefined,
    models: undefined as HTMLElement | undefined,
    actions: undefined as HTMLElement | undefined,
    fields: [] as HTMLElement[],
  }
  classifyChildren(body, regions, 0)
  const { actions, fields, header, models } = regions
  if (actions === undefined || fields.length === 0) return undefined
  if (!fields.some((field) => field.querySelector('input, select, textarea') !== null)) return undefined
  return { header, models, actions, fields }
}

const CLASSIFY_MAX_DEPTH = 4

type BodyRegionsDraft = {
  header: HTMLElement | undefined
  models: HTMLElement | undefined
  actions: HTMLElement | undefined
  fields: HTMLElement[]
}

function classifyChildren(container: HTMLElement, regions: BodyRegionsDraft, depth: number): void {
  if (depth > CLASSIFY_MAX_DEPTH) return
  for (const child of Array.from(container.children)) {
    if (!(child instanceof HTMLElement)) continue
    // Plugin-authored subtrees are nobody's pane. NOTE: the region tags are
    // NOT ownership — they mark this pass's own classification of official
    // children, and filtering on them would make the next scan un-classify
    // everything it classified the pass before.
    if (child.matches('[class*="bre-"], [data-plugin]')) continue
    if (regions.header === undefined && child.matches('[class*="editorHeader"], [class*="editorTitle"]')) {
      regions.header = child
      continue
    }
    if (child.matches('[class*="editorActions"]')) {
      regions.actions ??= child
      continue
    }
    if (child.matches(MODELS_TERMINAL)) {
      regions.models ??= child
      continue
    }
    if (child.matches('[class*="retry"], [aria-labelledby*="retry" i]')) {
      regions.fields.push(child)
      continue
    }
    if (child.matches('section[class*="fold"]')) {
      // 0.3+ `FoldSection`: without model controls (matched by MODELS_TERMINAL
      // above), this is the "Advanced settings" fold holding `displayName`,
      // `baseURL`, `api`, and `retryPolicy`. Step into its `.foldBody` so each
      // field is tagged individually for the `provider` tab and the `.foldHead`
      // heading can be hidden by CSS.
      const foldBody = child.querySelector<HTMLElement>(':scope > [class*="foldBody"]')
      if (foldBody !== null) {
        classifyChildren(foldBody, regions, depth + 1)
        continue
      }
    }
    if (child.querySelector(EDITOR_PROBE) !== null) {
      // A grouping wrapper — fields and the model list together. Step inside.
      classifyChildren(child, regions, depth + 1)
      continue
    }
    if (child.querySelector('[class*="editorActions"]') !== null) {
      regions.actions ??= child
      continue
    }
    if (child.querySelector('input, select, textarea, [class*="keyDisplay"]') !== null) {
      regions.fields.push(child)
      continue
    }
    // Hint and error paragraphs (the custom-route hint under the id field, its
    // invalid/taken messages) are bare siblings of the identity fields, and a
    // tab pane hides only what is TAGGED: left alone they stayed visible on
    // every tab, which put the id field's hint under the model list. They
    // describe the identity fields, so they belong to that pane; every other
    // leftover (summaries, the action row's wrappers, bare layout nodes) is
    // still nobody's pane and stays on all of them.
    if (child.matches('p, small, em, i') || child.matches('[class*="Hint"], [class*="error"]')) {
      regions.fields.push(child)
    }
  }
}

function markFooterRow(row: HTMLElement, body: HTMLElement): void {
  // A row outside this body is not this body's footer.
  if (!body.contains(row)) return
  setAttr(row, FOOTER_ATTR, FOOTER_ROW)
  let node: HTMLElement | null = row.parentElement
  while (node !== null) {
    setAttr(node, FOOTER_ATTR, FOOTER_PATH)
    if (node === body) break
    node = node.parentElement
  }
}

/**
 * The provider route the form in `scope` edits, when the slot has published one. Scoped, so the
 * hidden half of the create-provider card can never lend its route to the visible one.
 */
function providerRouteOf(scope: HTMLElement): string | undefined {
  const host = scope.querySelector<HTMLElement>(`[${PROVIDER_ROUTE_ATTR}]`)
  const route = host?.getAttribute(PROVIDER_ROUTE_ATTR)
  return route === null || route === undefined || route === '' ? undefined : route
}

function applyTabs(card: HTMLElement, deps: EditorTabsDeps): void {
  // Everything below is read from the half of the card that is actually
  // showing: a two-form card (the create-provider card) keeps its other half
  // mounted and hidden, and that half has a provider, a bar and a headers
  // section of its own.
  const scope = activeScopeOf(card)
  const body = editorBodyOf(scope)
  if (body === undefined) {
    cleanupCard(card)
    return
  }
  const regions = classifyBody(body)
  if (regions === undefined) {
    cleanupCard(card)
    return
  }
  // Every request section under the mount — the header table AND the
  // camouflage identity below it — is the advanced pane, and both wear
  // `.bre-headers` so one selector covers them. The first is the one whose
  // presence makes the tab available at all.
  const advancedSections = Array.from(scope.querySelectorAll<HTMLElement>(HEADERS_SECTION_SELECTOR))
  const headersSection = advancedSections[0] ?? null

  // One route for the whole pane: every field here belongs to the same
  // provider, and the eye and the key panel both use it to name the provider
  // whose keys they act on.
  const route = providerRouteOf(scope)
  for (const field of regions.fields) {
    if (isRetryPolicyField(field)) {
      setAttr(field, REGION_ATTR, REGION_NONE)
      setAttr(field, RETRY_HIDDEN_ATTR, '1')
      continue
    }
    if (field.hasAttribute(RETRY_HIDDEN_ATTR)) field.removeAttribute(RETRY_HIDDEN_ATTR)
    setAttr(field, REGION_ATTR, TAB_PROVIDER)
    // Dresses the API-key field with its reveal eye; a no-op on every other
    // field of the pane.
    revealKeyField(field, { t: deps.t, route })
    // …and with the alias chip and the add button that open the key panel,
    // likewise only on the field that holds the key input.
    enhanceKeyManagerField(field, { t: deps.t, route })
  }
  // The editor's own header repeats the card row's provider name and route tag,
  // and that row sits right above it: rather than give it a pane of its own it
  // is tagged with a region id no tab can select, so it stays hidden. It is
  // tagged rather than removed so cleanup restores the official markup by
  // dropping the one attribute.
  if (regions.header !== undefined) setAttr(regions.header, REGION_ATTR, REGION_NONE)
  if (regions.models !== undefined) setAttr(regions.models, REGION_ATTR, TAB_MODELS)
  setAttr(body, BODY_ATTR, '')
  // The card that CREATES its provider keeps its own commit row on every tab,
  // 高级配置 included: that row is the save the pane's draft is written with,
  // and the advanced tab is exactly where a user who has just typed the headers
  // is standing. An existing provider's card is left as it was — its advanced
  // pane carries a save of its own, and two commits side by side is one too many.
  if (scope.querySelector(CREATE_HOST_SELECTOR) !== null) markFooterRow(regions.actions, body)
  // The MOUNT is not the pane: it carries the bar and stays visible on every
  // tab, so only the section inside it is tagged (and hidden off `advanced`).
  for (const section of advancedSections) setAttr(section, REGION_ATTR, TAB_ADVANCED)
  forceGroupsOpen(body)

  // A tab whose pane is not on this card steps aside: the model list on a
  // provider with no catalogue, the section while the slot has not rendered it
  // (pre-first-render, or the headers feature off). A card sitting on a tab
  // that just became unavailable falls back to the first one.
  const available = new Set<string>([TAB_PROVIDER])
  if (regions.models !== undefined) available.add(TAB_MODELS)
  if (headersSection !== null) available.add(TAB_ADVANCED)
  const active = card.getAttribute(TAB_ATTR) ?? TAB_PROVIDER
  setAttr(card, TAB_ATTR, available.has(active) ? active : TAB_PROVIDER)
  setClass(card, TABBED_CLASS, true)

  syncTabBar(card, scope, deps, available)
}

/**
 * The bar's STRUCTURE belongs to the tab-bar component; this pass owns the copy (a language switch
 * relabels the official page, and the bar must be relabelled with it), the availability of each
 * pane, and the selected state. All three are written only when they differ, so a settled page
 * produces no mutation of its own.
 */
function syncTabBar(card: HTMLElement, scope: HTMLElement, deps: EditorTabsDeps, available: ReadonlySet<string>): void {
  const bar = scope.querySelector<HTMLElement>(`.${TABS_CLASS}`)
  if (bar === null) return
  setAttr(bar, 'aria-label', deps.t('editorTabsLabel'))
  setText(tabOf(bar, TAB_PROVIDER), deps.t('editorTabProvider'))
  setText(tabOf(bar, TAB_MODELS), deps.t('editorTabModels'))
  setText(tabOf(bar, TAB_ADVANCED), deps.t('editorTabAdvanced'))
  setHidden(tabOf(bar, TAB_MODELS), !available.has(TAB_MODELS))
  setHidden(tabOf(bar, TAB_ADVANCED), !available.has(TAB_ADVANCED))
  syncSelected(card, bar)
}

function syncSelected(card: HTMLElement, bar?: HTMLElement): void {
  const target = bar ?? activeScopeOf(card).querySelector<HTMLElement>(`.${TABS_CLASS}`)
  if (target === null) return
  const active = card.getAttribute(TAB_ATTR) ?? TAB_PROVIDER
  for (const tab of Array.from(target.querySelectorAll<HTMLElement>(`[${TAB_ID_ATTR}]`))) {
    setAttr(tab, 'aria-selected', tab.getAttribute(TAB_ID_ATTR) === active ? 'true' : 'false')
  }
}

function tabOf(bar: HTMLElement, id: string): HTMLElement | undefined {
  for (const tab of Array.from(bar.children)) {
    if (tab instanceof HTMLElement && tab.getAttribute(TAB_ID_ATTR) === id) return tab
  }
  return undefined
}

function cleanupCard(card: HTMLElement): void {
  // The bar is NOT removed here: it is the tab-bar component's own DOM, and
  // React unmounts it with the card. Leaving the takeover class off is all it
  // takes to hide it, because the stylesheet reveals it only under that class.
  card.classList.remove(TABBED_CLASS)
  card.removeAttribute(TAB_ATTR)
  card.removeAttribute(BODY_ATTR)
  for (const el of Array.from(card.querySelectorAll<HTMLElement>(`[${REGION_ATTR}]`))) {
    if (el.getAttribute(REGION_ATTR) === TAB_PROVIDER) {
      resetKeyField(el)
      resetKeyManagerField(el)
    }
    el.removeAttribute(REGION_ATTR)
  }
  for (const el of Array.from(card.querySelectorAll<HTMLElement>(`[${FOOTER_ATTR}]`))) {
    el.removeAttribute(FOOTER_ATTR)
  }
  for (const el of Array.from(card.querySelectorAll<HTMLElement>(`[${RETRY_HIDDEN_ATTR}]`))) {
    el.removeAttribute(RETRY_HIDDEN_ATTR)
  }
  restoreGroups(card)
}

function isRetryPolicyField(field: HTMLElement): boolean {
  if (field.matches('[class*="retry"], [aria-labelledby*="retry" i]')) return true
  if (field.querySelector('[class*="retryBody"], [class*="retryFold"], [aria-labelledby*="retry" i]') !== null) return true
  const labelledBy = field.getAttribute('aria-labelledby') ?? ''
  if (/retry/i.test(labelledBy)) return true
  if (field.getAttribute('role') === 'group') {
    const select = field.querySelector('select')
    if (select !== null) {
      const values = Array.from(select.options).map(option => option.value)
      if (values.includes('normal') && values.includes('always')) return true
    }
  }
  return false
}
function forceGroupsOpen(body: HTMLElement): void {
  for (const group of Array.from(body.querySelectorAll('details'))) {
    // 0.3+ `RetryPolicyEditor` renders its backoff parameters inside a nested
    // `<details class="...retryFold">`, which belongs to that field's own
    // disclosure and must keep its user-controlled open/closed state.
    if (group.matches('[class*="retryFold"]')) continue
    if (group.hasAttribute('open')) continue
    setAttr(group, DETAILS_MEMO_ATTR, 'closed')
    setAttr(group, 'open', '')
  }
  // 0.3+ `FoldSection` collapses its `<div class="...foldBody" hidden>` by
  // default (`customizedOpen = false` on `ProviderEditor`). Un-hide it so the
  // identity fields inside it show on the `provider` tab (and a folded model
  // section shows on the `models` tab); remember the prior `hidden` state so
  // `restoreGroups` hands the official fold back intact.
  for (const foldBody of Array.from(body.querySelectorAll<HTMLElement>('section[class*="fold"] > [class*="foldBody"]'))) {
    if (!foldBody.hasAttribute(FOLD_BODY_MEMO_ATTR)) {
      setAttr(foldBody, FOLD_BODY_MEMO_ATTR, foldBody.hidden ? 'hidden' : 'open')
    }
    if (foldBody.hidden) foldBody.hidden = false
  }
}

function restoreGroups(card: HTMLElement): void {
  for (const group of Array.from(card.querySelectorAll(`details[${DETAILS_MEMO_ATTR}]`))) {
    group.removeAttribute('open')
    group.removeAttribute(DETAILS_MEMO_ATTR)
  }
  for (const foldBody of Array.from(card.querySelectorAll<HTMLElement>(`[${FOLD_BODY_MEMO_ATTR}]`))) {
    if (foldBody.getAttribute(FOLD_BODY_MEMO_ATTR) === 'hidden') foldBody.hidden = true
    foldBody.removeAttribute(FOLD_BODY_MEMO_ATTR)
  }
}
