/**
 * The create-provider card's API-key list: the SAME card list the edit card runs ({@link
 * KeyManager}), over a DRAFT store instead of the host's. The route plumbing mirrors the card's
 * 高级配置 pane (`create-card-pane`) exactly, because it solves the same problem against the same
 * field: the id belongs to the official form's React state, so the DOM input event is the only
 * notice this pane gets, the read is by label, and a retyped id MOVES the held list (the old key
 * never comes back — the user is declaring the provider they ended up naming).
 */

import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { Translate } from '@deepseek-ai/dsh-client-ui-slots'
import { KeyManager } from '../KeyManager.js'
import { describeNamespace, routeIsDeclared } from '../ops.js'
import type { RemoteApi } from '../types.js'
import { readRoute, routeScopeOf } from './create-card-pane.js'
import {
  beginKeysRouteBaseline,
  createDraftKeyClient,
  failKeysRouteBaseline,
  markKeysRouteBaseline,
  releaseKeys,
  stageKeys,
  withdrawKeys,
  type DraftKeyStore,
  type StagedKeysState,
  type StagedKeyDraft,
} from './staged-keys.js'

export interface CreateKeysPaneProps {
  host: { readonly current: HTMLDivElement | null }
  store: DraftKeyStore
  api: RemoteApi
  t: Translate
  routeIdLabels: () => readonly string[]
  staged: StagedKeysState
  onChange?: (drafts: readonly StagedKeyDraft[]) => void
}

export function CreateKeysPane({ host, store, api, t, routeIdLabels, staged, onChange }: CreateKeysPaneProps): ReactNode {
  const [route, setRoute] = useState<string>(() => readRoute(host.current, routeIdLabels))
  const routeRef = useRef(route)
  const asking = useRef<Set<string>>(new Set())
  const heldNotice = useRef(false)

  const client = useMemo(
    () =>
      createDraftKeyClient(store, {
        t,
        onChange: (drafts): void => {
          onChange?.(drafts)
          const current = routeRef.current
          if (current.length === 0) {
            // The one pane-side state that would otherwise end in silence:
            // keys added while the id field is still empty have no route to be
            // filed under, so the drain never hears about them. Said once per
            // mount, exactly the way the headers pane says it.
            if (!heldNotice.current && drafts.length > 0) {
              heldNotice.current = true
              console.info('[bre] deferred api keys: holding the list until the provider id is typed')
            }
            return
          }
          stageKeys(staged, current, drafts)
        },
      }),
    [onChange, staged, store, t],
  )

  // The id field belongs to the official form's React state, so the DOM event
  // it commits is the only notice this pane gets (see create-card-pane).
  useEffect(() => {
    const scope = routeScopeOf(host.current)
    if (scope === null) return
    const onInput = (): void => { setRoute(readRoute(host.current, routeIdLabels)) }
    scope.addEventListener('input', onInput, true)
    return () => { scope.removeEventListener('input', onInput, true) }
  }, [host, routeIdLabels])

  // The baseline has to be known BEFORE the card's 保存 can declare the route
  // (see staged-keys): asked on every route this pane sees.
  useEffect(() => {
    if (route.length > 0) askKeysBaseline(api, staged, route, asking.current)
  }, [api, staged, route])

  // A retyped id moves the drafts: the old key never comes back, and the new
  // key starts out holding what the store already has.
  useEffect(() => {
    const previous = routeRef.current
    if (previous !== route) {
      withdrawKeys(staged, previous)
      routeRef.current = route
    }
    if (store.drafts.length > 0 && route.length > 0) stageKeys(staged, route, store.drafts)
  }, [route, staged, store])

  // Leaving the DOM cannot tell a create that landed from a card that was
  // abandoned, so the drafts are RELEASED: they are written as soon as their
  // route appears, and retired once the grace window says it never will.
  useEffect(() => () => { releaseKeys(staged, routeRef.current) }, [staged])

  return <KeyManager route={route} t={t} client={client} draft />
}

/**
 * Ask the settings document whether `route` was already declared, and record the answer on the
 * session's ledger (see staged-keys). Mirrors the headers pane's own ask: a route already answered
 * for is never asked twice, and a read that fails leaves the route unanswered.
 */
function askKeysBaseline(
  api: RemoteApi,
  staged: StagedKeysState,
  route: string,
  asking: Set<string>,
): void {
  if (asking.has(route) || !beginKeysRouteBaseline(staged, route)) return
  asking.add(route)
  void (async () => {
    try {
      const join = await describeNamespace(api)
      markKeysRouteBaseline(staged, route, routeIsDeclared(join.namespace, route))
    } catch (error) {
      failKeysRouteBaseline(staged, route)
      console.warn('[bre] deferred api keys: could not read the settings document for this route:', error)
    }
  })()
}
