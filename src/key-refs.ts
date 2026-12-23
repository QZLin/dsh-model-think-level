/**
 * The credential-reference vocabulary the API-key manager shares between both
 * halves.
 *
 * A provider's key list is a list of NAMES: every value lives in the harness
 * credential store under its own reference, and the profile records exactly one
 * of those names (`providers.<route>.apiKeyEnv`) as the reference the adapter
 * resolves when it calls the provider. This module owns the naming rules the
 * two halves must agree on — the browser half picks the next free name for a
 * new key, the host half re-validates whatever arrives — so one name can never
 * mean two different things on the two sides of the wire.
 *
 * Deliberately free of `node:` imports: the client bundle imports this module
 * too (the same way `constants.ts` is shared), and a single `node:` import
 * would drag the host into the browser build.
 *
 * @module dsh-model-think-level/key-refs
 */

export interface KeyEntry {
  /** Credential reference holding the value. */
  readonly ref: string
  /** User-facing label; absent means "show the reference itself". */
  readonly alias?: string
  /**
   * The user's model assignment. Absent means a catch-all; an empty array is a concrete empty
   * assignment. Nothing but the user's explicit choice may change this field — except a scope the
   * host's own post-save probe wrote (marked by {@link KeyEntry.auto}, and re-written by that
   * probe on every later pass until the user claims the scope with a manual edit).
   */
  readonly models?: readonly string[]
  /**
   * Whether the model scope is the probe's assignment rather than the user's. The host rewrites an
   * auto scope whenever it re-probes the route; a manual scope edit clears the mark, and a
   * manually claimed scope is never touched by the probe again. Absent means the scope (or the
   * catch-all) is the user's, or has never been assigned at all.
   */
  readonly auto?: boolean
  /**
   * The wire protocol this key must speak, when it is pinned to one. Absent means AUTOMATIC: each
   * request speaks the wire the model's own family names — an Anthropic-family endpoint for claude
   * models, the route's default for everything else — as far as the provider configured that
   * family's endpoint. A concrete value re-dispatches every request through that protocol's API
   * implementation AND that key's endpoint, so one provider route can hold a Chat-Completions key
   * and an Anthropic key side by side (a true protocol switch, not just an endpoint swap).
   */
  readonly protocol?: RouteProtocol
  readonly disabled?: boolean
}

export type RouteProtocol =
  | 'openai-completions'
  | 'anthropic-messages'
  | 'openai-responses'

export const ROUTE_PROTOCOLS: readonly RouteProtocol[] = [
  'anthropic-messages',
  'openai-completions',
  'openai-responses',
]

export type EndpointFamily = 'openai' | 'anthropic'

export const ENDPOINT_FAMILIES: readonly EndpointFamily[] = ['openai', 'anthropic']

export function endpointFamilyOf(protocol: RouteProtocol): EndpointFamily {
  if (protocol === 'anthropic-messages') return 'anthropic'
  return 'openai'
}

export function isRouteProtocol(value: unknown): value is RouteProtocol {
  return value === 'openai-completions'
    || value === 'anthropic-messages'
    || value === 'openai-responses'
}

/**
 * `any`/`''`/unknown values collapse to undefined so a hand-edited index file cannot pin a key to
 * a protocol the runtime has no implementation for; the request is then resolved per model (the
 * model family's own wire where the provider addressed it, the route's own protocol otherwise),
 * which is always valid.
 */
export function normalizeKeyProtocol(value: unknown): RouteProtocol | undefined {
  return isRouteProtocol(value) ? value : undefined
}

/**
 * Being enabled is the default and is never stored, so only a literal `true` means anything; a
 * hand-edited index file cannot switch a key off by typo, and an entry never carries a redundant
 * `disabled: false`.
 */
export function normalizeKeyDisabled(value: unknown): boolean | undefined {
  return value === true ? true : undefined
}

/**
 * A stored probe-maintained mark, or undefined when the scope is not the probe's. Only a literal
 * `true` counts — the same rule as {@link normalizeKeyDisabled} — so a hand-edited index file
 * cannot half-claim the mark, and an entry never carries a redundant `auto: false`.
 */
export function normalizeKeyAuto(value: unknown): boolean | undefined {
  return value === true ? true : undefined
}

export interface RouteEndpoints {
  readonly openai?: string
  readonly anthropic?: string
}

function isEndpointUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const trimmed = value.trim()
  if (trimmed.length === 0) return false
  return /^https?:\/\/\S+$/i.test(trimmed)
}

/**
 * Each URL is trimmed and must look like http(s); a blank or unusable side is dropped rather than
 * stored, so "no Anthropic endpoint configured" stays distinguishable from "an empty string was
 * saved here".
 */
export function normalizeRouteEndpoints(value: unknown): RouteEndpoints | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const record = value as Record<string, unknown>
  const out: { openai?: string; anthropic?: string } = {}
  if (isEndpointUrl(record['openai'])) out.openai = (record['openai'] as string).trim()
  if (isEndpointUrl(record['anthropic'])) out.anthropic = (record['anthropic'] as string).trim()
  return out.openai === undefined && out.anthropic === undefined
    ? undefined
    : out
}

/**
 * This is the one URL a provider may add beside its base addresses: the host queries it (with that
 * route's enabled key) and the Models page shows the amount in front of the provider's enable
 * switch. It is not a request endpoint and never takes part in routing, so it is kept outside
 * {@link RouteEndpoints} — a route may configure a balance URL without configuring either family
 * address, and vice versa. Blank and non-http(s) values are dropped rather than stored, so "no
 * balance endpoint" stays distinguishable from an empty string.
 */
export function normalizeBalanceEndpoint(value: unknown): string | undefined {
  return isEndpointUrl(value) ? value.trim() : undefined
}

export function normalizeKeyModels(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of value) {
    if (typeof item !== 'string') continue
    const id = item.trim()
    if (id.length === 0 || seen.has(id)) continue
    seen.add(id)
    out.push(id)
  }
  return out
}

/** Longest reference the manager will mint or accept. */
export const KEY_REF_MAX_LENGTH = 80

/** Longest alias the manager stores. A label, never a secret. */
export const KEY_ALIAS_MAX_LENGTH = 40

/**
 * The shape of a reference the manager accepts. Looser than the credential
 * store's own POSIX-ish rule on purpose: a route may legitimately start with a
 * digit (`9router` → `9ROUTER_API_KEY`), and the store stays the authority on
 * what it will hold. This is the plugin's sanity bound, not the validation.
 */
export const KEY_REF_PATTERN = /^[A-Za-z0-9_]{1,80}$/

/**
 * The reference the official Models page derives for a provider route: the
 * route upper-cased with every non-alphanumeric run folded to `_`, plus
 * `_API_KEY`. Mirrors the official page exactly so the first key the manager
 * adds for a provider is the very reference that page would have written.
 * @param route - the provider route key (`ofox`, `aliyun-cn`).
 * @returns the derived reference name.
 */
export function deriveKeyRef(route: string): string {
  return `${route.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}_API_KEY`
}

/** Whether a value is a reference name this manager will pass to the store. */
export function isKeyRefName(value: unknown): value is string {
  return typeof value === 'string' && KEY_REF_PATTERN.test(value)
}

/**
 * The first free name in the sequence `<DERIVED>`, `<DERIVED>_2`, `<DERIVED>_3`…
 * @param route - the provider route key.
 * @param taken - every reference already listed for that route.
 * @returns a reference not in `taken`.
 */
export function nextKeyRef(route: string, taken: readonly string[]): string {
  const used = new Set(taken)
  const base = deriveKeyRef(route)
  if (!used.has(base)) return base
  for (let suffix = 2; suffix <= 999; suffix += 1) {
    const candidate = `${base}_${suffix}`
    if (!used.has(candidate)) return candidate
  }
  // A thousand keys on one route is not a real deployment; stay unique anyway.
  return `${base}_${Date.now()}`
}

export function normalizeKeyAlias(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  let cleaned = ''
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0
    if (code < 32 || code === 127) continue
    cleaned += char
  }
  cleaned = cleaned.trim()
  if (cleaned.length === 0) return undefined
  return cleaned.slice(0, KEY_ALIAS_MAX_LENGTH)
}

/**
 * Whether a value is a key the official page would itself accept: printable ASCII with no spaces
 * (its own `LEGAL_API_KEY`). The manager applies the same rule so a key it stores can never be one
 * the official card would refuse.
 */
export function isLegalKeyValue(value: unknown): value is string {
  return typeof value === 'string' && /^[\x21-\x7E]+$/.test(value)
}

const KEY_MASK_MIN_LENGTH = 12

/**
 * A stored key's display form: a head, an ellipsis and a tail — enough to tell two look-alike keys
 * apart, never the whole secret.
 */
export function maskKeyValue(value: string): string {
  if (value.length === 0) return ''
  if (value.length < KEY_MASK_MIN_LENGTH) return '••••••••'
  return `${value.slice(0, 4)}...${value.slice(-4)}`
}
