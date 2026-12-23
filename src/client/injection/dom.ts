/** setAttribute only when the value would change. */
export function setAttr(el: Element, name: string, value: string): void {
  if (el.getAttribute(name) !== value) el.setAttribute(name, value)
}

export function setHidden(el: HTMLElement | undefined, hidden: boolean): void {
  if (el !== undefined && el.hidden !== hidden) el.hidden = hidden
}

/**
 * Class writes compare first, like {@link setAttr}. `classList.add` is a no-op for a token it
 * already holds in a spec-conforming engine, but it is not one in jsdom — and this helper's
 * promise ("a settled page writes nothing") has to hold in both, since a write here feeds the same
 * scan.
 */
export function setClass(el: HTMLElement, name: string, on: boolean): void {
  if (el.classList.contains(name) === on) return
  if (on) el.classList.add(name)
  else el.classList.remove(name)
}

/** Write text only when it differs, for the same reason as {@link setAttr}. */
export function setText(el: HTMLElement | undefined, text: string): void {
  if (el !== undefined && el.textContent !== text) el.textContent = text
}
