import { isRecord } from './shared.js'
import { isSendableHeader } from './headers-core.js'

export const ANTHROPIC_VERSION = '2023-06-01'

export const ANTHROPIC_MODEL_LIMIT = 1000

export const MAX_RESPONSE_BYTES = 4 * 1024 * 1024

export const LISTABLE_PROTOCOLS: ReadonlySet<string> = new Set([
  'anthropic-messages',
  'openai-completions',
  'openai-responses',
])

/**
 * A URL safe to echo in responses: a baseURL may carry userinfo (https://user:pass@host) or a key
 * in its query (?api_key=… — a common relay spelling), and failure messages must never repeat
 * either. The path is what identifies the probe; credentials live in the userinfo and the query,
 * both of which are dropped, along with the fragment. A string that is not a parseable URL is
 * replaced with a placeholder — echoing the raw input back would defeat the whole point (the
 * opaque `user:pass@host` spelling parses as a non-special scheme whose userinfo setters are
 * no-ops).
 */
export function displayUrl(raw: string): string {
  try {
    const url = new URL(raw)
    url.username = ''
    url.password = ''
    url.search = ''
    url.hash = ''
    // A non-special scheme ('user:pass@host' parses as scheme 'user' with an
    // opaque path and NO host) keeps its credentials in the path text, where
    // the setters above are no-ops: refuse to echo such a string at all.
    if (!url.username && !url.password && url.host === '' && /^[^\s@/]+:[^\s@]+@/.test(raw)) {
      return '[unparseable URL]'
    }
    return url.toString()
  } catch {
    return '[unparseable URL]'
  }
}

export function redactUrlSecrets(text: string): string {
  return text.replace(
    /([a-z][a-z0-9+.-]*:\/\/)?([^\s'"@/]+):([^\s'"@]+)@/gi,
    (match, scheme: string | undefined) => (scheme === undefined ? '[redacted]@' : `${scheme}[redacted]@`),
  )
}

export function probeListingUrl(baseURL: string, api: string): string {
  const base = baseURL.replace(/\/+$/, '')
  if (api !== 'anthropic-messages') return `${base}/models`
  const root = base.endsWith('/v1') ? base.slice(0, -3) : base
  return `${root}/v1/models?limit=${String(ANTHROPIC_MODEL_LIMIT)}`
}

export function anthropicRequestBaseUrl(baseURL: string): string {
  const base = baseURL.replace(/\/+$/, '')
  return base.endsWith('/v1') ? base.slice(0, -3) : base
}

/**
 * Compose the raw-models probe request's headers, mirroring the discipline of the harness's own
 * model discovery: the provider profile's configured request headers form the base
 * (deployment-owned credentials like `x-api-key` ride along), `accept` is always JSON, and a
 * resolved credential's Bearer overwrites a profile `authorization` — which survives only when no
 * credential resolves (a route may authenticate through its configured headers alone). Anthropic
 * Messages answers through `x-api-key` plus a fixed `anthropic-version`, and its Bearer arm is
 * never used (a profile `authorization` survives untouched there, exactly as the official
 * discovery leaves it). Entries Fetch would refuse are dropped rather than failing the probe.
 * Harness attribution headers are deliberately not sent — this is a same-origin diagnostic, not a
 * harness request. on older documents).
 */
export function composeProbeHeaders(
  profileHeaders: unknown,
  apiKey: string | undefined,
  api: string,
): Record<string, string> {
  const headers = new Headers()
  if (isRecord(profileHeaders)) {
    for (const [name, value] of Object.entries(profileHeaders)) {
      if (typeof value !== 'string') continue
      // The same wire-forbidden rule the header overlay applies: a configured
      // `transfer-encoding` must be dropped here too, or the probe dies on it.
      if (!isSendableHeader(name, value)) continue
      try {
        headers.set(name, value)
      } catch {
        // Unrepresentable as a Fetch header: skip the entry, keep probing.
      }
    }
  }
  headers.set('accept', 'application/json')
  if (api === 'anthropic-messages') {
    headers.set('anthropic-version', ANTHROPIC_VERSION)
    if (apiKey !== undefined) headers.set('x-api-key', apiKey)
  } else if (apiKey !== undefined) {
    headers.set('authorization', `Bearer ${apiKey}`)
  }
  return Object.fromEntries(headers.entries())
}

export async function readBounded(response: Response, url: string): Promise<string> {
  const declared = Number(response.headers.get('content-length') ?? Number.NaN)
  if (Number.isFinite(declared) && declared > MAX_RESPONSE_BYTES) {
    await response.body?.cancel()
    throw new Error(`${displayUrl(url)} overshoots the ${MAX_RESPONSE_BYTES}-byte listing ceiling`)
  }
  if (response.body === null) return ''
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > MAX_RESPONSE_BYTES) throw new Error(`${displayUrl(url)} overshoots the ${MAX_RESPONSE_BYTES}-byte listing ceiling`)
      chunks.push(value)
    }
  } finally {
    await reader.cancel().catch(() => {
      // Cancel after a drained read, or after this function walked away from
      // an oversized one, is cleanup; the reply is already decided either way.
    })
  }
  const body = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    body.set(chunk, offset)
    offset += chunk.byteLength
  }
  return new TextDecoder().decode(body)
}

/**
 * Normalize a supported listing reply into one entry array, mirroring the official parser: the
 * standard `data` array takes precedence; the enriched `models` map uses each property key as the
 * endpoint-facing id (the nested `id` only falls back for an empty key — gateways may put a
 * canonical identity there instead of the alias they accept on requests). Only object-valued
 * entries are models, and entries without a usable id are dropped. Returns undefined when the
 * listing names none of these shapes.
 */
export function listingEntries(body: unknown): Record<string, unknown>[] | undefined {
  const listing = isRecord(body) ? body : {}
  const data = listing['data']
  if (Array.isArray(data)) return data.filter(isRecord)
  const models = listing['models']
  if (isRecord(models)) {
    return Object.entries(models)
      .filter(([, raw]) => isRecord(raw))
      .map(([key, raw]) => {
        // The map key is the endpoint-facing id, but an EMPTY key falls back
        // to the entry's own id exactly as the official parser's
        // label(key, entry.id) does — gateways may put the canonical identity
        // there instead of the alias they accept on requests.
        const entry = raw as Record<string, unknown>
        const ownId = typeof entry['id'] === 'string' && entry['id'].length > 0 ? entry['id'] : ''
        return { ...entry, id: key.length > 0 ? key : ownId }
      })
      .filter(entry => typeof entry['id'] === 'string' && entry['id'].length > 0)
  }
  return undefined
}

export interface ListedModel {
  id: string
  name?: string
  contextWindow?: number
  maxTokens?: number
  inputModalities?: string[]
}

function label(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed.length === 0 ? undefined : trimmed
}

function capacity(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : undefined
}

function capacities(entry: Record<string, unknown>, keys: readonly string[]): number | undefined {
  const limit = isRecord(entry['limit']) ? entry['limit'] : undefined
  const top = isRecord(entry['top_provider']) ? entry['top_provider'] : undefined
  for (const key of keys) {
    const direct = capacity(entry[key])
    if (direct !== undefined) return direct
  }
  const tokenWindow = capacity(limit?.['context'])
  if (tokenWindow !== undefined) return tokenWindow
  return capacity(top?.['max_completion_tokens'])
}

const CONTEXT_WINDOW_KEYS = ['contextWindow', 'context_window', 'context_length', 'max_input_tokens', 'inputTokenLimit'] as const

const MAX_TOKENS_KEYS = ['maxOutputTokens', 'max_output_tokens', 'maxTokens', 'max_tokens', 'outputTokenLimit'] as const

/**
 * This is the mirror of the official `readListing`, extended with the idle metadata the Models
 * page can adopt: a name/display label, a context window, an output ceiling, and input modalities
 * when the endpoint names them. Ids are trimmed and de-duplicated because the merged discovery
 * appends one endpoint's list to another's, and a duplicate row would render twice in the picker.
 */
export function modelsFromListing(body: unknown): ListedModel[] | undefined {
  const entries = listingEntries(body)
  if (entries === undefined) return undefined
  const out: ListedModel[] = []
  const seen = new Set<string>()
  for (const entry of entries) {
    const id = label(entry['id'])
    if (id === undefined || seen.has(id)) continue
    seen.add(id)
    const model: ListedModel = { id }
    const name = label(entry['name']) ?? label(entry['display_name']) ?? label(entry['displayName'])
    if (name !== undefined) model.name = name
    const contextWindow = capacities(entry, CONTEXT_WINDOW_KEYS)
    if (contextWindow !== undefined) model.contextWindow = contextWindow
    const maxTokens = capacities(entry, MAX_TOKENS_KEYS)
    if (maxTokens !== undefined) model.maxTokens = maxTokens
    const input = entry['input']
    if (Array.isArray(input)) {
      const modalities = [...new Set(input.filter((item): item is string => typeof item === 'string' && item.length > 0))]
      if (modalities.length > 0) model.inputModalities = modalities
    }
    out.push(model)
  }
  return out
}
