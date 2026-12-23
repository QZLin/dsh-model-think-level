/**
 * What the pointer sees while dragging: - a chip carrying the row's name, instead of the browser's
 * screenshot of whatever element was grabbed; - an insertion line between two rows — drawn as a
 * fixed overlay on the body, never as a child of the list React owns; - rows that slide (a FLIP
 * pass) instead of jumping; - the list scrolling on its own while the pointer rests near an edge.
 * The two lists differ in exactly three ways, and all three live in the adapter: where a row's
 * grip is mounted, whether the whole seat drags or only the grip (a model row is a grid of inputs
 * — grabbing it must stay a text selection), and how a row is named and the order stored.
 */

import { moveToIndex } from '../provider-order.js'

export interface DragAdapter {
  rowOf: (node: Element, list: HTMLElement) => HTMLElement | undefined
  /** The row's stable id. A row that cannot be named is never moved or grabbed. */
  idOf: (row: HTMLElement) => string | undefined
  labelOf: (row: HTMLElement) => string | undefined
  order: (ids: readonly string[]) => readonly string[]
  commit: (list: HTMLElement) => void
  seatOf: (row: HTMLElement) => HTMLElement | undefined
  readonly seatDrags: boolean
  gripLabel: (row: HTMLElement, id: string) => string
  gripHint: () => string
  decorate?: (row: HTMLElement, seat: HTMLElement) => void
}

export interface DragSession {
  readonly row: HTMLElement
  readonly list: HTMLElement
  readonly before: HTMLElement[]
  readonly scroller: HTMLElement | undefined
  readonly adapter: DragAdapter
  scrollStep: number
  frame: number | undefined
  dropped: boolean
}

export interface ListSighting {
  readonly ids: readonly string[]
  readonly rows: readonly Element[]
}

export interface DragState {
  readonly sources: WeakSet<Element>
  readonly lists: WeakSet<Element>
  line: HTMLElement | undefined
  /**
   * Needed because a removal cannot be told from a rename or an addition by looking at the current
   * DOM: when the host keys its rows by index, deleting a model leaves every row below it drawn
   * with the next model, so the rows on screen are the same elements holding the same `order`s
   * they always had. See {@link arrangement} for what that does to the screen order.
   */
  readonly sighted: WeakMap<Element, ListSighting>
  drag: DragSession | undefined
}

const HANDLE_ATTR = 'data-bre-drag-handle'
const HEAD_ATTR = 'data-bre-row-head'
const DROP_SIDE_ATTR = 'data-bre-drop-side'
const DRAGGING_CLASS = 'bre-row-dragging'
const DROP_CLASS = 'bre-row-drop-target'
const GHOST_CLASS = 'bre-drag-ghost'
const LINE_CLASS = 'bre-drop-line'
const SVG_NS = 'http://www.w3.org/2000/svg'
const ROW_GAP = 8
const EDGE_PX = 28
const SCROLL_STEP = 12
const MOVE_TRANSITION = 'transform 180ms cubic-bezier(0.2, 0.7, 0.3, 1)'
const INTERACTIVE =
  'button, a, input, textarea, select, [contenteditable], [role="button"], ' +
  '[role="switch"], [role="checkbox"], [role="textbox"], [role="combobox"]'

export function createDragState(): DragState {
  return { sources: new WeakSet(), lists: new WeakSet(), line: undefined, sighted: new WeakMap(), drag: undefined }
}

export function rowElements(parent: HTMLElement): HTMLElement[] {
  return Array.from(parent.children).filter((child): child is HTMLElement => child instanceof HTMLElement)
}

function orderOf(row: HTMLElement, index: number): number {
  const raw = row.style.order
  if (raw === '') return index
  const parsed = Number.parseInt(raw, 10)
  return Number.isNaN(parsed) ? index : parsed
}

export function visualRows(list: HTMLElement): HTMLElement[] {
  return rowElements(list)
    .map((row, index) => ({ row, key: orderOf(row, index), index }))
    .sort((left, right) => left.key - right.key || left.index - right.index)
    .map(entry => entry.row)
}

function placeRowsFrom(current: readonly HTMLElement[], sequence: readonly HTMLElement[]): void {
  const named = current.filter(row => sequence.includes(row))
  const slots = named.map(row => current.indexOf(row))
  const ordered = sequence.filter(row => named.includes(row))
  const target = new Map<HTMLElement, number>()
  current.forEach((row, index) => target.set(row, index))
  slots.forEach((slot, position) => {
    const row = ordered[position]
    if (row !== undefined) target.set(row, slot)
  })
  for (const [row, slot] of target) {
    const value = String(slot)
    if (row.style.order !== value) row.style.order = value
  }
}

export function placeRows(list: HTMLElement, sequence: readonly HTMLElement[]): void {
  placeRowsFrom(visualRows(list), sequence)
}

/**
 * Run `mutate`, then let every row that the mutation moved slide to where it went. A row is pinned
 * to its old offset with a transform, that position is laid out (or the browser animates nothing),
 * and the transform is released under a transition — the standard FLIP pass, measured in layout
 * pixels so a container that cannot be measured (a hidden page) simply does not animate.
 */
export function slideIntoPlace(list: HTMLElement, mutate: () => void): void {
  const rows = rowElements(list)
  const before = rows.map(row => row.offsetTop)
  mutate()
  rows.forEach((row, index) => {
    const delta = (before[index] as number) - row.offsetTop
    if (delta === 0) return
    row.style.transition = 'none'
    row.style.transform = `translateY(${delta}px)`
    void row.offsetHeight
    row.style.transition = MOVE_TRANSITION
    row.style.transform = ''
  })
}

export function orderedIds(
  list: HTMLElement,
  idOf: (row: HTMLElement) => string | undefined,
): string[] {
  return visualRows(list)
    .map(row => idOf(row))
    .filter((id): id is string => id !== undefined)
}

/**
 * A removal is told apart from the edits that read the same in the current DOM by which row
 * elements survived. A model the user renamed keeps its element, and one they added arrives in a
 * new element, so neither costs an element; a model they deleted destroys one, and because the
 * keys are indexes it destroys the tail. So any row that was on screen last pass and is gone now
 * means a model left — and the arrangement to restore is the last one with the departed ids
 * dropped, which leaves the rows above the deletion in their slots and shifts the rows below up by
 * exactly the count that left. Anything else — a rename, an addition, rows this plugin cannot
 * name, a drag in flight — leaves the screen order standing, because then it does describe the
 * arrangement.
 */
function arrangement(
  list: HTMLElement,
  idOf: (row: HTMLElement) => string | undefined,
  sighting: ListSighting | undefined,
): string[] {
  const current = orderedIds(list, idOf)
  if (sighting === undefined || !rowsWereRemoved(list, sighting)) return current
  const rank = new Map<string, number>()
  sighting.ids.forEach((id, index) => { if (!rank.has(id)) rank.set(id, index) })
  // Rank every id the sighting knew; anything that arrived since keeps the place
  // it holds now, which for a model just added is the end of the list.
  return current
    .map((id, index) => ({ id, key: rank.get(id) ?? sighting.ids.length + index }))
    .sort((left, right) => left.key - right.key)
    .map(entry => entry.id)
}

function rowsWereRemoved(list: HTMLElement, sighting: ListSighting): boolean {
  return sighting.rows.some(row => !list.contains(row))
}

function sight(list: HTMLElement, idOf: (row: HTMLElement) => string | undefined): ListSighting {
  const ids: string[] = []
  for (const row of visualRows(list)) {
    const id = idOf(row)
    if (id !== undefined) ids.push(id)
  }
  const rows: Element[] = []
  for (const row of rowElements(list)) if (idOf(row) !== undefined) rows.push(row)
  return { ids, rows }
}

/**
 * Place the rows in `ids` order. Rows without a known id are left exactly where they are: a row we
 * cannot name is a row we must not move. The slots come from the DOM order. React owns the child
 * list and keeps it compacted and truthful across a removal, while the inline `order`s still on
 * the survivors describe where those models were before it. Taking the slots from the DOM and the
 * sequence from {@link arrangement} is what lets the two meet: the rows land in the order the user
 * had, in the slots the host now genuinely has, so the gap a deletion left closes instead of
 * leaving a row behind the end of the list.
 */
export function applyIdOrder(
  list: HTMLElement,
  ids: readonly string[],
  idOf: (row: HTMLElement) => string | undefined,
): void {
  const rank = new Map<string, number>()
  for (const [index, id] of ids.entries()) if (!rank.has(id)) rank.set(id, index)
  const current = rowElements(list)
  const named = current.filter(row => idOf(row) !== undefined)
  const ordered = [...named].sort((left, right) => {
    const leftRank = rank.get(idOf(left) as string) ?? Number.MAX_SAFE_INTEGER
    const rightRank = rank.get(idOf(right) as string) ?? Number.MAX_SAFE_INTEGER
    return leftRank - rightRank
  })
  placeRowsFrom(current, ordered)
}

export function clearRowOrder(rows: Iterable<HTMLElement>): void {
  for (const row of rows) {
    row.style.order = ''
    row.style.transition = ''
    row.style.transform = ''
  }
}

export function dropIndex(
  rows: readonly HTMLElement[],
  carried: HTMLElement,
  hovered: HTMLElement,
  after: boolean,
): number {
  const rest = rows.filter(row => row !== carried)
  const at = rest.indexOf(hovered)
  if (at < 0) return Math.max(0, rows.indexOf(carried))
  return after ? at + 1 : at
}

export function nearestRow(rows: readonly HTMLElement[], clientY: number): HTMLElement | undefined {
  let best: HTMLElement | undefined
  let bestDistance = Number.POSITIVE_INFINITY
  for (const row of rows) {
    const rect = row.getBoundingClientRect()
    const distance = clientY < rect.top ? rect.top - clientY : clientY > rect.bottom ? clientY - rect.bottom : 0
    if (distance < bestDistance) {
      bestDistance = distance
      best = row
    }
  }
  return best
}

function isAfter(row: HTMLElement, clientY: number): boolean {
  const rect = row.getBoundingClientRect()
  if (rect.height <= 0) return true
  return clientY > rect.top + rect.height / 2
}

export function dropLineTop(row: HTMLElement, after: boolean): number {
  const rect = row.getBoundingClientRect()
  return after ? rect.bottom + ROW_GAP / 2 - 1 : rect.top - ROW_GAP / 2 - 1
}

function gripIcon(): SVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('width', '14')
  svg.setAttribute('height', '10')
  svg.setAttribute('viewBox', '0 0 14 10')
  svg.setAttribute('fill', 'none')
  svg.setAttribute('aria-hidden', 'true')
  for (const y of [2, 5, 8]) {
    const line = document.createElementNS(SVG_NS, 'line')
    line.setAttribute('x1', '1.5')
    line.setAttribute('x2', '12.5')
    line.setAttribute('y1', String(y))
    line.setAttribute('y2', String(y))
    line.setAttribute('stroke', 'currentColor')
    line.setAttribute('stroke-width', '1.4')
    line.setAttribute('stroke-linecap', 'round')
    svg.appendChild(line)
  }
  return svg
}

export function makeGhost(row: HTMLElement, label?: string): HTMLElement {
  const ghost = document.createElement('div')
  ghost.className = GHOST_CLASS
  ghost.setAttribute('aria-hidden', 'true')
  ghost.appendChild(gripIcon())
  const name = document.createElement('span')
  name.className = 'bre-drag-ghost-name'
  const printed = label ?? row.querySelector<HTMLElement>('[class*="rowName"]')?.textContent?.trim()
  name.textContent = printed === undefined ? '' : printed
  ghost.appendChild(name)
  return ghost
}

function interactiveTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  if (target.closest(`[${HANDLE_ATTR}]`) !== null) return false
  return target.closest(INTERACTIVE) !== null
}

function listOf(row: HTMLElement): HTMLElement | undefined {
  return row.parentElement ?? undefined
}

function clearDropMarks(list: HTMLElement): void {
  for (const child of rowElements(list)) {
    child.classList.remove(DROP_CLASS)
    child.removeAttribute(DROP_SIDE_ATTR)
  }
}

export function scrollHostOf(node: HTMLElement): HTMLElement | undefined {
  let current: HTMLElement | null = node.parentElement
  while (current !== null) {
    if (scrolls(current)) return current
    current = current.parentElement
  }
  const root = document.scrollingElement
  return root instanceof HTMLElement && root.scrollHeight > root.clientHeight ? root : undefined
}

/**
 * The page's own scroller is the last candidate even though it never declares an overflow of its
 * own: a long settings page scrolls there when nothing inside it does, and a row deletion near the
 * bottom of that page takes its range away exactly like a deletion inside a small panel would.
 */
export function scrollChainOf(node: HTMLElement): HTMLElement[] {
  const chain: HTMLElement[] = []
  let current: HTMLElement | null = node.parentElement
  while (current !== null) {
    if (scrolls(current)) chain.push(current)
    current = current.parentElement
  }
  const root = document.scrollingElement
  if (root instanceof HTMLElement && root.scrollHeight > root.clientHeight && !chain.includes(root)) chain.push(root)
  return chain
}

export function scrollContainerCandidatesOf(node: HTMLElement): HTMLElement[] {
  const chain: HTMLElement[] = []
  let current: HTMLElement | null = node.parentElement
  while (current !== null) {
    if (canScroll(current)) chain.push(current)
    current = current.parentElement
  }
  const root = document.scrollingElement
  if (root instanceof HTMLElement && !chain.includes(root)) chain.push(root)
  return chain
}

function canScroll(node: HTMLElement): boolean {
  const declared = node.style.overflowY
  const overflow = declared.length > 0 ? declared : window.getComputedStyle(node).overflowY
  return overflow === 'auto' || overflow === 'scroll' || overflow === 'overlay'
}

function scrolls(node: HTMLElement): boolean {
  return node.scrollHeight > node.clientHeight && canScroll(node)
}

export function edgeScrollStep(host: HTMLElement, clientY: number): number {
  const rect = host.getBoundingClientRect()
  if (rect.height <= 0) return 0
  if (clientY < rect.top + EDGE_PX) return -SCROLL_STEP
  if (clientY > rect.bottom - EDGE_PX) return SCROLL_STEP
  return 0
}

function setScrollStep(state: DragState, session: DragSession, step: number): void {
  if (session.scrollStep === step) return
  session.scrollStep = step
  if (step === 0) {
    if (session.frame !== undefined) {
      window.cancelAnimationFrame(session.frame)
      session.frame = undefined
    }
    return
  }
  const host = session.scroller
  if (host === undefined || session.frame !== undefined) return
  const tick = (): void => {
    session.frame = undefined
    if (state.drag !== session || session.scrollStep === 0) return
    host.scrollTop += session.scrollStep
    session.frame = window.requestAnimationFrame(tick)
  }
  session.frame = window.requestAnimationFrame(tick)
}

function dropLine(state: DragState): HTMLElement {
  const existing = state.line
  if (existing !== undefined && existing.isConnected) return existing
  const line = document.createElement('div')
  line.className = LINE_CLASS
  line.setAttribute('aria-hidden', 'true')
  document.body.appendChild(line)
  state.line = line
  return line
}

function showDropLine(state: DragState, row: HTMLElement, after: boolean): void {
  const line = dropLine(state)
  const rect = row.getBoundingClientRect()
  line.style.top = `${dropLineTop(row, after)}px`
  line.style.left = `${rect.left}px`
  line.style.width = `${rect.width}px`
  line.style.display = 'block'
  line.setAttribute(DROP_SIDE_ATTR, after ? 'after' : 'before')
}

function hideDropLine(state: DragState): void {
  if (state.line === undefined) return
  state.line.style.display = 'none'
}

function finishDrag(state: DragState): void {
  const session = state.drag
  state.drag = undefined
  if (session === undefined) return
  setScrollStep(state, session, 0)
  hideDropLine(state)
  session.row.classList.remove(DRAGGING_CLASS)
  clearDropMarks(session.list)
  // A drag that never landed (Esc, or a drop outside the list) is abandoned:
  // the rows slide back, and nothing is stored.
  if (!session.dropped) slideIntoPlace(session.list, () => { placeRows(session.list, session.before) })
}

function startDrag(row: HTMLElement, event: DragEvent, adapter: DragAdapter, state: DragState): void {
  // A drag that began on a row's own controls is not a reorder: cancel ours and
  // leave the control to the browser.
  if (interactiveTarget(event.target)) {
    event.preventDefault()
    return
  }
  const list = listOf(row)
  const id = adapter.idOf(row)
  if (list === undefined || id === undefined) {
    event.preventDefault()
    return
  }
  const session: DragSession = {
    row,
    list,
    before: visualRows(list),
    scroller: scrollHostOf(list),
    adapter,
    scrollStep: 0,
    frame: undefined,
    dropped: false,
  }
  state.drag = session
  row.classList.add(DRAGGING_CLASS)
  const ghost = makeGhost(row, adapter.labelOf(row))
  if (Number.isFinite(event.clientX) && Number.isFinite(event.clientY)) {
    ghost.style.left = `${event.clientX}px`
    ghost.style.top = `${event.clientY}px`
  }
  document.body.appendChild(ghost)
  // A synthesized drag (a test, or a script) may carry no transfer at all;
  // there is then nothing to hand the chip to, but the session — the part that
  // actually moves rows — is already in place.
  const dataTransfer: DataTransfer | null | undefined = event.dataTransfer
  if (dataTransfer != null) {
    try {
      dataTransfer.effectAllowed = 'move'
      dataTransfer.setData('text/plain', id)
      dataTransfer.setDragImage(ghost, Math.round(ghost.offsetWidth / 2), Math.round(ghost.offsetHeight / 2))
    } catch {
      // Not every engine lets a synthesized drag choose its own image.
    }
  }
  // The snapshot is taken while the drag starts, so the chip only has to exist
  // for this task — leaving it in the DOM would outlive its usefulness.
  window.setTimeout(() => { ghost.remove() }, 0)
}

function dragOver(list: HTMLElement, event: DragEvent, state: DragState): void {
  const session = state.drag
  if (session === undefined || session.list !== list) return
  const target = event.target
  const over = target instanceof Element ? session.adapter.rowOf(target, list) : undefined
  const rows = visualRows(list)
  const hovered = over !== undefined && rows.includes(over)
    ? over
    : nearestRow(rows, event.clientY)
  if (hovered === undefined) return
  event.preventDefault()
  const dataTransfer: DataTransfer | null | undefined = event.dataTransfer
  if (dataTransfer != null) dataTransfer.dropEffect = 'move'
  const after = isAfter(hovered, event.clientY)
  const slot = dropIndex(rows, session.row, hovered, after)
  // A dragover repeats for as long as the pointer rests, and re-placing a row
  // that would not move is what makes the list flicker under the cursor.
  if (slot !== rows.indexOf(session.row)) {
    slideIntoPlace(list, () => { placeRows(list, moveToIndex(rows, session.row, slot)) })
  }
  clearDropMarks(list)
  hovered.classList.add(DROP_CLASS)
  hovered.setAttribute(DROP_SIDE_ATTR, after ? 'after' : 'before')
  showDropLine(state, hovered, after)
  setScrollStep(state, session, session.scroller === undefined ? 0 : edgeScrollStep(session.scroller, event.clientY))
}

function wireList(list: HTMLElement, state: DragState): void {
  if (state.lists.has(list)) return
  state.lists.add(list)
  list.addEventListener('dragover', (event: DragEvent) => { dragOver(list, event, state) })
  list.addEventListener('drop', (event: DragEvent) => {
    const session = state.drag
    if (session === undefined || session.list !== list) return
    event.preventDefault()
    session.dropped = true
    // Land the order on the ids the rows actually carry: a row with no id has
    // no name to store, and is left out of the stored sequence.
    session.adapter.commit(list)
  })
}

function wireSource(source: HTMLElement, row: HTMLElement, adapter: DragAdapter, state: DragState): void {
  if (state.sources.has(source)) return
  state.sources.add(source)
  if (adapter.seatDrags) {
    source.setAttribute(HEAD_ATTR, '1')
    source.setAttribute('draggable', 'true')
  }
  source.addEventListener('dragstart', (event: DragEvent) => { startDrag(row, event, adapter, state) })
  source.addEventListener('dragend', () => { finishDrag(state) })
}

function wireGrip(grip: HTMLElement, row: HTMLElement, adapter: DragAdapter, state: DragState): void {
  grip.addEventListener('click', (event: MouseEvent) => {
    event.preventDefault()
    event.stopPropagation()
  })
  grip.addEventListener('keydown', (event: KeyboardEvent) => {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
    const list = listOf(row)
    if (list === undefined) return
    const current = visualRows(list)
    const index = current.indexOf(row)
    if (index < 0) return
    const target = index + (event.key === 'ArrowUp' ? -1 : 1)
    if (target < 0 || target >= current.length) return
    event.preventDefault()
    slideIntoPlace(list, () => { placeRows(list, moveToIndex(current, row, target)) })
    adapter.commit(list)
    // A keyboard move that lost focus would make the next press a no-op the
    // user cannot explain.
    grip.focus()
  })
  void state
}

function syncGrip(grip: HTMLElement, row: HTMLElement, id: string, adapter: DragAdapter): void {
  const label = adapter.gripLabel(row, id)
  const hint = adapter.gripHint()
  if (grip.getAttribute(HANDLE_ATTR) !== id) grip.setAttribute(HANDLE_ATTR, id)
  if (grip.getAttribute('aria-label') !== label) grip.setAttribute('aria-label', label)
  if (grip.getAttribute('title') !== hint) grip.setAttribute('title', hint)
}

function ensureGrip(
  row: HTMLElement,
  seat: HTMLElement,
  id: string,
  adapter: DragAdapter,
  state: DragState,
): void {
  const existing = seat.querySelector<HTMLElement>(`[${HANDLE_ATTR}]`)
  if (existing !== null) {
    // Already mounted (a rescan, or a language switch): refresh the copy.
    syncGrip(existing, row, id, adapter)
    return
  }
  adapter.decorate?.(row, seat)
  const grip = document.createElement('span')
  grip.className = 'bre-drag-grip'
  grip.setAttribute('role', 'button')
  grip.setAttribute('tabindex', '0')
  grip.setAttribute('draggable', 'true')
  grip.appendChild(gripIcon())
  syncGrip(grip, row, id, adapter)
  wireGrip(grip, row, adapter, state)
  wireSource(adapter.seatDrags ? seat : grip, row, adapter, state)
  seat.insertBefore(grip, seat.firstChild)
}

/**
 * One pass over one list: mount a grip in every nameable row, wire the list,
 * and place the rows in the order the adapter's preference asks for.
 *
 * Idempotent by DOM presence — the same guard the editor injector uses, which
 * keeps the insertion from re-triggering the scan that found it.
 */
export function reconcileRows(
  root: HTMLElement,
  list: HTMLElement,
  adapter: DragAdapter,
  state: DragState,
): void {
  if (!root.isConnected) return
  wireList(list, state)
  for (const row of rowElements(list)) {
    const id = adapter.idOf(row)
    if (id === undefined) continue
    const seat = adapter.seatOf(row)
    if (seat === undefined) continue
    ensureGrip(row, seat, id, adapter, state)
  }
  // Mid-drag the screen order is the user's, not the preference's: writing it
  // now would snap the row back under the pointer.
  if (state.drag !== undefined) return
  // The arrangement to hold is the user's own — see `arrangement` for the one
  // case where the screen order cannot be read as it. The slots come from the
  // DOM inside `applyIdOrder`, so a removal closes its gap on the same pass that
  // notices it.
  const base = arrangement(list, adapter.idOf, state.sighted.get(list))
  applyIdOrder(list, adapter.order(base), adapter.idOf)
  state.sighted.set(list, sight(list, adapter.idOf))
}

/**
 * Undo everything the engine put on the page: the grips, the draggable seats, the insertion line,
 * the chip, and the classes a drag left behind. The inline `order` of a row is the list owner's to
 * clear (it knows which rows are its own), because the engine's grip removal is global by
 * attribute.
 */
export function teardownDrags(state: DragState): void {
  state.drag = undefined
  for (const grip of Array.from(document.querySelectorAll<HTMLElement>(`[${HANDLE_ATTR}]`))) grip.remove()
  for (const head of Array.from(document.querySelectorAll<HTMLElement>(`[${HEAD_ATTR}]`))) {
    head.removeAttribute(HEAD_ATTR)
    head.removeAttribute('draggable')
  }
  for (const row of Array.from(document.querySelectorAll<HTMLElement>(`.${DRAGGING_CLASS}, .${DROP_CLASS}`))) {
    row.classList.remove(DRAGGING_CLASS, DROP_CLASS)
  }
  for (const line of Array.from(document.querySelectorAll<HTMLElement>(`.${LINE_CLASS}`))) line.remove()
  for (const ghost of Array.from(document.querySelectorAll<HTMLElement>(`.${GHOST_CLASS}`))) ghost.remove()
  state.line = undefined
}
