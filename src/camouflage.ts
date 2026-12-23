import { randomUUID } from 'node:crypto'

export type CamouflagePreset = 'codex' | 'claude'

export const CAMOUFLAGE_PRESETS: readonly CamouflagePreset[] = ['codex', 'claude']

export function isCamouflagePreset(value: unknown): value is CamouflagePreset {
  return value === 'codex' || value === 'claude'
}

export const CAMOUFLAGE_LABEL: Readonly<Record<CamouflagePreset, string>> = {
  codex: 'Codex',
  claude: 'Claude',
}

const CLAUDE_CLI_VERSION = '2.1.251'
const CODEX_CLI_VERSION = '0.55.0'

const PROCESS_DEVICE_ID = randomUUID().replace(/-/g, '')
const PROCESS_SESSION_ID = randomUUID()
const PROCESS_CODEX_SESSION_ID = randomUUID()

export function camouflageUserAgent(preset: CamouflagePreset): string {
  return preset === 'codex'
    ? `codex_cli_rs/${CODEX_CLI_VERSION} (macOS 15.6; arm64)`
    : `claude-cli/${CLAUDE_CLI_VERSION} (external, cli)`
}

/**
 * Whether a URL speaks the Anthropic Messages wire, which is the only body shape the Claude
 * identity patches. Path matching (not the route's declared protocol) is used because a key may
 * switch the wire under a route.
 */
export function isAnthropicMessagesUrl(url: string): boolean {
  try {
    const pathname = new URL(url).pathname.replace(/\/+$/, '')
    return pathname.endsWith('/v1/messages') || pathname.endsWith('/messages')
  } catch {
    return false
  }
}

/**
 * The headers a preset adds, as a plain record. Names are lower-case because `Headers` normalises
 * them anyway and the index comparisons are name-based.
 */
export function camouflageHeaders(preset: CamouflagePreset): Record<string, string> {
  if (preset === 'codex') {
    return {
      'user-agent': camouflageUserAgent('codex'),
      originator: 'codex_cli_rs',
      'x-codex-session-id': PROCESS_CODEX_SESSION_ID,
    }
  }
  return {
    'user-agent': camouflageUserAgent('claude'),
    'x-app': 'cli',
    'anthropic-version': '2023-06-01',
    'anthropic-beta': 'claude-code-20250219',
  }
}

/**
 * Apply a preset's headers to a request. The identity's own markers are forced (a leftover
 * `user-agent` from a generic SDK is exactly what the gate rejects); `anthropic-version` is only
 * filled in when absent, because the SDK's value is the protocol's own and newer than what this
 * module could safely hard-code.
 */
export function applyCamouflageHeaders(headers: Headers, preset: CamouflagePreset): boolean {
  let changed = false
  for (const [name, value] of Object.entries(camouflageHeaders(preset))) {
    if (name === 'anthropic-version' && headers.has(name)) continue
    if (headers.get(name) === value) continue
    try {
      headers.set(name, value)
      changed = true
    } catch {
      // An illegal pair must not take the request down; the remaining markers
      // are still worth sending.
    }
  }
  return changed
}

export const CLAUDE_CODE_SYSTEM_TEXT = "You are Claude Code, Anthropic's CLI for Claude."

export function camouflageClaudeUserId(): string {
  return `user_${PROCESS_DEVICE_ID}_account_${PROCESS_DEVICE_ID}_session_${PROCESS_SESSION_ID}`
}

/**
 * The Claude patch is the minimum the Messages gate reads: the identity system block (prepended,
 * keeping the caller's own blocks intact) and a parseable `metadata.user_id`. Tools, images,
 * signatures and thinking blocks are never touched — corrupting them would break the agent loop
 * the request belongs to.
 */
export function patchCamouflageBody(text: string, preset: CamouflagePreset, url: string): string | undefined {
  if (preset !== 'claude') return undefined
  if (!isAnthropicMessagesUrl(url)) return undefined
  let body: unknown
  try {
    body = JSON.parse(text) as unknown
  } catch {
    return undefined
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return undefined
  const record = body as Record<string, unknown>
  let changed = false
  const system = record['system']
  if (Array.isArray(system)) {
    const first = system[0]
    const firstText = typeof first === 'object' && first !== null && !Array.isArray(first)
      ? (first as Record<string, unknown>)['text']
      : undefined
    if (typeof firstText !== 'string' || !firstText.startsWith('You are Claude Code')) {
      system.unshift({ type: 'text', text: CLAUDE_CODE_SYSTEM_TEXT })
      changed = true
    }
  } else if (typeof system === 'string') {
    if (!system.startsWith('You are Claude Code')) {
      record['system'] = [
        { type: 'text', text: CLAUDE_CODE_SYSTEM_TEXT },
        { type: 'text', text: system },
      ]
      changed = true
    }
  } else {
    record['system'] = [{ type: 'text', text: CLAUDE_CODE_SYSTEM_TEXT }]
    changed = true
  }
  const metadata = record['metadata']
  const existingUserId = typeof metadata === 'object' && metadata !== null && !Array.isArray(metadata)
    ? (metadata as Record<string, unknown>)['user_id']
    : undefined
  if (typeof existingUserId !== 'string' || existingUserId.length === 0) {
    record['metadata'] = {
      ...(typeof metadata === 'object' && metadata !== null && !Array.isArray(metadata) ? metadata as Record<string, unknown> : {}),
      user_id: camouflageClaudeUserId(),
    }
    changed = true
  }
  return changed ? JSON.stringify(record) : undefined
}
