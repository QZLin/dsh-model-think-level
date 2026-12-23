/**
 * The official inputs accept plain digits, but users write `1M` and `128K` — the catalogue itself
 * shows those spellings — so one parser owns both the user's shorthand and the grouped digit
 * string the form holds. The display side always groups the plain number: the value that reaches
 * the official form is `1048576`, not `1M`, because that form's own parser only knows digits and
 * its Save is what persists.
 */

const COUNT = new Intl.NumberFormat('en-US')

const CAPACITY_PATTERN = /^(\d+(?:\.\d+)?)([kmbt])?$/i

const SCALES: Record<string, number> = { k: 1_000, m: 1_000_000, b: 1_000_000_000, t: 1_000_000_000_000 }

export function parseCapacity(text: string): number | undefined {
  const cleaned = text.replace(/[,_\s]/g, '')
  if (cleaned === '') return undefined
  const match = CAPACITY_PATTERN.exec(cleaned)
  if (match === null) return undefined
  const scale = match[2] === undefined ? 1 : SCALES[match[2].toLowerCase()]
  const value = Math.round(Number(match[1]) * scale)
  return Number.isFinite(value) && value > 0 ? value : undefined
}

export function capacityText(value: number | undefined): string {
  return value === undefined ? '' : COUNT.format(value)
}

export function capacityShort(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value) || value <= 0) return ''
  const K = 1024
  const M = K * 1024
  const B = M * 1024
  const T = B * 1024
  const trim = (n: number): string => {
    if (Number.isInteger(n)) return String(n)
    // A quotient that rounds onto the whole number (999999 → 1000K) must not
    // grow a trailing ".0": catalogues spell those without one.
    return n.toFixed(1).replace(/\.0$/, '')
  }
  const units = [
    { floor: 1e12, binary: T, decimal: 1e12, suffix: 'T' },
    { floor: 1e9, binary: B, decimal: 1e9, suffix: 'B' },
    { floor: 1e6, binary: M, decimal: 1e6, suffix: 'M' },
    { floor: 1e3, binary: K, decimal: 1e3, suffix: 'K' },
  ]
  for (const unit of units) {
    if (value < unit.floor) continue
    if (value % unit.binary === 0) return `${value / unit.binary}${unit.suffix}`
    if (value % unit.decimal === 0) return `${value / unit.decimal}${unit.suffix}`
    // Neither family divides: spell the one-decimal quotient that lands
    // closest to the real number, so 1,572,864 (1.5 binary M) reads 1.5M
    // while 1,500,000,000 (1.5 decimal B) reads 1.5B.
    const round1 = (x: number): number => Math.round(x * 10) / 10
    const bq = value / unit.binary
    const dq = value / unit.decimal
    const binaryError = Math.abs(value - round1(bq) * unit.binary)
    const decimalError = Math.abs(value - round1(dq) * unit.decimal)
    return binaryError <= decimalError
      ? `${trim(bq)}${unit.suffix}`
      : `${trim(dq)}${unit.suffix}`
  }
  return String(value)
}
