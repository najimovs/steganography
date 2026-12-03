import { createCanvasRenderer } from './image-fallback'
import { createGpuRenderer } from './image-gpu'
import { frameAt, particleCount, particleStride, photoWidth, photoHeight } from './image-model'

const art = import.meta.env.BASE_URL + 'art/'
const samples = { carrier: art + 'carrier.webp', secret: art + 'secret.webp' }

function makeCanvas() {
  const canvas = document.createElement('canvas')
  canvas.setAttribute('aria-hidden', 'true')
  canvas.style.cssText = 'display:block;width:100%;height:100%;pointer-events:none;background:radial-gradient(ellipse at 50% 54%,rgba(101,111,65,.10),transparent 68%);'
  return canvas
}

function printStock(warm: boolean) {
  const canvas = document.createElement('canvas')
  canvas.width = photoWidth
  canvas.height = photoHeight
  const ctx = canvas.getContext('2d')!
  const sky = ctx.createLinearGradient(0,0,0,photoHeight)
  sky.addColorStop(0, warm ? '#d7986b' : '#aab4b3')
  sky.addColorStop(1, warm ? '#884d32' : '#384647')
  ctx.fillStyle = sky
  ctx.fillRect(0,0,photoWidth,photoHeight)
  return canvas
}

function loadPhoto(canvas: HTMLCanvasElement, url: string, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) { reject(signal.reason); return }
    const image = new Image()
    function clean() { image.onload = image.onerror = null; signal.removeEventListener('abort', abort) }
    function abort() { clean(); image.removeAttribute('src'); reject(signal.reason) }
    signal.addEventListener('abort', abort, { once: true })
    image.onload = () => {
      clean()
      try {
        const scale = Math.max(canvas.width / image.naturalWidth, canvas.height / image.naturalHeight)
        const sw = canvas.width / scale, sh = canvas.height / scale
        const ctx = canvas.getContext('2d')!
        ctx.drawImage(image, (image.naturalWidth-sw)/2, (image.naturalHeight-sh)/2, sw, sh, 0, 0, canvas.width, canvas.height)
        resolve()
      } catch (error) { reject(error) }
    }
    image.onerror = () => { clean(); reject(new Error('The scene photograph could not be loaded.')) }
    image.decoding = 'async'
    image.src = url
  })
}

/** The caller owns the clock. GPU setup never blocks the first canvas frame. */
export async function createImageScene(host: HTMLElement, signal: AbortSignal) {
  signal.throwIfAborted()
  const lifetime = new AbortController()
  const canvas = makeCanvas()
  const photos = [printStock(false), printStock(true)]
  const fallback = createCanvasRenderer(canvas, photos)
  const particles = new Float32Array(particleCount * particleStride)
  let gpu: Awaited<ReturnType<typeof createGpuRenderer>> | undefined
  let gpuCanvas: HTMLCanvasElement | undefined
  let disposed = false
  let last: [number, number, number, number] = [0.38, 0, 0, 0]
  host.append(canvas)
  host.dataset.renderer = 'canvas2d'

  function render(progress: number, time: number, pointerX: number, pointerY: number) {
    if (disposed) return
    last = [progress, time, pointerX, pointerY]
    const width = host.clientWidth, height = host.clientHeight
    if (!width || !height) return
    const dpr = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(1500000 / (width * height)))
    const frame = frameAt(Math.max(0, Math.min(1, progress)), time, pointerX, pointerY, particles)
    if (gpu) {
      try { gpu.render(frame, width, height, dpr); return }
      catch { restoreFallback() }
    }
    fallback.render(frame, width, height, dpr)
  }
  function restoreFallback() {
    gpu?.destroy()
    gpu = undefined
    if (disposed) return
    if (gpuCanvas?.parentElement === host) gpuCanvas.replaceWith(canvas)
    host.dataset.renderer = 'canvas2d'
  }
  function destroy() {
    if (disposed) return
    disposed = true
    signal.removeEventListener('abort', destroy)
    lifetime.abort()
    gpu?.destroy()
    if (gpuCanvas?.parentElement === host || canvas.parentElement === host) delete host.dataset.renderer
    canvas.remove()
    gpuCanvas?.remove()
    canvas.width = canvas.height = 1
    if (gpuCanvas) gpuCanvas.width = gpuCanvas.height = 1
    for (const photo of photos) photo.width = photo.height = 1
  }
  signal.addEventListener('abort', destroy, { once: true })
  render(...last)
  async function initialize() {
    await Promise.allSettled([samples.carrier, samples.secret].map(async (url, i) => {
      await loadPhoto(photos[i], url, lifetime.signal)
      if (!disposed) render(...last)
    }))
    if (disposed || !navigator.gpu) return
    gpuCanvas = makeCanvas()
    try {
      const renderer = await createGpuRenderer(gpuCanvas, photos, lifetime.signal, () => {
        restoreFallback()
        if (!disposed) render(...last)
      })
      if (disposed) { renderer.destroy(); return }
      gpu = renderer
      canvas.replaceWith(gpuCanvas)
      host.dataset.renderer = 'webgpu'
      render(...last)
    } catch {
      restoreFallback()
      if (!disposed) render(...last)
    }
  }
  void initialize()
  return { render, destroy }
}
