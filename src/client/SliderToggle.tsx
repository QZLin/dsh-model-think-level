import { createElement, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import { setSliderEnabled, sliderEnabled, subscribeSliderEnabled } from './slider-pref.js'

export interface SliderToggleProps {
  t: (key: string, params?: Record<string, string | number>) => string
}

export function SliderToggle(props: SliderToggleProps): ReactNode {
  const { t } = props
  const enabled = useSyncExternalStore(subscribeSliderEnabled, sliderEnabled)
  const toggle = (): void => { setSliderEnabled(!enabled) }
  return createElement(
    'div',
    { className: 'bre-slider-setting' },
    createElement('div', { className: 'bre-slider-setting-row' },
      createElement('div', { className: 'bre-slider-setting-copy' },
        createElement('div', { className: 'bre-slider-setting-title' }, t('sliderToggleTitle')),
        createElement('div', { className: 'bre-slider-setting-description' }, t('sliderToggleDescription')),
      ),
      createElement('div', { className: 'bre-slider-setting-control' },
        createElement('span', { className: 'bre-slider-setting-state' }, enabled ? t('settingOn') : t('settingOff')),
        createElement('button', {
          type: 'button',
          role: 'switch',
          'aria-label': t('sliderToggleAria'),
          'aria-checked': enabled,
          className: 'bre-slider-setting-switch' + (enabled ? ' is-on' : ''),
          onClick: toggle,
        }, createElement('span', { className: 'bre-slider-setting-switch-knob', 'aria-hidden': true })),
      ),
    ),
  )
}
