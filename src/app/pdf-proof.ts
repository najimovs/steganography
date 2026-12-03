import type { RenderTask } from 'pdfjs-dist'
import { openPdfView } from './open-pdf-view'

/** Render the selected public page once, then release the PDF.js document and worker. */
export async function firstPageProof(bytes: Uint8Array, signal: AbortSignal) {
  signal.throwIfAborted()
  const task = openPdfView(bytes)
  let render: RenderTask | undefined
  let disposing: Promise<void> | undefined
  function release() {
    render?.cancel()
    disposing ??= task.destroy().catch(() => {})
    return disposing
  }
  signal.addEventListener('abort', release, { once: true })
  task.onPassword = release
  try {
    const pdf = await task.promise
    const page = await pdf.getPage(1)
    signal.throwIfAborted()
    const rect = page.getViewport({ scale: 1 })
    const viewport = page.getViewport({ scale: 460 / Math.max(rect.width, rect.height) })
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(viewport.width))
    canvas.height = Math.max(1, Math.round(viewport.height))
    render = page.render({ canvas, viewport, background: '#ffffff' })
    await render.promise
    signal.throwIfAborted()
    return { canvas, pages: pdf.numPages }
  } finally {
    signal.removeEventListener('abort', release)
    await release()
  }
}
