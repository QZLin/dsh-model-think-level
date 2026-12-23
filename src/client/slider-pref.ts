export const SLIDER_PREF_KEY = 'dsh-model-think-level.slider.enabled'

const UPSTREAM_KEYS = ['dsh-reasoning-effort.enabled', '@dsh-external/dsh-reasoning-effort.enabled']

let enabled = read()

function read(): boolean {
  try {
    const own = window.localStorage.getItem(SLIDER_PREF_KEY)
    const migrated = own === null
      ? UPSTREAM_KEYS.map(key => window.localStorage.getItem(key)).find(value => value !== null)
      : null
    return (own ?? migrated ?? null) !== 'false'
  } catch {
    return true
  }
}

const listeners = new Set<() => void>()

function notify(): void {
  for (const listener of [...listeners]) listener()
}

export function sliderEnabled(): boolean {
  return enabled
}

/** Save the preference (persisted immediately; a failed write keeps the session value). */
export function setSliderEnabled(next: boolean): void {
  if (enabled === next) return
  enabled = next
  try {
    window.localStorage.setItem(SLIDER_PREF_KEY, String(next))
  } catch {
    // The current page still follows the choice when storage is unavailable.
  }
  notify()
}

export function syncSliderEnabled(next: boolean): void {
  if (enabled === next) return
  enabled = next
  notify()
}

/** Subscribe to preference changes; returns the disposer. */
export function subscribeSliderEnabled(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
