import type { Translate } from '@deepseek-ai/dsh-client-ui-slots'
import { PLUGIN_ID } from '../../constants.js'
import { SliderToggle } from '../SliderToggle.js'
import type { ClientContext, SlotRegistrarFace } from '../types.js'

export function registerSliderToggleSlot(ctx: ClientContext, t: Translate): () => void {
  const host = ctx as unknown as { slots?: SlotRegistrarFace }
  // `register` hands back the remover for its seat; the `inject` seam is where
  // the official registrar binds it to the calling scope. Wire whatever comes
  // back so a plugin disable / HMR leaves no seat (and no stale component)
  // behind instead of dropping the disposer on the floor.
  const injected = host.slots?.inject('settings.models.footer', () => {
    host.slots?.register({
      name: 'settings.models.footer',
      id: PLUGIN_ID + '-slider-toggle',
      order: 15,
      inject: () => ({ t }),
    }, SliderToggle)
  })
  return typeof injected === 'function' ? injected as () => void : () => {}
}
