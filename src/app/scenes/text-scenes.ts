import { createDune } from './text-dune'
import { createPaper } from './text-paper'

export function createTextScene(
  host: HTMLElement, kind: 'pdf' | 'payload', signal: AbortSignal,
) {
  const canvas = document.createElement('canvas')
  canvas.dataset.scene = kind
  canvas.setAttribute('aria-hidden', 'true')
  canvas.style.cssText = 'display:block;width:100%;height:100%;pointer-events:none'
  host.append(canvas)
  const ctx = canvas.getContext('2d', { alpha: true })
  let destroyed = false
  let last: [number, number, number, number] | undefined
  const painter = kind === 'pdf' ? createPaper()
    : createDune(() => { if (last) render(...last) })

  function render(progress: number, time: number, pointerX: number, pointerY: number) {
    if (destroyed || !ctx) return
    last = [progress, time, pointerX, pointerY]
    const width = host.clientWidth, height = host.clientHeight
    if (!width || !height) return
    const dpr = Math.min(3, window.devicePixelRatio || 1)
    const w = Math.round(width * dpr), h = Math.round(height * dpr)
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w
      canvas.height = h
    }
    ctx.resetTransform()
    ctx.clearRect(0, 0, w, h)
    const scale = Math.min(width / (width < 435 ? 573 : 620), height / 320) * dpr
    ctx.setTransform(scale, 0, 0, scale, w / 2 - 314 * scale, h / 2 - 158 * scale)
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    painter.draw(ctx, Math.max(0, Math.min(1, progress)), time,
      Math.max(-1, Math.min(1, pointerX)), Math.max(-1, Math.min(1, pointerY)))
  }
  function destroy() {
    if (destroyed) return
    destroyed = true
    signal.removeEventListener('abort', destroy)
    painter.destroy()
    canvas.remove()
    canvas.width = 1
  }
  if (signal.aborted) destroy()
  else signal.addEventListener('abort', destroy, { once: true })
  return { render, destroy }
}
