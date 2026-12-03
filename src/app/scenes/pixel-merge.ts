import { visibleTimeline } from './visible-timeline'
import { mergeCanvas } from './pixel-merge-canvas'
import { mergeGpu } from './pixel-merge-gpu'
import { cellsAt, columns, getRects, pairs, rows, stride, type Photo } from './pixel-merge-model'

interface Sources {
  carrier: string
  secret: string
}

const active = new WeakMap<HTMLElement, AbortController>()
const phases = [
  [0.13, 'Separating pixels'],
  [0.33, 'A is absorbing B'],
  [0.67, 'Reassembling carrier'],
  [0.92, 'Carrier assembled'],
] as const

function cancelled() {
  return new DOMException('The image animation was cancelled.', 'AbortError')
}

async function thumbnail(url: string, signal: AbortSignal): Promise<Photo> {
  signal.throwIfAborted()
  const image = new Image()
  await new Promise<void>((resolve, reject) => {
    function clean() {
      image.onload = null
      image.onerror = null
      signal.removeEventListener('abort', abort)
    }
    function abort() {
      clean()
      image.removeAttribute('src')
      reject(cancelled())
    }
    signal.addEventListener('abort', abort, { once: true })
    image.onload = () => {
      clean()
      resolve()
    }
    image.onerror = () => {
      clean()
      reject(new Error('Could not read the selected image preview.'))
    }
    image.decoding = 'async'
    image.src = url
  })
  signal.throwIfAborted()

  const aspect = image.naturalWidth / image.naturalHeight
  const scale = Math.min(1, 512 / Math.max(image.naturalWidth, image.naturalHeight))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Thumbnail canvas unavailable.')
  context.fillStyle = '#252b28'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(image, 0, 0, canvas.width, canvas.height)

  const grid = document.createElement('canvas')
  grid.width = columns
  grid.height = rows
  const sampling = grid.getContext('2d', { willReadFrequently: true })
  if (!sampling) throw new Error('Image sampling unavailable.')
  sampling.drawImage(canvas, 0, 0, columns, rows)
  return { canvas, aspect, colors: sampling.getImageData(0, 0, columns, rows).data }
}

function surface() {
  const canvas = document.createElement('canvas')
  canvas.dataset.pixelMerge = ''
  canvas.style.cssText = 'display:block;width:100%;height:100%;pointer-events:none;'
  canvas.setAttribute('aria-hidden', 'true')
  return canvas
}

function nativeStills(host: HTMLElement, sources: Sources) {
  const pair = document.createElement('div')
  pair.dataset.pixelMergeStills = ''
  pair.style.cssText = 'display:flex;width:100%;height:100%;align-items:center;justify-content:center;gap:6%;'
  const images = [sources.carrier, sources.secret].map((url, index) => {
    const image = new Image()
    image.alt = index === 0 ? 'Carrier image A' : 'Image B'
    image.style.cssText = 'display:block;width:42%;height:75%;object-fit:contain;'
    image.src = url
    pair.append(image)
    return image
  })
  let previous: boolean | undefined
  return {
    show(final: boolean) {
      if (previous !== final) {
        images[0].style.width = final ? '70%' : '42%'
        images[0].style.height = final ? '85%' : '75%'
        images[1].style.display = final ? 'none' : 'block'
        previous = final
      }
      if (pair.parentElement !== host) host.replaceChildren(pair)
      host.dataset.renderer = 'images'
    },
    remove() {
      pair.remove()
    },
  }
}

/** Play once, retain the assembled carrier and release every active renderer. */
export async function playPixelMerge(
  host: HTMLElement,
  sources: Sources,
  signal: AbortSignal,
  onPhase: (label: string) => void,
): Promise<void> {
  signal.throwIfAborted()
  active.get(host)?.abort()
  const life = new AbortController()
  active.set(host, life)
  const abort = () => life.abort(cancelled())
  signal.addEventListener('abort', abort, { once: true })

  // These use the inspected blob URLs directly. They remain available if a
  // canvas context, thumbnail readback, texture upload or GPU device fails.
  const native = nativeStills(host, sources)
  const canvas = surface()
  const gpuCanvas = surface()
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const cells = new Float32Array(pairs * 2 * stride)
  let gpu: Awaited<ReturnType<typeof mergeGpu>> | undefined
  let raster: ReturnType<typeof mergeCanvas> | undefined
  let photos: Photo[] = []
  let areas: ReturnType<typeof getRects> = []
  let complete = false
  let nextPhase = 0

  function useCanvas() {
    if (canvas.parentElement !== host) host.replaceChildren(canvas)
    host.dataset.renderer = 'canvas2d'
  }

  async function prepare() {
    try {
      photos = await Promise.all([
        thumbnail(sources.carrier, life.signal),
        thumbnail(sources.secret, life.signal),
      ])
      life.signal.throwIfAborted()
      areas = getRects(photos)
      raster = mergeCanvas(canvas, photos, areas)
    } catch {
      return // Continue the timed native-image sequence.
    }
    if (reduced || !navigator.gpu) return
    try {
      const renderer = await mergeGpu(gpuCanvas, photos, life.signal, () => {
        gpu = undefined
      })
      if (life.signal.aborted) renderer.destroy()
      else gpu = renderer
    } catch {
      // The raster renderer is already ready for the next frame.
    }
  }

  function draw(progress: number) {
    while (nextPhase < phases.length && progress >= phases[nextPhase][0]) {
      onPhase(phases[nextPhase++][1])
    }
    const assembled = progress >= (reduced ? 0.63 : 0.916)
    if (!raster) {
      native.show(assembled)
      return
    }
    const width = Math.max(1, host.clientWidth)
    const height = Math.max(1, host.clientHeight)
    const density = Math.min(2, window.devicePixelRatio || 1, Math.sqrt(1_400_000 / (width * height)))
    try {
      if (reduced || progress < 0.106 || assembled) {
        useCanvas()
        raster.still(assembled, width, height, density)
        return
      }

      cellsAt(cells, progress, photos, areas)
      if (gpu) {
        try {
          if (gpuCanvas.parentElement !== host) host.replaceChildren(gpuCanvas)
          host.dataset.renderer = 'webgpu'
          gpu.render(cells, width, height, density)
          return
        } catch {
          gpu.destroy()
          gpu = undefined
        }
      }
      useCanvas()
      raster.render(cells, width, height, density)
    } catch {
      raster = undefined
      gpu?.destroy()
      gpu = undefined
      native.show(assembled)
    }
  }

  try {
    native.show(false)
    onPhase('Reading both images')
    void prepare()
    await visibleTimeline(reduced ? 1150 : 4200, life.signal, draw)
    complete = true
  } finally {
    signal.removeEventListener('abort', abort)
    life.abort()
    gpu?.destroy()
    gpuCanvas.remove()
    if (!complete) {
      native.remove()
      canvas.remove()
    }
    if (active.get(host) === life) {
      active.delete(host)
      if (!complete) delete host.dataset.renderer
    }
  }
}
