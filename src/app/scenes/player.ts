type SceneKind = 'image' | 'pdf' | 'payload'
type Renderer = {
  render(progress: number, seconds: number, x: number, y: number): void
  destroy(): void
}
export function mountBannerScene(host: HTMLElement, kind: SceneKind) {
  const motion = matchMedia('(prefers-reduced-motion: reduce)')
  let renderer: Renderer | undefined
  let loading: AbortController | undefined
  let visible = false
  let playing = !motion.matches
  let progress = .34
  let direction = 1
  let seconds = 0
  let previous = 0
  let frame = 0
  let pointerX = 0
  let pointerY = 0

  function draw() {
    renderer?.render(progress, seconds, pointerX, pointerY)
  }

  function tick(now: number) {
    frame = 0
    if (!renderer || !playing || !visible || document.hidden) return
    if (previous === 0 || now - previous >= 1000 / 32) {
      const delta = previous ? Math.min((now - previous) / 1000, .09) : 0
      previous = now
      seconds += delta
      progress = Math.min(1, Math.max(0, progress + direction * delta / 15))
      if (progress === 1) direction = -1
      if (progress === 0) direction = 1
      draw()
    }
    frame = requestAnimationFrame(tick)
  }

  function schedule() {
    cancelAnimationFrame(frame)
    previous = 0
    frame = 0
    if (renderer && host.clientWidth && host.clientHeight && !document.hidden) {
      draw()
      if (visible && playing) frame = requestAnimationFrame(tick)
    }
  }

  function unload() {
    cancelAnimationFrame(frame)
    frame = 0
    loading?.abort()
    loading = undefined
    renderer?.destroy()
    renderer = undefined
    host.replaceChildren()
  }

  async function load() {
    if (loading || !host.clientWidth || !host.clientHeight || document.hidden) return
    const active = new AbortController()
    loading = active
    const surface = document.createElement('div')
    surface.className = 'scene-surface'
    host.replaceChildren(surface)
    try {
      let next: Renderer
      if (kind === 'image') {
        const { createImageScene } = await import('./image-scene')
        if (active.signal.aborted) return
        next = await createImageScene(surface, active.signal)
      } else {
        const { createTextScene } = await import('./text-scenes')
        if (active.signal.aborted) return
        next = createTextScene(surface, kind, active.signal)
      }
      if (active.signal.aborted) { next.destroy(); return }
      renderer = next
      schedule()
    } catch {
      if (!active.signal.aborted) {
        surface.textContent = 'Interactive preview unavailable.'
        surface.classList.add('scene-unavailable')
      }
    }
  }

  function observeVisibility() {
    if (document.hidden || !host.clientWidth || !host.clientHeight) {
      unload()
      return
    }
    // Keep a still frame in each banner when scrolling. Hidden workspaces
    // release their textures and GPU device when their layout disappears.
    if (renderer) schedule()
    else void load()
  }

  new IntersectionObserver(entries => {
    visible = entries[entries.length - 1].isIntersecting
    observeVisibility()
  }).observe(host)
  new ResizeObserver(observeVisibility).observe(host)
  document.addEventListener('visibilitychange', observeVisibility)
  motion.addEventListener('change', () => {
    playing = !motion.matches
    pointerX = 0
    pointerY = 0
    schedule()
  })
  host.onpointermove = event => {
    if (motion.matches || event.pointerType === 'touch') return
    const bounds = host.getBoundingClientRect()
    pointerX = 2 * (event.clientX - bounds.left) / bounds.width - 1
    pointerY = 2 * (event.clientY - bounds.top) / bounds.height - 1
    if (!playing && visible) draw()
  }
  host.onpointerleave = () => {
    pointerX = 0
    pointerY = 0
    if (!playing && visible) draw()
  }
}
