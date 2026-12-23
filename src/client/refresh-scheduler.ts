export interface RefreshScheduler {
  schedule: () => void
  dispose: () => void
}

export function createRefreshScheduler(
  refresh: () => void,
  minIntervalMs: number,
): RefreshScheduler {
  let scheduled = false
  let lastRun = 0
  let closed = false
  let timer: ReturnType<typeof setTimeout> | undefined

  return {
    schedule: (): void => {
      if (closed || scheduled) return
      scheduled = true
      const delay = Math.max(0, minIntervalMs - (Date.now() - lastRun))
      timer = setTimeout(() => {
        timer = undefined
        scheduled = false
        lastRun = Date.now()
        if (!closed) refresh()
      }, delay)
    },
    dispose: (): void => {
      closed = true
      if (timer !== undefined) clearTimeout(timer)
      timer = undefined
      scheduled = false
    },
  }
}
