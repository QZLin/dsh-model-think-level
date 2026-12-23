/**
 * The index keeps every route's endpoint path and configured model ids. The URL alone cannot
 * distinguish two routes that share an origin, while an OpenAI- compatible chat request carries
 * the selected model in its JSON body. The origin map remains as a backwards-compatible fallback
 * for requests that do not expose enough identity (for example a GET /models probe).
 */

import { isRecord } from './shared.js'
import type { CamouflagePreset } from './camouflage.js'

const MAX_UA_LENGTH = 512

export interface HeaderOverride {
  origin: string
  pathPrefix: string
  headers: Record<string, string>
  route: string
  modelIds: string[]
  userAgent?: string
  hasHeaders: boolean
  /**
   * The client identity this route asks the wire to present, when the user picked one in the
   * advanced pane. Absent means "send whatever the adapter sent" — the conservative default. The
   * identity is stored in the plugin's own document, not in the profile, so it survives an
   * official card save.
   */
  camouflage?: CamouflagePreset
}

export type UserAgentOverride = HeaderOverride

/** A same-origin header disagreement that the URL-only fetch seam cannot disambiguate. */
export interface HeaderConflict {
  origin: string
  header: string
  routes: string[]
  values: string[]
}

export interface HeaderIndex {
  routes: HeaderOverride[]
  overrides: HeaderOverride[]
  byOrigin: Map<string, HeaderOverride>
  conflicts: { origin: string; routes: string[]; values: string[] }[]
  headerConflicts: HeaderConflict[]
}

export type UserAgentIndex = HeaderIndex

export function emptyIndex(): HeaderIndex {
  return { routes: [], overrides: [], byOrigin: new Map(), conflicts: [], headerConflicts: [] }
}

export function originOf(url: string | undefined): string | undefined {
  if (url === undefined || url.trim().length === 0) return undefined
  try {
    return new URL(url).origin
  } catch {
    // A relative or malformed endpoint is not an origin this seam can match.
    return undefined
  }
}

/**
 * Whether a configured value can ride a Fetch `user-agent` field. Refused rather than sanitized: a
 * header carrying a newline is a request-splitting hazard, and quietly rewriting the user's value
 * would send something they never asked for.
 */
export function isSendableUserAgent(value: string): boolean {
  if (value.length === 0 || value.length > MAX_UA_LENGTH) return false
  // CR/LF and NUL are what Fetch's own guard rejects; refusing them here keeps
  // the refusal at configuration time instead of on every request.
  return !/[\r\n\0]/.test(value)
}

/**
 * Header names that must never ride a configured overlay onto the wire. Node's `Headers` (unlike
 * the browser) accepts these silently, and undici then fails the whole request — a configured
 * `transfer-encoding` kills every request the route makes, and a mismatched `content-length` hangs
 * it with no response and no error. Refusing them at configuration time turns "the route is down"
 * into "the header is ignored".
 */
const WIRE_FORBIDDEN_HEADERS: ReadonlySet<string> = new Set([
  'host',
  'content-length',
  'transfer-encoding',
  'connection',
  'te',
  'trailer',
  'upgrade',
  'expect',
  'keep-alive',
  'proxy-connection',
  'proxy-authenticate',
  'proxy-authorization',
])

/**
 * Whether a configured name/value pair can ride a Fetch header. Fetch is the authority for the
 * exact token grammar, so this accepts arbitrary legal names instead of maintaining a brittle
 * allow-list — except the wire-forbidden set above, which `Headers.set()` (an editing API, not a
 * wire validator) happily accepts and the wire then chokes on.
 */
export function isSendableHeader(name: string, value: string): boolean {
  if (name.length === 0) return false
  if (WIRE_FORBIDDEN_HEADERS.has(name.toLowerCase())) return false
  try {
    const headers = new Headers()
    headers.set(name, value)
    return true
  } catch {
    return false
  }
}

export function headersOf(profile: Record<string, unknown> | undefined): Record<string, string> | undefined {
  if (profile === undefined) return undefined
  const headers = profile['headers']
  if (!isRecord(headers)) return undefined
  const pairs: Record<string, string> = {}
  for (const [name, value] of Object.entries(headers)) {
    if (typeof value === 'string') pairs[name] = value
  }
  return Object.keys(pairs).length === 0 ? undefined : pairs
}

/**
 * The subset of a profile's headers that Fetch can send. An invalid stored entry must not make the
 * wrapper throw and break an otherwise valid request.
 */
function sendableHeadersOf(profile: Record<string, unknown> | undefined): Record<string, string> | undefined {
  const headers = headersOf(profile)
  if (headers === undefined) return undefined
  const sendable: Record<string, string> = {}
  for (const [name, value] of Object.entries(headers)) {
    if (!isSendableHeader(name, value)) continue
    // Keep the historical UA guard: it avoids sending a malformed or
    // unexpectedly huge client identity while leaving every other legal header
    // available to the arbitrary-header editor.
    if (name.toLowerCase() === 'user-agent' && !isSendableUserAgent(value)) continue
    sendable[name] = value
  }
  return Object.keys(sendable).length === 0 ? undefined : sendable
}

export function declaredUserAgent(profile: Record<string, unknown> | undefined): string | undefined {
  const headers = headersOf(profile)
  if (headers === undefined) return undefined
  for (const [name, value] of Object.entries(headers)) {
    if (name.toLowerCase() === 'user-agent') return isSendableUserAgent(value) ? value : undefined
  }
  return undefined
}

function pathPrefixOf(url: string): string {
  try {
    const pathname = new URL(url).pathname.replace(/\/+$/, '')
    return pathname.length === 0 ? '/' : pathname
  } catch {
    return '/'
  }
}

function modelIdsOf(profile: Record<string, unknown>): string[] {
  const ids = new Set<string>()
  const models = profile['models']
  if (Array.isArray(models)) {
    for (const model of models) {
      if (!isRecord(model) || typeof model['id'] !== 'string' || model['id'].length === 0) continue
      ids.add(model['id'])
    }
  }
  // modelOverrides is keyed by model id and can carry entries not repeated in
  // the explicit models array, so include it as another source of route identity.
  const overrides = profile['modelOverrides']
  if (isRecord(overrides)) {
    for (const id of Object.keys(overrides)) if (id.length > 0) ids.add(id)
  }
  return [...ids]
}

function normalizedHeaders(headers: Record<string, string>): Map<string, { name: string; value: string }> {
  const normalized = new Map<string, { name: string; value: string }>()
  for (const [name, value] of Object.entries(headers)) {
    normalized.set(name.toLowerCase(), { name, value })
  }
  return normalized
}

/** Record a same-origin difference that the URL-only fetch seam cannot route. */
function recordHeaderConflicts(index: HeaderIndex, existing: HeaderOverride, route: string, headers: Record<string, string>): void {
  const first = normalizedHeaders(existing.headers)
  const next = normalizedHeaders(headers)
  const names = new Set([...first.keys(), ...next.keys()])
  for (const name of names) {
    const oldEntry = first.get(name)
    const nextEntry = next.get(name)
    if (oldEntry?.value === nextEntry?.value) continue
    const reportedName = nextEntry?.name ?? oldEntry?.name ?? name
    const reported = index.headerConflicts.find(entry => entry.origin === existing.origin && entry.header.toLowerCase() === name)
    if (reported === undefined) {
      index.headerConflicts.push({
        origin: existing.origin,
        header: reportedName,
        routes: [existing.route, route],
        values: [oldEntry?.value ?? '<not configured>', nextEntry?.value ?? '<not configured>'],
      })
    } else if (!reported.routes.includes(route)) {
      reported.routes.push(route)
      reported.values.push(nextEntry?.value ?? '<not configured>')
    }
  }
}

/**
 * Optional: a deployment with no camouflage file builds exactly the index it built before, and a
 * route named here that the settings no longer carry is simply never matched.
 */
export function buildHeaderIndex(
  providers: Record<string, Record<string, unknown>>,
  camouflages?: Readonly<Record<string, CamouflagePreset | undefined>>,
): HeaderIndex {
  const index = emptyIndex()
  const claimedUserAgents = new Map<string, { routes: string[]; values: string[] }>()
  for (const [route, rawProfile] of Object.entries(providers)) {
    // A half-written settings document can park `null` on a provider slot;
    // one unguarded read here would throw through refreshHeaders into the
    // host's settings write path. Skip the slot, keep the plugin alive.
    if (!isRecord(rawProfile)) continue
    const profile: Record<string, unknown> = rawProfile
    const baseURL = typeof profile['baseURL'] === 'string' ? profile['baseURL'] : undefined
    const origin = originOf(baseURL)
    if (origin === undefined) continue

    const sendable = sendableHeadersOf(profile) ?? {}
    const hasHeaders = Object.keys(sendable).length > 0
    const userAgent = Object.entries(sendable).find(([name]) => name.toLowerCase() === 'user-agent')?.[1]
    const camouflage = camouflages !== undefined && Object.hasOwn(camouflages, route)
      ? camouflages[route]
      : undefined
    const override: HeaderOverride = {
      origin,
      pathPrefix: pathPrefixOf(baseURL ?? origin),
      headers: sendable,
      route,
      modelIds: modelIdsOf(profile),
      hasHeaders,
      ...(userAgent === undefined ? {} : { userAgent }),
      ...(camouflage === undefined ? {} : { camouflage }),
    }
    // Every route is registered, headers or not: a route that declares no
    // headers must still be able to claim its own requests so another route on
    // the same endpoint cannot leak its headers onto them.
    index.routes.push(override)
    if (!hasHeaders) continue
    index.overrides.push(override)
    const existing = index.byOrigin.get(origin)
    if (existing === undefined) {
      index.byOrigin.set(origin, override)
    } else {
      recordHeaderConflicts(index, existing, route, sendable)
    }

    if (userAgent === undefined) continue
    const claimed = claimedUserAgents.get(origin)
    if (claimed === undefined) {
      claimedUserAgents.set(origin, { routes: [route], values: [userAgent] })
      continue
    }
    claimed.routes.push(route)
    claimed.values.push(userAgent)
    // Idempotent declaration (two routes, same identity) is not a UA conflict.
    if (claimed.values.every(value => value === claimed.values[0])) continue
    const reported = index.conflicts.find(entry => entry.origin === origin)
    if (reported === undefined) index.conflicts.push({ origin, routes: [...claimed.routes], values: [...claimed.values] })
    else {
      reported.routes = [...claimed.routes]
      reported.values = [...claimed.values]
    }
  }
  return index
}

export function buildUserAgentIndex(
  providers: Record<string, Record<string, unknown>>,
): UserAgentIndex {
  return buildHeaderIndex(providers)
}

export function requestPathOf(url: string): string | undefined {
  try {
    return new URL(url).pathname
  } catch {
    return undefined
  }
}

function pathMatches(requestPath: string, prefix: string): boolean {
  if (prefix === '/') return true
  return requestPath === prefix || requestPath.startsWith(`${prefix}/`)
}

export function modelOfJsonBody(body: string): string | undefined {
  try {
    const parsed: unknown = JSON.parse(body)
    if (!isRecord(parsed)) return undefined
    const model = parsed['model']
    return typeof model === 'string' && model.length > 0 ? model : undefined
  } catch {
    // A non-JSON body (multipart, SSE upload, empty) carries no model identity.
    return undefined
  }
}

/**
 * The result is the set the fetch layer must disambiguate: one element means the URL already
 * identifies the route (no body read is needed), several means only the request's own `model` can
 * decide, and zero means no route matches.
 */
export function pathCandidatesOf(index: HeaderIndex, url: string): HeaderOverride[] {
  const origin = originOf(url)
  if (origin === undefined) return []
  // A hand-built index may carry only the origin map; honour it as the legacy
  // single-candidate shape.
  const known = index.routes.length === 0 ? index.overrides : index.routes
  const byOrigin = known.length === 0
    ? (() => { const only = index.byOrigin.get(origin); return only === undefined ? [] : [only] })()
    : known.filter(entry => entry.origin === origin)
  if (byOrigin.length <= 1) return byOrigin
  const requestPath = requestPathOf(url)
  if (requestPath === undefined) return byOrigin
  const matched = byOrigin.filter(entry => pathMatches(requestPath, entry.pathPrefix))
  // An empty path match means the route paths were not describable (or the
  // request targets a prefix no route declares): keep every candidate.
  return matched.length === 0 ? byOrigin : matched
}

export function selectOverrideFrom(candidates: HeaderOverride[], model?: string): HeaderOverride | undefined {
  if (candidates.length <= 1) return candidates[0]
  if (model !== undefined) {
    const byModel = candidates.filter(entry => entry.modelIds.includes(model))
    if (byModel.length === 1) return byModel[0]
  }
  return candidates[0]
}

/**
 * Two routes can share an origin, which the URL alone cannot separate. The choice is therefore
 * narrowed in three steps: the endpoint path prefix (see {@link pathCandidatesOf}), then the
 * `model` carried by the JSON body (see {@link selectOverrideFrom}), then the first declarer. A
 * request that cannot be pinned down therefore keeps the conservative behaviour the plugin shipped
 * with, and the index's conflict report tells the user the endpoints overlap.
 */
export function selectOverride(
  index: HeaderIndex,
  url: string,
  model?: string,
): HeaderOverride | undefined {
  return selectOverrideFrom(pathCandidatesOf(index, url), model)
}

/**
 * The request URL a Fetch call is aimed at, or undefined when it cannot be classified. A `Request`
 * from another realm fails the `instanceof` test and is reported as unclassifiable rather than
 * mis-read — the same conservative posture the official fetch seam takes.
 */
export function requestUrlOf(input: unknown): string | undefined {
  if (typeof input === 'string') return input
  if (typeof URL !== 'undefined' && input instanceof URL) return input.href
  if (typeof Request !== 'undefined' && input instanceof Request) return input.url
  return undefined
}
