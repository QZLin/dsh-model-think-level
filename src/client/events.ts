export const ENDPOINTS_CHANGED_EVENT = 'bre:endpoints-changed'

export interface EndpointsChangedDetail {
  readonly route: string
  readonly openai: string
  readonly anthropic: string
}

/**
 * The key panels are separate mounts from the page's scan, and a save is exactly the moment their
 * route's facts changed: the panel re-reads on this event instead of waiting for a remount, which
 * is also how the host's silent post-save scope probe reaches an already-open panel.
 */
export const SETTINGS_CHANGED_EVENT = 'bre:settings-changed'

export interface SettingsChangedDetail {
  readonly ns: unknown
}

/**
 * The URL is written from the provider card's balance row, which lives in a different mount from
 * the provider list that shows the amount. The card cannot reach that list, so it says the URL
 * changed and the Models page re-reads the route immediately instead of waiting out the chip's
 * refresh window.
 */
export const BALANCE_CHANGED_EVENT = 'bre:balance-changed'

export interface BalanceChangedDetail {
  readonly route: string
  readonly endpoint: string
}
