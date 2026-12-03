/** Count visible playback time. The caller's signal still cancels a paused sequence. */
export function visibleTimeline(duration: number, signal: AbortSignal, draw: (progress: number) => void) {
  return new Promise<void>((resolve, reject) => {
    let elapsed = 0
    let visibleSince = performance.now()
    let frame = 0
    let running = !document.hidden

    function stop() {
      cancelAnimationFrame(frame)
      document.removeEventListener('visibilitychange', visibility)
      signal.removeEventListener('abort', abort)
    }
    function abort() {
      stop()
      reject(signal.reason ?? new DOMException('Operation cancelled.', 'AbortError'))
    }
    function tick(now: number) {
      try {
        if (document.hidden) {
          visibility()
          return
        }
        const progress = Math.min(1, Math.max(0, (elapsed + now - visibleSince) / duration))
        draw(progress)
        if (signal.aborted) {
          abort()
          return
        }
        if (progress < 1) frame = requestAnimationFrame(tick)
        else {
          stop()
          resolve()
        }
      } catch (error) {
        stop()
        reject(error)
      }
    }
    function visibility() {
      const now = performance.now()
      if (document.hidden && running) {
        elapsed += now - visibleSince
        running = false
        cancelAnimationFrame(frame)
      } else if (!document.hidden && !running) {
        running = true
        visibleSince = now
        frame = requestAnimationFrame(tick)
      }
    }
    if (signal.aborted) {
      abort()
      return
    }
    document.addEventListener('visibilitychange', visibility)
    signal.addEventListener('abort', abort, { once: true })
    if (running) tick(visibleSince)
  })
}
