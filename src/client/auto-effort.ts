/**
 * That indirection is the point: adapting N models this way is byte-identical to clicking that
 * link N times, so the seat cannot drift from the control the user already trusts — and it still
 * reaches the models whose thinking switch is OFF, which the link itself cannot (with the switch
 * off the whole effort card, link included, is not rendered at all).
 */

export const AUTO_EFFORT_EVENT = 'bre:auto-effort'

export interface AutoEffortDetail {
  readonly route: string
}

/**
 * The seat used to be a fire-and-forget control: the click held writes in a ledger the user never
 * saw, so "did that work?" had no answer on screen. The counts below are the settings-document
 * walk's own report — the arm that can see every model of the route, which is exactly the set the
 * click is about.
 */
export interface AutoAdaptReport {
  readonly held: number
  readonly unsuggested: number
  /**
   * Why the pass could not run at all, when it could not: another pass is in flight, the document
   * is not writable, the route is not saved yet, or the route declares no models. Every one of
   * those is "nothing was held", which must not read as "already configured".
   */
  readonly blocked?: 'busy' | 'unwritable' | 'unknown-route' | 'no-models'
  readonly failed?: string
}

/**
 * The tail of the one-at-a-time queue. A catalogue can carry dozens of models and every adapt
 * reads the provider's own model list, so the requests must not all be in flight at once. The
 * chain never rejects: a failed adapt reports itself inside its own editor (the editor owns that
 * message), and one bad row must not strand the rows queued behind it.
 */
let tail: Promise<void> = Promise.resolve()

export function queueAutoEffort(run: () => Promise<void> | void): void {
  tail = tail.then(run, run).then(() => undefined, () => undefined)
}

export function requestAutoEffort(route: string, target: Document = document): void {
  target.dispatchEvent(new CustomEvent<AutoEffortDetail>(AUTO_EFFORT_EVENT, { detail: { route } }))
}

export function listenAutoEffort(handler: (route: string) => void, target: Document = document): () => void {
  const listener = (event: Event): void => {
    const detail = (event as CustomEvent<AutoEffortDetail>).detail
    if (typeof detail?.route !== 'string' || detail.route.length === 0) return
    handler(detail.route)
  }
  target.addEventListener(AUTO_EFFORT_EVENT, listener)
  return () => { target.removeEventListener(AUTO_EFFORT_EVENT, listener) }
}
