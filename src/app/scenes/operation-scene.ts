import { visibleTimeline } from './visible-timeline'

export interface OperationFrame {
  width: number
  height: number
  progress: number
  reducedMotion: boolean
}

interface OperationScene {
  duration: number
  phases: readonly { at: number; label: string }[]
  draw: (context: CanvasRenderingContext2D, frame: OperationFrame) => void
  onPhase: (label: string) => void
}

/** A one-shot illustration. Worker completion and authentication belong to the calling workspace. */
export async function playOperationScene(host: HTMLElement, scene: OperationScene, signal: AbortSignal) {
  signal.throwIfAborted()
  const canvas = document.createElement('canvas')
  canvas.setAttribute('aria-hidden', 'true')
  canvas.style.cssText = 'display:block;width:100%;height:100%'
  host.replaceChildren(canvas)
  let context: CanvasRenderingContext2D | null = null
  try {
    context = canvas.getContext('2d')
  } catch {
    // Some browsers deny canvas access. The phase readout also works on its own.
  }
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches
  const duration = reducedMotion ? Math.min(1000, scene.duration) : scene.duration
  let displayedPhase = -1
  let lastFrame = -1

  try {
    await visibleTimeline(duration, signal, elapsed => {
      const progress = reducedMotion ? (elapsed < 0.63 ? 0 : 1) : elapsed
      let phase = displayedPhase
      while (phase + 1 < scene.phases.length && progress >= scene.phases[phase + 1].at) phase++
      if (phase !== displayedPhase) {
        displayedPhase = phase
        scene.onPhase(scene.phases[phase].label)
      }
      if (!context) return
      const width = host.clientWidth
      const height = host.clientHeight
      if (!width || !height) return
      const density = Math.min(2, window.devicePixelRatio || 1, Math.sqrt(1_600_000 / (width * height)))
      const pixelsWide = Math.max(1, Math.round(width * density))
      const pixelsHigh = Math.max(1, Math.round(height * density))
      const resized = pixelsWide !== canvas.width || pixelsHigh !== canvas.height
      if (!resized && (progress === lastFrame || (progress < 1 && (progress - lastFrame) * duration < 1000 / 40))) return

      if (resized) {
        canvas.width = pixelsWide
        canvas.height = pixelsHigh
      }
      const ctx = context
      ctx.save()
      try {
        ctx.setTransform(pixelsWide / width, 0, 0, pixelsHigh / height, 0, 0)
        ctx.clearRect(0, 0, width, height)
        scene.draw(ctx, { width, height, progress, reducedMotion })
        lastFrame = progress
      } catch {
        // A visual failure must leave the local file operation and phase readout usable.
        context = null
        canvas.remove()
      } finally {
        ctx.restore()
      }
    })
  } catch (error) {
    canvas.remove()
    throw error
  }
}
