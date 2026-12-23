import type { ReactNode } from 'react'
import { CamouflageEditor, useCamouflage } from './CamouflageEditor.js'
import { HeadersEditor } from './HeadersEditor.js'
import type { RemoteApi } from './types.js'

export interface AdvancedPaneProps {
  route: string
  api: RemoteApi
  t: (key: string, params?: Record<string, string | number>) => string
  onDismiss?: () => void
}

export function AdvancedPane({ route, api, t, onDismiss }: AdvancedPaneProps): ReactNode {
  const camouflage = useCamouflage(route, t)
  return (
    <HeadersEditor
      route={route}
      api={api}
      t={t}
      onDismiss={onDismiss}
      extras={(
        <CamouflageEditor
          t={t}
          value={camouflage.value}
          installed={camouflage.installed}
          disabled={camouflage.loading}
          onChange={camouflage.setValue}
        />
      )}
      onCommitExtras={async () => {
        await camouflage.commit()
      }}
      onResetExtras={() => {
        camouflage.reset()
      }}
    />
  )
}
