/**
 * The plugin cannot shorten that reload — it is the host's own post-apply pass, and the wait is
 * the describe round trip, not anything this code owns. Nor does it fake the disable away: the
 * attributes stay, so the buttons are inert for exactly as long as the host means them to be, and
 * a reader is told nothing different. What it does is keep the PAINTED opacity of the buttons that
 * were usable when the write was armed, and release them the moment the host re-enables them.
 * Nothing else about the row changes, so the save's own confirmation is what the user sees instead
 * of the whole list blinking.
 */

/**
 * `styles.ts` answers it with `opacity: 1 !important`, which is what a `disabled` button's own
 * rule (`opacity: .4`) cannot outrank.
 */
const GUARD_ATTR = 'data-bre-settle'

const ROW_ACTION_PROBE = '[class*="rowActions"] > button:not(.bre-provider-switch):not(.bre-provider-delete)'

const SETTLE_WINDOW_MS = 8000

const SETTLE_GRACE_MS = 1500

type ActionRole = 'edit' | 'remove'

interface Watch {
  readonly row: Element
  readonly role: ActionRole
}

let watches: Watch[] | null = null

let deadline = 0

let armedAt = 0

let sawDisabled = false

let poll: number | null = null

function roleOf(button: HTMLButtonElement): ActionRole {
  return button.className.includes('dangerButton') ? 'remove' : 'edit'
}

function roleButton(row: Element, role: ActionRole): HTMLButtonElement | null {
  const buttons = Array.from(row.querySelectorAll<HTMLButtonElement>(ROW_ACTION_PROBE))
  return buttons.find(button => roleOf(button) === role) ?? null
}

function scheduleFrame(callback: () => void): number {
  if (typeof requestAnimationFrame === 'function') return requestAnimationFrame(callback)
  return setTimeout(callback, 16) as unknown as number
}

function cancelFrame(handle: number): void {
  if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(handle)
  else clearTimeout(handle)
}

export function armSettleGuard(root: ParentNode = document): void {
  release()
  const taken: Watch[] = []
  for (const button of Array.from(root.querySelectorAll<HTMLButtonElement>(ROW_ACTION_PROBE))) {
    // Only what was usable: a control that was already disabled when the write
    // left is disabled for reasons the write did not cause, and holding it would
    // paint an unusable button as usable for the whole window.
    if (button.disabled) continue
    const row = button.closest('li') ?? button.parentElement
    if (row === null) continue
    const role = roleOf(button)
    if (taken.some(watch => watch.row === row && watch.role === role)) continue
    taken.push({ row, role })
  }
  if (taken.length === 0) return
  watches = taken
  armedAt = Date.now()
  deadline = armedAt + SETTLE_WINDOW_MS
  // Hold them from now on: the mark paints the opacity an enabled button
  // already has, so arming is invisible, and the disable that arrives a frame
  // later finds the answer already in place.
  holdAll()
  schedulePoll()
}

export function reconcileSettleGuard(): void {
  if (watches === null) return
  const now = Date.now()
  if (now > deadline) {
    release()
    return
  }
  let pending = 0
  watches = watches.filter((watch) => {
    if (!watch.row.isConnected) return false
    const button = roleButton(watch.row, watch.role)
    if (button === null) return true
    if (button.disabled) {
      sawDisabled = true
      pending += 1
      if (!button.hasAttribute(GUARD_ATTR)) button.setAttribute(GUARD_ATTR, '')
    } else if (sawDisabled && button.hasAttribute(GUARD_ATTR)) {
      // The host is done with the reload for this control. Once one of them
      // comes back the section is out of its busy state, and every other
      // watched button comes back in the same commit.
      button.removeAttribute(GUARD_ATTR)
    }
    return true
  })
  if (sawDisabled && pending === 0) {
    release()
    return
  }
  // No reload has shown up: a refusal or a write that changed nothing. Stop
  // holding rather than sit on the marks for the rest of the window.
  if (!sawDisabled && now - armedAt > SETTLE_GRACE_MS) {
    release()
    return
  }
  schedulePoll()
}

function schedulePoll(): void {
  if (poll !== null || watches === null) return
  poll = scheduleFrame(() => {
    poll = null
    reconcileSettleGuard()
  })
}

function holdAll(): void {
  if (watches === null) return
  for (const watch of watches) {
    const button = roleButton(watch.row, watch.role)
    if (button !== null && !button.hasAttribute(GUARD_ATTR)) button.setAttribute(GUARD_ATTR, '')
  }
}

export function teardownSettleGuard(): void {
  release()
}

function release(): void {
  if (poll !== null) {
    cancelFrame(poll)
    poll = null
  }
  if (watches !== null) {
    for (const watch of watches) {
      const button = roleButton(watch.row, watch.role)
      if (button !== null) button.removeAttribute(GUARD_ATTR)
    }
  }
  watches = null
  sawDisabled = false
  deadline = 0
  armedAt = 0
}
