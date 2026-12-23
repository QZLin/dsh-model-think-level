/**
 * This plugin never becomes part of the host's React tree: it renders its own roots into elements
 * it inserts itself. These helpers are the whole of that mechanism, plus the render-failure
 * boundary that keeps a throwing subtree from leaving an empty root behind.
 */

import { Component, createElement } from 'react'
import type { ErrorInfo, ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { createRoot, type Root } from 'react-dom/client'

export function panelRoot(): HTMLElement {
  return document.body
}

export interface ForeignMount {
  wrapper: HTMLElement
  root: Root
}

export interface MountOptions {
  sync?: boolean
}

export function mountReact(container: HTMLElement, children: ReactNode, options?: MountOptions): ForeignMount {
  const root = createRoot(container)
  if (options?.sync === true) flushSync(() => { root.render(children) })
  else root.render(children)
  return { wrapper: container, root }
}

export function unmountReact(mount: ForeignMount | undefined): void {
  if (mount === undefined) return
  mount.root.unmount()
  mount.wrapper.remove()
}

/** Render-failure boundary: surfaces the cause instead of an empty root. */
export class EffortBoundary extends Component<{ children?: ReactNode; fallbackText: string }, { error: string | null }> {
  state: { error: string | null } = { error: null }
  static getDerivedStateFromError(error: unknown): { error: string } {
    return { error: error instanceof Error ? error.message : String(error) }
  }
  override componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error('[bre] editor render failed:', error, info.componentStack)
  }
  override render(): ReactNode {
    if (this.state.error !== null) {
      return createElement(
        'div',
        { style: { color: '#c00', fontSize: '11px', whiteSpace: 'pre-wrap', padding: '6px' } },
        `${this.props.fallbackText}: ${this.state.error}`,
      )
    }
    return this.props.children
  }
}
