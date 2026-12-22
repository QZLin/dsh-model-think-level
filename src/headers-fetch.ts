/**
 * The fetch-layer installer for provider request-header overrides AND multi-key
 * request signing. The decision of WHAT to send lives in `headers-core.ts` (which
 * headers a route declares) and `key-route-core.ts` (which key a route should
 * sign with); this module owns the global seam and signs each request once.
 *
 * Shape of the seam: one process-wide wrapper owns `globalThis.fetch`, and
 * every activation is an ENTRY inside it. That is what makes the plugin safe
 * next to itself (an HMR remount, a second composer, two plugin instances) and
 * what makes unloading exact: an entry leaves the registry and the wrapper is
 * restored only once the last entry is gone — never a blind
 * `globalThis.fetch = original` that would clobber a wrapper installed after
 * this one, and never a wrapper left behind holding the process's fetch.
 *
 * The wrapper is deliberately narrow: a request whose URL is not in the index
 * passes through with its ORIGINAL arguments (same object identity), so
 * unconfigured traffic pays exactly one URL classification and one index
 * lookup — no allocation beyond that, and no way for a bug in the merge path
 * to alter a request that never matched.
 *
 * Why fetch rather than the pi-ai `transformHeaders` option, which would be
 * narrower: reaching that option means holding the adapter's private `models`
 * collection, and every sanctioned seam (`llm/stream` waterfall,
 * `registerAdapter`) stops at the stream, above the wire. Fetch is the only
 * public surface that sees the merged headers. Both were probed against the
 * real runtime — see `.tmp-rel/headers-probe/`.
 *
 * @module dsh-model-think-level/headers-fetch
 */

import {
  emptyIndex,
  modelOfJsonBody,
  pathCandidatesOf,
  requestUrlOf,
  selectOverrideFrom,
  type HeaderIndex,
  type HeaderOverride,
} from './headers-core.js'
import { applyCamouflageHeaders, patchCamouflageBody } from './camouflage.js'
import {
  applyKeyToHeaders,
  WIRE_DISPATCH_HEADER,
  type KeyCandidate,
} from './key-route-core.js'

/** Registry key on `globalThis`, so a second plugin load shares the one wrapper. */
const REGISTRY = Symbol.for('dsh-model-think-level.fetch-overrides')

/**
 * Registry key for the DISPATCH hooks: the seam that can answer a request
 * without sending it (the image-generation wire dispatch). Kept beside the
 * header registry, but deliberately separate — a dispatch hook must run for
 * every request regardless of which routes the header index matches, and its
 * lifecycle is independent of header entries.
 */
const DISPATCH_REGISTRY = Symbol.for('dsh-model-think-level.dispatch-overrides')

/** What a dispatch hook is told about the request it may claim. */
export interface DispatchContext {
  /** The request URL, as resolved by the wrapper. */
  readonly url: string
  /** The request method, uppercased (GET when neither side named one). */
  readonly method: string
  /**
   * Lazily read the request body as text. Cached; a `Request` input is cloned
   * (the caller's stream survives), an `init.body` string is taken directly,
   * and any other shape yields undefined — the hook decides what "unreadable"
   * means (the image dispatch lets those through rather than mis-claiming).
   */
  readonly bodyText: () => Promise<string | undefined>
  /** The fetch beneath this wrapper, avoiding recursive interception. */
  readonly send: typeof globalThis.fetch
}

/** A dispatch candidate: return a Response to fully claim the request (it is never sent); undefined passes it through. */
export type DispatchHook = (context: DispatchContext) => Promise<Response | undefined>

/** The process-wide dispatch hook list. */
interface DispatchRegistry {
  readonly hooks: DispatchHook[]
}

function dispatchRegistryOf(): DispatchRegistry {
  const holder = globalThis as unknown as Record<symbol, DispatchRegistry | undefined>
  let registry = holder[DISPATCH_REGISTRY]
  if (registry === undefined) {
    registry = { hooks: [] }
    holder[DISPATCH_REGISTRY] = registry
  }
  return registry
}

/**
 * Register one dispatch hook. Order is registration order; the FIRST hook to
 * return a Response claims the request. @returns the remover (idempotent).
 */
export function registerDispatchHook(hook: DispatchHook): () => void {
  const registry = dispatchRegistryOf()
  registry.hooks.push(hook)
  return () => {
    const at = registry.hooks.indexOf(hook)
    if (at !== -1) registry.hooks.splice(at, 1)
  }
}

/** How many dispatch hooks are live (diagnostics; 0 = the seam costs nothing). */
export function dispatchHookCount(): number {
  return dispatchRegistryOf().hooks.length
}

/** The caller's request method, the way Fetch resolves it. */
function methodOf(input: RequestInfo | URL, init: RequestInit | undefined): string {
  if (init?.method !== undefined && init.method.length > 0) return init.method.toUpperCase()
  if (typeof Request !== 'undefined' && input instanceof Request) return input.method.toUpperCase()
  return 'GET'
}

/** What a key resolver is told about the request it must sign. */
export interface KeyRouteContext {
  /** The provider route whose profile matched the request URL. */
  readonly route: string
  /** The model id the request body named, when it could be read. */
  readonly model: string | undefined
}

/** Context for aggregating a provider's model listing across its keys. */
export interface ModelListingContext {
  readonly route: string
  readonly url: string
  readonly headers: Headers
  readonly keys: readonly KeyCandidate[]
  readonly signal?: AbortSignal | null
  /** The fetch below this plugin's wrapper, avoiding recursive interception. */
  readonly send: typeof globalThis.fetch
}

/** One activation's contribution to the process-wide wrapper. */
interface Entry {
  /**
   * Reads the current index. A source rather than a value because the settings
   * document is live: a route added, edited, or removed on the Models page must
   * reach the next request without a plugin reload.
   */
  index: () => HeaderIndex
  /**
   * Orders the keys this route may sign with, most-preferred first, each with
   * its secret already resolved. Absent when this activation does not route
   * keys. A live closure so a key added or re-scoped later is honoured without
   * reinstalling the wrapper.
   */
  keys?: (context: KeyRouteContext) => Promise<readonly KeyCandidate[] | undefined>
  /** Combines a GET model listing across the resolved key candidates. */
  modelListing?: (context: ModelListingContext) => Promise<Response | undefined>
}

/** The process-wide wrapper state. */
interface Registry {
  base: typeof globalThis.fetch
  wrapper: typeof globalThis.fetch
  entries: Map<symbol, Entry>
}

function registryOf(): Registry | undefined {
  const holder = globalThis as unknown as Record<symbol, Registry | undefined>
  return holder[REGISTRY]
}

/**
 * Read a request body as text without consuming the request itself.
 *
 * The body is only read when the URL alone leaves the route ambiguous, or when
 * a key resolver needs the model to pick a key — so the common single-route,
 * no-keys case still pays nothing. A `Request` is cloned (its stream must
 * survive for the real send); an `init.body` string is used directly, and any
 * other body shape (stream, FormData) yields undefined rather than being
 * disturbed.
 */
async function bodyTextOf(input: unknown, init: RequestInit | undefined): Promise<string | undefined> {
  if (typeof init?.body === 'string') return init.body
  if (typeof Request !== 'undefined' && input instanceof Request) {
    try {
      return await input.clone().text()
    } catch {
      // A body that cannot be cloned (already disturbed, or streamed) simply
      // leaves the route ambiguous and the first declarer serves.
      return undefined
    }
  }
  return undefined
}

/** Whether this matched route request is asking for its model catalogue. */
function isModelListingRequest(url: string, method: string | undefined): boolean {
  if ((method ?? 'GET').toUpperCase() !== 'GET') return false
  try {
    return new URL(url).pathname.endsWith('/models')
  } catch {
    return false
  }
}

/**
 * Whether aggregating the model listing could answer more than the plain
 * request would.
 *
 * The merge began as a multi-key feature, but a SINGLE key can also reach
 * beyond the one URL the plain GET asks: an automatic key carries the
 * cross-family addresses the provider configured (更多端点), and a pinned key
 * dials its own family's address. In both cases the catalogue the merge
 * returns is the union of addresses, while the plain request would report
 * only the route's own protocol's models — so the merge runs for one key too.
 * A lone key with no extra address keeps the ordinary path, where the
 * endpoint's own response passes through verbatim.
 */
function listingCouldExceedPlainRequest(keys: readonly KeyCandidate[]): boolean {
  if (keys.length > 1) return true
  return keys.some(candidate =>
    candidate.endpoint !== undefined ||
    (candidate.endpoints !== undefined && Object.keys(candidate.endpoints).length > 0))
}

/**
 * The caller's request headers as a mutable copy, seeded the way Fetch itself
 * resolves them: an explicit `init.headers` replaces a `Request`'s own headers,
 * and the `Request`'s are inherited only when the init names none. Seeding from
 * the wrong one would either drop the caller's headers or resurrect the ones
 * the caller replaced.
 */
function seedHeaders(input: unknown, init: RequestInit | undefined): Headers {
  if (init?.headers !== undefined && init.headers !== null) return new Headers(init.headers as HeadersInit)
  if (typeof Request !== 'undefined' && input instanceof Request) return new Headers(input.headers)
  return new Headers()
}

/**
 * The caller's request as it should leave the wrapper when this layer does NOT
 * claim it: identical to what came in, except an internal wire-dispatch marker
 * (see WIRE_DISPATCH_HEADER) is stripped. The wire seam marks the requests it
 * has already signed — including ones this layer will never match (a key
 * endpoint on another origin than the route's base URL leaves the index
 * empty) — and a marker that survives a passthrough ships an internal
 * identifier upstream. Unmarked requests come back untouched, so the plain
 * passthrough keeps the caller's exact object identity.
 */
function passthroughInit(input: RequestInfo | URL, init: RequestInit | undefined): RequestInit | undefined {
  if (init?.headers === undefined || init.headers === null) return init
  const headers = new Headers(init.headers as HeadersInit)
  if (headers.get(WIRE_DISPATCH_HEADER) !== '1') return init
  headers.delete(WIRE_DISPATCH_HEADER)
  return { ...init, headers }
}

/**
 * The UTF-8 byte length of a serialized request body, for `content-length`.
 *
 * `TextEncoder` is the only length primitive guaranteed next to both the
 * browser and the Node fetch this module wraps, so the seam does not depend on
 * `Buffer` being in scope.
 */
function textByteLength(text: string): number {
  return new TextEncoder().encode(text).byteLength
}

/**
 * The wrapper: inject the matched route's request headers, sign once with the
 * chosen key, and delegate everything else untouched.
 */
function makeWrapper(base: typeof globalThis.fetch, entries: Map<symbol, Entry>): typeof globalThis.fetch {
  return async function fetchWithProviderHeaders(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const url = requestUrlOf(input)
    if (url === undefined) return base(input, passthroughInit(input, init))
    // The dispatch seam runs BEFORE any header matching: a hook that claims
    // the request answers it without a send (the image-generation wire
    // dispatch is the user), so a claimed request never reaches the route
    // logic below. When no hook is registered this is one length check.
    const hooks = dispatchRegistryOf().hooks
    if (hooks.length > 0) {
      const context: DispatchContext = {
        url,
        method: methodOf(input, init),
        bodyText: () => bodyTextOf(input, init),
        send: base,
      }
      for (const hook of hooks) {
        let claimed: Response | undefined
        try {
          claimed = await hook(context)
        } catch {
          // A throwing hook must not take the request down: it simply does
          // not claim anything.
          claimed = undefined
        }
        if (claimed !== undefined) return claimed
      }
    }
    // The URL (origin + endpoint path) narrows the route. Only when it leaves
    // several candidates does the request body's `model` have to decide -- so a
    // single-route deployment keeps the zero-read, zero-allocation fast path.
    let entry: Entry | undefined
    let candidates: HeaderOverride[] = []
    for (const candidate of entries.values()) {
      const found = pathCandidatesOf(candidate.index(), url)
      if (found.length > 0) {
        entry = candidate
        candidates = found
        break
      }
    }
    if (entry === undefined || candidates.length === 0) return base(input, passthroughInit(input, init))

    const keyed = entry.keys !== undefined
    // The body model is needed to disambiguate sibling routes AND to pick a key.
    let model: string | undefined
    if (candidates.length > 1 || keyed) {
      const body = await bodyTextOf(input, init)
      model = body === undefined ? undefined : modelOfJsonBody(body)
    }
    const override = candidates.length === 1 ? candidates[0] : selectOverrideFrom(candidates, model)
    if (override === undefined) return base(input, passthroughInit(input, init))

    // The route's stored request headers (static strings only). A route that
    // claims the request but declares none is a deliberate "send nothing": its
    // patch is simply empty, which is different from "no route matched".
    const patched = seedHeaders(input, init)
    let hasPatch = false
    // The client identity is applied FIRST, so the route's own stored headers
    // below still win: an operator who wants a different user-agent than the
    // preset ships can override that single value by hand.
    if (override.camouflage !== undefined && applyCamouflageHeaders(patched, override.camouflage)) {
      hasPatch = true
    }
    if (override.hasHeaders) {
      for (const [name, value] of Object.entries(override.headers)) {
        // The index already filters invalid entries. Keep the seam defensive for
        // a live source supplied by another caller or a stale settings snapshot.
        try {
          patched.set(name, value)
          hasPatch = true
        } catch {
          // A malformed stored pair must not prevent the remaining headers or
          // the underlying request from being sent.
        }
      }
    }

    // A Claude identity also has to look like Claude Code in the Messages body:
    // the gate parses the system block and `metadata.user_id`, neither of which
    // any header can carry. The transform is pure JSON-in/JSON-out and bails on
    // anything it cannot parse, so a body it does not understand is sent
    // untouched rather than mangled. Codex needs headers only.
    let camouflageBody: string | undefined
    if (override.camouflage === 'claude') {
      const text = await bodyTextOf(input, init)
      if (text !== undefined) {
        camouflageBody = patchCamouflageBody(text, 'claude', url)
        if (camouflageBody !== undefined) hasPatch = true
      }
    }

    /**
     * Send one attempt, optionally re-signed with `keyValue`. A fresh `Headers`
     * is built per attempt so a rejected attempt's header tweaks never leak into
     * the retry, and a `Request` input is cloned so its body survives every
     * attempt (the first failed send consumed the clone, not the caller's
     * request).
     */
    const attempt = (keyValue: string | undefined, body: string | undefined = camouflageBody): Promise<Response> => {
      const headers = new Headers(patched)
      if (keyValue !== undefined) applyKeyToHeaders(headers, keyValue)
      if (body !== undefined) {
        // The patched document replaces the caller's own, so the length header
        // has to follow it or the server reads a truncated body.
        headers.set('content-length', String(textByteLength(body)))
        if (typeof Request !== 'undefined' && input instanceof Request) {
          try {
            return base(new Request(input.clone(), { ...init, body, headers }), { ...init, body, headers })
          } catch {
            // A Request body that cannot be reconstructed keeps its own copy;
            // the identity headers above are still applied.
          }
        } else {
          return base(input, { ...init, body, headers })
        }
      }
      if (typeof Request !== 'undefined' && input instanceof Request) {
        return base(new Request(input.clone(), { headers }), { ...init, headers })
      }
      return base(input, { ...init, headers })
    }

    // A request the wire seam (headers-pi-ai) already dispatched: it chose the
    // key, the wire and the endpoint (see
    // WIRE_DISPATCH_HEADER). Strip the marker, send exactly once with the
    // signature already on the headers. The marker is
    // stripped from a COPY either way: a route that declares no headers of its
    // own (the common shape) has `hasPatch === false`, and returning the
    // original input/init here would ship the internal marker upstream.
    if (patched.get(WIRE_DISPATCH_HEADER) === '1') {
      patched.delete(WIRE_DISPATCH_HEADER)
      return attempt(undefined)
    }

    // The ordered keys that may sign this request. Empty when this activation
    // does not route keys, in which case the request is sent exactly once with
    // only the header patch (preserving the original object identity when there
    // is no patch at all).
    const resolved = keyed ? await entry.keys!({ route: override.route, model }) : []
    const keyCandidates: readonly KeyCandidate[] = resolved ?? []

    const method = init?.method ?? (typeof Request !== 'undefined' && input instanceof Request ? input.method : undefined)
    const listingRequest = isModelListingRequest(url, method)
    if (listingRequest && keyed) {
      // The create/edit form may be trying a new key against an address an
      // existing route already uses. Its explicit signature belongs to this
      // listing; replacing it with saved keys would test the wrong credential.
      const supplied = seedHeaders(input, init)
      const authNames = ['authorization', 'x-api-key', 'x-goog-api-key'] as const
      const suppliedKeys = authNames.map(name => {
        const value = supplied.get(name)
        return name === 'authorization' ? value?.replace(/^Bearer\s+/i, '').trim() : value?.trim()
      }).filter((value): value is string => value !== undefined && value.length > 0)
      if (suppliedKeys.some(value => !keyCandidates.some(candidate => candidate.value === value))) {
        for (const name of authNames) {
          const value = supplied.get(name)
          if (value === null) patched.delete(name)
          else patched.set(name, value)
        }
        return attempt(undefined)
      }
    }

    if (keyed && resolved !== undefined && keyCandidates.length === 0) {
      throw new Error(`No enabled API key with a stored value for route "${override.route}"`)
    }

    if (entry.modelListing !== undefined && listingRequest && listingCouldExceedPlainRequest(keyCandidates)) {
      const signal = init?.signal ?? (typeof Request !== 'undefined' && input instanceof Request ? input.signal : undefined)
      try {
        const listing = await entry.modelListing({
          route: override.route,
          url,
          headers: new Headers(patched),
          keys: keyCandidates,
          ...(signal === undefined ? {} : { signal }),
          send: base,
        })
        if (listing !== undefined) return listing
      } catch {
        // Aggregation is an enrichment: the ordinary request path remains the
        // fallback when no aggregate listing can be produced.
      }
    }

    if (!hasPatch && keyCandidates.length === 0) {
      return base(input, passthroughInit(input, init))
    }

    return attempt(keyCandidates[0]?.value)
  }
}

/** Handle one activation keeps; `dispose` is idempotent. */
export interface HeaderOverlayHandle {
  /** Remove this activation's entry, restoring the original fetch when it was the last. */
  dispose(): void
}

/** Handle for tests and the caller to swap the index a live activation reads. */
export interface HeaderOverlay extends HeaderOverlayHandle {
  /** Whether this activation's entry is still installed. */
  readonly active: boolean
}

/** A mutable index source an activation reads on every request. */
export interface OverlaySource {
  /** The live header index this activation contributes. */
  current: HeaderIndex
  /**
   * undefined means this route has no key configuration; [] is a managed
   * empty pool and must never reuse the original signature.
   * Optional live key resolver. When present, each request to a matched route
   * is signed once with the first returned key. Read as
   * a live property so an activation can begin routing keys after install.
   */
  keys?: (context: KeyRouteContext) => Promise<readonly KeyCandidate[] | undefined>
  /** Combines a GET model listing across the resolved key candidates. */
  modelListing?: (context: ModelListingContext) => Promise<Response | undefined>
}

/**
 * Install (or join) the process-wide header wrapper.
 * @param source - the live index (and optional key resolver) this activation contributes.
 * @returns a handle whose `dispose` removes exactly this activation.
 */
export function installHeaderOverlay(source: OverlaySource): HeaderOverlay {
  const holder = globalThis as unknown as Record<symbol, Registry | undefined>
  let registry = holder[REGISTRY]
  const token = Symbol('bre-header-overlay')
  if (registry === undefined) {
    const base = globalThis.fetch
    const entries = new Map<symbol, Entry>()
    const wrapper = makeWrapper(base, entries)
    registry = { base, wrapper, entries }
    holder[REGISTRY] = registry
    globalThis.fetch = wrapper
  }
  registry.entries.set(token, {
    index: () => source.current,
    // Delegate through the live source property so a resolver attached after
    // install is honoured, and its internal data stays current.
    keys: source.keys === undefined ? undefined : context => source.keys!(context),
    modelListing: source.modelListing === undefined ? undefined : context => source.modelListing!(context),
  })
  const owned = registry
  return {
    get active(): boolean {
      return owned.entries.has(token)
    },
    dispose(): void {
      owned.entries.delete(token)
      if (owned.entries.size > 0) return
      // Last one out restores the ORIGINAL function, and only when this
      // wrapper still holds the global: a later installer's wrapper must not be
      // clobbered by our teardown.
      if (globalThis.fetch === owned.wrapper) globalThis.fetch = owned.base
      if (holder[REGISTRY] === owned) delete holder[REGISTRY]
    },
  }
}

/** Whether this plugin's wrapper currently owns the global fetch (diagnostics). */
export function headerOverlayInstalled(): boolean {
  const registry = registryOf()
  return registry !== undefined && globalThis.fetch === registry.wrapper
}

/**
 * The fetch beneath this plugin's wrapper.
 *
 * Used by callers that compose their OWN credential for a request — the model
 * probe and the per-key discovery pass build the auth header from a specific
 * reference, so letting the wrapper re-sign them with the route's FIRST key
 * would probe the wrong credential. Reaching for the function under the wrapper
 * keeps their composed headers exactly as built, while still honouring any
 * wrapper some other plugin installed first. When this plugin's wrapper is not
 * the live global (nothing to bypass), the live fetch is returned unchanged.
 */
export function headerOverlayBypass(): typeof globalThis.fetch {
  const registry = registryOf()
  if (registry !== undefined && globalThis.fetch === registry.wrapper) return registry.base
  return globalThis.fetch
}

/** The empty index, re-exported so callers building one need a single import. */
export { emptyIndex }
