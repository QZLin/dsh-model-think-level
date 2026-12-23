/**
 * The harness stores VALUES only: `<DSH_HOME>/.credentials.yaml` holds one value per reference,
 * the service reports `{configured, source, writable}` and never the value, and there is no
 * enumeration API at all. A list of "the keys this provider has", each with a human label,
 * therefore cannot live in the harness — it is plugin state. It is kept here, beside the harness
 * home rather than inside the pi-ai profile, because the official add-provider card writes the
 * WHOLE profile at `providers.<route>` and an unknown sibling key there would be at the mercy of
 * schema validation. The file holds no secrets: references and labels only, which is what makes it
 * safe to keep in plain text and easy for a user to inspect or repair by hand. Existing unreadable
 * or malformed files fail closed, so a mutation cannot replace lost metadata with a fresh index.
 * Every write is atomic (`write` to a sibling temp file, then `rename`), so a crash mid-write
 * cannot leave a half-parsed index behind. Writes also keep immutable, bounded metadata-only
 * pre-write history. A synchronous read-modify-write cannot interleave in one JS thread; a
 * detected stale snapshot is rejected, but other processes and external synchronizers still need a
 * coordinated write/merge protocol.
 */

import { mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import {
  normalizeBalanceEndpoint,
  normalizeKeyAlias,
  normalizeKeyAuto,
  normalizeKeyDisabled,
  normalizeKeyModels,
  normalizeKeyProtocol,
  normalizeRouteEndpoints,
  type KeyEntry,
  type RouteEndpoints,
  type RouteProtocol,
} from './key-refs.js'

export type KeyIndexEntry = KeyEntry

function makeEntry(
  ref: string,
  alias: string | undefined,
  models: readonly string[] | undefined,
  protocol: RouteProtocol | undefined,
  disabled: boolean | undefined,
  auto: boolean | undefined,
): KeyIndexEntry {
  const entry: {
    ref: string
    alias?: string
    models?: readonly string[]
    protocol?: RouteProtocol
    disabled?: boolean
    auto?: boolean
  } = { ref }
  if (alias !== undefined) entry.alias = alias
  if (models !== undefined) entry.models = models
  if (protocol !== undefined) entry.protocol = protocol
  if (disabled === true) entry.disabled = true
  if (auto === true) entry.auto = true
  return entry
}

export interface KeyIndexDocument {
  readonly version: 1
  readonly providers: Record<string, readonly KeyIndexEntry[]>
  /**
   * Route → the extra base URLs that provider holds beyond its own `baseURL`. A key pinned to a
   * concrete protocol draws its endpoint from here, which is how one route serves both an OpenAI
   * and an Anthropic endpoint. Absent means "no extra endpoints" (every key falls back to the
   * route's own `baseURL`).
   */
  readonly endpoints?: Record<string, RouteEndpoints>
  /**
   * A balance endpoint is display-only: requests never use it, so it lives beside the key metadata
   * rather than in the pi-ai profile. Absent (or a route without an entry) means "not configured",
   * which is what the Models page reads to decide whether to show a balance at all.
   */
  readonly balances?: Record<string, string>
}

/** JSON dictionaries treat every route, including __proto__, as an own key. */
function setOwnRouteValue<T>(map: Record<string, T>, route: string, value: T): void {
  Object.defineProperty(map, route, { value, enumerable: true, configurable: true, writable: true })
}

/** Missing route names must never resolve through Object.prototype. */
function ownRouteValue<T>(map: Record<string, T> | undefined, route: string): T | undefined {
  return map !== undefined && Object.hasOwn(map, route) ? map[route] : undefined
}

export function emptyKeyIndex(): KeyIndexDocument {
  return { version: 1, providers: {} }
}

/**
 * The harness home: `$DSH_HOME` when the host exports it, else the `~/.dsh` the harness would have
 * defaulted to. Never throws.
 */
export function harnessHome(): string {
  const configured = process.env['DSH_HOME']
  if (typeof configured === 'string' && configured.length > 0) return configured
  try {
    return join(homedir(), '.dsh')
  } catch {
    return '.dsh'
  }
}

export function keyIndexFilePath(home: string = harnessHome()): string {
  return join(home, 'dsh-model-think-level', 'key-index.json')
}

/**
 * Parse an already-decoded index document. Never throws and never trusts the input: anything
 * unrecognisable is dropped entry by entry, so a hand-edited or truncated file costs at most the
 * lines it got wrong.
 */
export function parseKeyIndex(raw: unknown): KeyIndexDocument {
  if (typeof raw !== 'object' || raw === null) return emptyKeyIndex()
  const root = raw as Record<string, unknown>
  const providers = root['providers']
  if (typeof providers !== 'object' || providers === null) return emptyKeyIndex()
  const out: Record<string, KeyIndexEntry[]> = {}
  for (const [route, entries] of Object.entries(providers as Record<string, unknown>)) {
    if (route.length === 0 || !Array.isArray(entries)) continue
    const list: KeyIndexEntry[] = []
    for (const entry of entries) {
      if (typeof entry !== 'object' || entry === null) continue
      const record = entry as Record<string, unknown>
      const ref = record['ref']
      if (typeof ref !== 'string' || ref.length === 0) continue
      if (list.some(existing => existing.ref === ref)) continue
      const alias = normalizeKeyAlias(record['alias'])
      const models = normalizeKeyModels(record['models'])
      const protocol = normalizeKeyProtocol(record['protocol'])
      const disabled = normalizeKeyDisabled(record['disabled'])
      const auto = normalizeKeyAuto(record['auto'])
      list.push(makeEntry(ref, alias, models, protocol, disabled, auto))
    }
    if (list.length > 0) setOwnRouteValue(out, route, list)
  }
  const endpoints = parseEndpoints(root['endpoints'])
  const balances = parseBalances(root['balances'])
  let document: KeyIndexDocument = { version: 1, providers: out }
  if (endpoints !== undefined) document = { ...document, endpoints }
  if (balances !== undefined) document = { ...document, balances }
  return document
}

/**
 * Read the per-route balance URLs, dropping unusable entries. Separate for the same reason the
 * endpoint map is: an older file that never carried balances still parses, and one bad line costs
 * only that route.
 */
function parseBalances(raw: unknown): Record<string, string> | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined
  const out: Record<string, string> = {}
  for (const [route, value] of Object.entries(raw as Record<string, unknown>)) {
    if (route.length === 0) continue
    const endpoint = normalizeBalanceEndpoint(value)
    if (endpoint !== undefined) setOwnRouteValue(out, route, endpoint)
  }
  return Object.keys(out).length === 0 ? undefined : out
}

/**
 * Read the provider-level endpoint map, dropping unusable entries. Kept separate so a hand-edited
 * or older file that never carried endpoints still parses.
 */
function parseEndpoints(raw: unknown): Record<string, RouteEndpoints> | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined
  const out: Record<string, RouteEndpoints> = {}
  for (const [route, value] of Object.entries(raw as Record<string, unknown>)) {
    if (route.length === 0) continue
    const pair = normalizeRouteEndpoints(value)
    if (pair !== undefined) setOwnRouteValue(out, route, pair)
  }
  return Object.keys(out).length === 0 ? undefined : out
}

export function readKeyIndex(file: string = keyIndexFilePath()): KeyIndexDocument {
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') {
      return emptyKeyIndex()
    }
    throw error
  }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    // The raw SyntaxError names neither the file nor the repair; every caller
    // surfaces this message verbatim, so it carries the essentials itself.
    throw new Error('the key index is malformed; repair it before changing keys')
  }
  const record = typeof raw === 'object' && raw !== null && !Array.isArray(raw)
    ? raw as Record<string, unknown> : undefined
  const providers = record?.['providers']
  if (record === undefined || (record['version'] !== undefined && record['version'] !== 1) ||
      typeof providers !== 'object' || providers === null || Array.isArray(providers)) {
    throw new Error('the key index is malformed; repair it before changing keys')
  }
  for (const [route, entries] of Object.entries(providers)) {
    if (route.length === 0 || !Array.isArray(entries) || entries.some((entry: unknown) => {
      if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return true
      const ref = (entry as Record<string, unknown>)['ref']
      return typeof ref !== 'string' || ref.length === 0
    })) {
      throw new Error('the key index is malformed; repair it before changing keys')
    }
  }
  // Keep the existing normalization, including unversioned documents, aliases
  // and duplicate references, for valid indexes written by older versions.
  return parseKeyIndex(raw)
}

/** Metadata-only, immutable pre-write snapshots; never credential values. */
export const KEY_INDEX_HISTORY_LIMIT = 64

export function keyIndexHistoryPath(file: string = keyIndexFilePath()): string {
  return `${file}.history`
}

function trimKeyIndexHistory(file: string): void {
  try {
    const directory = keyIndexHistoryPath(file)
    const snapshots = readdirSync(directory, { withFileTypes: true })
      .filter(entry => entry.isFile() && /^\d{13}-[0-9a-f-]{36}\.json$/.test(entry.name))
      .map(entry => entry.name).sort()
    for (const name of snapshots.slice(0, Math.max(0, snapshots.length - KEY_INDEX_HISTORY_LIMIT))) {
      unlinkSync(join(directory, name))
    }
  } catch {
    // Retaining extra snapshots is safer than reporting a successful commit
    // as a failure (which could trigger credential compensation).
  }
}

export function writeKeyIndex(document: KeyIndexDocument, file: string = keyIndexFilePath()): void {
  const text = `${JSON.stringify(document, null, 2)}\n`
  let previous: string | undefined
  try {
    previous = readFileSync(file, 'utf8')
  } catch (error) {
    if (!(typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT')) throw error
  }
  if (previous === text) return
  mkdirSync(dirname(file), { recursive: true })
  if (previous !== undefined) {
    // Never wash a malformed existing file into a fresh valid document.
    readKeyIndex(file)
    const directory = keyIndexHistoryPath(file)
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    writeFileSync(join(directory, `${Date.now()}-${randomUUID()}.json`), previous,
      { encoding: 'utf8', flag: 'wx', mode: 0o600 })
    // Backup errors intentionally stop the overwrite; the original stays put.
  }
  const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`
  try {
    writeFileSync(temporary, text, { encoding: 'utf8', flag: 'wx', mode: 0o600 })
    renameSync(temporary, file)
  } catch (error) {
    try {
      unlinkSync(temporary)
    } catch {
      // The temp file is best-effort cleanup; the write failure is the news.
    }
    throw error
  }
  if (previous !== undefined) trimKeyIndexHistory(file)
}

export function updateKeyIndex(
  mutate: (document: KeyIndexDocument) => KeyIndexDocument,
  file: string = keyIndexFilePath(),
): KeyIndexDocument {
  const current = readKeyIndex(file)
  const next = mutate(current)
  // A pure transform may overlap a different process or a re-entrant writer.
  // Refuse a detected stale snapshot instead of silently deleting its changes.
  if (JSON.stringify(readKeyIndex(file)) !== JSON.stringify(current)) {
    throw new Error('the key index changed while updating; retry the operation')
  }
  writeKeyIndex(next, file)
  return next
}

/** One route's keys, or an empty list; inherited names are never entries. */
export function keyEntriesOf(document: KeyIndexDocument, route: string): readonly KeyIndexEntry[] {
  const entries = ownRouteValue(document.providers, route)
  return Array.isArray(entries) ? entries : []
}

/** One route's extra endpoints, without inherited prototype members. */
export function routeEndpointsOf(document: KeyIndexDocument, route: string): RouteEndpoints | undefined {
  return ownRouteValue(document.endpoints, route)
}

/** One route's balance URL, without inherited prototype members. */
export function routeBalanceOf(document: KeyIndexDocument, route: string): string | undefined {
  return ownRouteValue(document.balances, route)
}

export function hasKeyEntry(document: KeyIndexDocument, route: string, ref: string): boolean {
  return keyEntriesOf(document, route).some(entry => entry.ref === ref)
}

export function withKeyEntry(
  document: KeyIndexDocument,
  route: string,
  ref: string,
  alias?: string | undefined,
): KeyIndexDocument {
  const list = [...keyEntriesOf(document, route)]
  const index = list.findIndex(entry => entry.ref === ref)
  const label = normalizeKeyAlias(alias)
  if (index === -1) {
    list.push(makeEntry(ref, label, undefined, undefined, undefined, undefined))
  } else {
    const existing = list[index]
    // A relabel with no alias keeps the stored one; the model scope, the
    // pinned protocol and the switch state always ride along untouched —
    // adding or renaming a key never touches its scope, nor silently re-pins
    // its protocol, nor switches it back on. A probe-maintained scope stays
    // probe-maintained: the label is not a claim on it.
    const keptLabel = label === undefined ? existing?.alias : label
    list[index] = makeEntry(ref, keptLabel, existing?.models, existing?.protocol, existing?.disabled, existing?.auto)
  }
  return { version: 1, providers: { ...document.providers, [route]: list }, ...endpointsOf(document), ...balancesOf(document) }
}

export function withKeyAlias(
  document: KeyIndexDocument,
  route: string,
  ref: string,
  alias: string | undefined,
): KeyIndexDocument {
  const list = [...keyEntriesOf(document, route)]
  const index = list.findIndex(entry => entry.ref === ref)
  if (index === -1) return document
  const label = normalizeKeyAlias(alias)
  list[index] = makeEntry(ref, label, list[index]?.models, list[index]?.protocol, list[index]?.disabled, list[index]?.auto)
  return { version: 1, providers: { ...document.providers, [route]: list }, ...endpointsOf(document), ...balancesOf(document) }
}

export function withKeyModels(
  document: KeyIndexDocument,
  route: string,
  ref: string,
  models: readonly string[] | undefined,
): KeyIndexDocument {
  const list = [...keyEntriesOf(document, route)]
  const index = list.findIndex(entry => entry.ref === ref)
  if (index === -1) return document
  const scope = models === undefined ? undefined : normalizeKeyModels(models)
  // A manual assignment is a claim: the user chose what this key serves, so
  // the probe's maintenance mark goes with it and the probe never rewrites
  // this scope again.
  list[index] = makeEntry(ref, list[index]?.alias, scope, list[index]?.protocol, list[index]?.disabled, undefined)
  return { version: 1, providers: { ...document.providers, [route]: list }, ...endpointsOf(document), ...balancesOf(document) }
}

export function withKeyAutoScope(
  document: KeyIndexDocument,
  route: string,
  ref: string,
  models: readonly string[] | undefined,
): KeyIndexDocument {
  const list = [...keyEntriesOf(document, route)]
  const index = list.findIndex(entry => entry.ref === ref)
  if (index === -1) return document
  const scope = models === undefined ? undefined : normalizeKeyModels(models)
  list[index] = makeEntry(ref, list[index]?.alias, scope, list[index]?.protocol, list[index]?.disabled, true)
  return { version: 1, providers: { ...document.providers, [route]: list }, ...endpointsOf(document), ...balancesOf(document) }
}

/**
 * Set (or clear) one key's pinned wire protocol.
 *
 * This is the per-key protocol switch: a key pinned to `anthropic-messages`
 * signs requests routed through the Anthropic API and that key's endpoint, even
 * when the route's own `api` is an OpenAI one. Passing `undefined` restores the
 * AUTOMATIC wire: each request speaks the protocol the model's own family names
 * where the provider addressed that family, and the route's default otherwise.
 * A no-op when the reference is not listed.
 * @param document - the current document.
 * @param route - the provider route key.
 * @param ref - the credential reference.
 * @param protocol - the protocol to pin, or undefined for "automatic".
 */
export function withKeyProtocol(
  document: KeyIndexDocument,
  route: string,
  ref: string,
  protocol: RouteProtocol | undefined,
): KeyIndexDocument {
  const list = [...keyEntriesOf(document, route)]
  const index = list.findIndex(entry => entry.ref === ref)
  if (index === -1) return document
  const pinned = normalizeKeyProtocol(protocol)
  list[index] = makeEntry(ref, list[index]?.alias, list[index]?.models, pinned, list[index]?.disabled, list[index]?.auto)
  return { version: 1, providers: { ...document.providers, [route]: list }, ...endpointsOf(document), ...balancesOf(document) }
}

/**
 * Switch one key into or out of the routing pool.
 *
 * Switching a key off keeps everything else about it — its label, its model
 * scope, its pinned protocol — so switching it back on restores exactly what it
 * served. Passing `false` clears the mark; the entry then reads as an ordinary
 * in-use key again. A no-op when the reference is not listed.
 * @param document - the current document.
 * @param route - the provider route key.
 * @param ref - the credential reference.
 * @param disabled - whether no request may sign with this key.
 */
export function withKeyDisabled(
  document: KeyIndexDocument,
  route: string,
  ref: string,
  disabled: boolean,
): KeyIndexDocument {
  const list = [...keyEntriesOf(document, route)]
  const index = list.findIndex(entry => entry.ref === ref)
  if (index === -1) return document
  const existing = list[index]
  list[index] = makeEntry(ref, existing?.alias, existing?.models, existing?.protocol, disabled ? true : undefined, existing?.auto)
  return { version: 1, providers: { ...document.providers, [route]: list }, ...endpointsOf(document), ...balancesOf(document) }
}

export function withRouteEndpoints(
  document: KeyIndexDocument,
  route: string,
  endpoints: RouteEndpoints | undefined,
): KeyIndexDocument {
  const map: Record<string, RouteEndpoints> = { ...(document.endpoints ?? {}) }
  const cleaned = normalizeRouteEndpoints(endpoints)
  if (cleaned === undefined) delete map[route]
  else setOwnRouteValue(map, route, cleaned)
  const next: KeyIndexDocument = { version: 1, providers: document.providers, ...balancesOf(document) }
  return Object.keys(map).length === 0 ? next : { ...next, endpoints: map }
}

/**
 * The URL is display-only and independent of the protocol-family addresses, so it is stored in its
 * own map: writing endpoints never clears a balance URL and writing a balance URL never disturbs
 * the routing addresses.
 */
export function withRouteBalance(
  document: KeyIndexDocument,
  route: string,
  endpoint: string | undefined,
): KeyIndexDocument {
  const map: Record<string, string> = { ...(document.balances ?? {}) }
  const cleaned = normalizeBalanceEndpoint(endpoint)
  if (cleaned === undefined) delete map[route]
  else setOwnRouteValue(map, route, cleaned)
  const next: KeyIndexDocument = { version: 1, providers: document.providers, ...endpointsOf(document) }
  return Object.keys(map).length === 0 ? next : { ...next, balances: map }
}

function balancesOf(document: KeyIndexDocument): { balances?: Record<string, string> } {
  return document.balances === undefined ? {} : { balances: document.balances }
}

/**
 * Carry a document's existing endpoint map forward on a providers-only rewrite. Spread as `{
 * version: 1, providers, ...endpointsOf(document), ...balancesOf(document) }` so the writers above
 * never silently drop a route's endpoints or balance URL when they only touch key lists.
 */
function endpointsOf(document: KeyIndexDocument): { endpoints?: Record<string, RouteEndpoints> } {
  return document.endpoints === undefined ? {} : { endpoints: document.endpoints }
}

/**
 * Drop one key. The route key itself is removed once its list empties, so a
 * provider the user cleaned up leaves no residue in the file.
 * @param document - the current document.
 * @param route - the provider route key.
 * @param ref - the credential reference to forget.
 */
export function withoutKeyEntry(document: KeyIndexDocument, route: string, ref: string): KeyIndexDocument {
  const list = keyEntriesOf(document, route).filter(entry => entry.ref !== ref)
  const providers: Record<string, readonly KeyIndexEntry[]> = { ...document.providers }
  if (list.length === 0) delete providers[route]
  else setOwnRouteValue(providers, route, list)
  return { version: 1, providers, ...endpointsOf(document), ...balancesOf(document) }
}

export function withoutRoute(document: KeyIndexDocument, route: string): KeyIndexDocument {
  const providers: Record<string, readonly KeyIndexEntry[]> = { ...document.providers }
  delete providers[route]
  const endpoints = document.endpoints === undefined ? undefined : { ...document.endpoints }
  if (endpoints !== undefined) delete endpoints[route]
  const balances = document.balances === undefined ? undefined : { ...document.balances }
  if (balances !== undefined) delete balances[route]
  let next: KeyIndexDocument = { version: 1, providers }
  if (endpoints !== undefined && Object.keys(endpoints).length > 0) next = { ...next, endpoints }
  if (balances !== undefined && Object.keys(balances).length > 0) next = { ...next, balances }
  return next
}
