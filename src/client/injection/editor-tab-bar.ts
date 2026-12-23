/**
 * The component renders STRUCTURE only: it holds no state, because the card's `data-bre-tab`
 * attribute is the source of truth for both the pane switch (pure CSS) and the selected button.
 * The pass owns the copy, the per-pane availability and `aria-selected`, so a language switch
 * relabels the bar without a re-render and a pane that is not on the card hides its own button.
 */

import { createElement } from 'react'
import type { ReactNode } from 'react'
import type { Translate } from '@deepseek-ai/dsh-client-ui-slots'
import {
  EDITOR_TABS_CLASS,
  EDITOR_TAB_BUTTON_CLASS,
  EDITOR_TAB_ID_ATTR,
  EDITOR_TAB_IDS,
  editorCardOf,
  selectEditorTab,
  type EditorTabId,
} from './editor-tabs.js'

const LABEL_KEYS: Record<EditorTabId, string> = {
  provider: 'editorTabProvider',
  models: 'editorTabModels',
  advanced: 'editorTabAdvanced',
}

export interface EditorTabBarProps {
  host: { readonly current: HTMLDivElement | null }
  t: Translate
}

export function EditorTabBar({ host, t }: EditorTabBarProps): ReactNode {
  return createElement(
    'div',
    { className: EDITOR_TABS_CLASS, role: 'tablist', 'aria-label': t('editorTabsLabel') },
    ...EDITOR_TAB_IDS.map((id) => createElement(
      'button',
      {
        key: id,
        type: 'button',
        role: 'tab',
        className: EDITOR_TAB_BUTTON_CLASS,
        [EDITOR_TAB_ID_ATTR]: id,
        onClick: (event: MouseEvent): void => {
          // The tab is this plugin's own control: the official page has no
          // click business here, and a stray handler of theirs must not see the
          // gesture that rearranges their editor.
          event.preventDefault()
          event.stopPropagation()
          const card = editorCardOf(host.current)
          if (card !== null) selectEditorTab(card, id)
        },
      },
      t(LABEL_KEYS[id]),
    )),
  )
}
