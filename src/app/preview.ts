import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from 'pdfjs-dist'
import { openPdfView } from './open-pdf-view'

export function createPreview() {
  const stage = document.getElementById('stage')!
  const paper = document.getElementById('paper')!
  const status = document.getElementById('preview-status')!
  const prev = document.querySelector<HTMLButtonElement>('#prev')!
  const next = document.querySelector<HTMLButtonElement>('#next')!
  const smaller = document.querySelector<HTMLButtonElement>('#smaller')!
  const larger = document.querySelector<HTMLButtonElement>('#larger')!
  const fit = document.querySelector<HTMLButtonElement>('#fit')!
  const count = document.getElementById('page-count')!
  const panel = document.getElementById('preview')!
  const expand = document.querySelector<HTMLButtonElement>('#expand')!
  let task: PDFDocumentLoadingTask | undefined
  let pdf: PDFDocumentProxy | undefined
  let render: RenderTask | undefined
  let revision = 0
  let pageNumber = 1
  let zoom = 1
  let frame = 0

  function syncControls() {
    count.textContent = pdf ? 'Page ' + pageNumber + ' of ' + pdf.numPages : 'Page — of —'
    prev.disabled = !pdf || pageNumber <= 1
    next.disabled = !pdf || pageNumber >= pdf.numPages
    smaller.disabled = !pdf || zoom <= 0.5
    larger.disabled = !pdf || zoom >= 2.5
    fit.disabled = !pdf
    fit.textContent = zoom === 1 ? 'Fit' : Math.round(zoom * 100) + '%'
  }

  function tell(message: string) {
    paper.hidden = true
    status.textContent = message
    status.hidden = false
  }

  async function paint() {
    const current = ++revision
    render?.cancel()
    if (!pdf || !stage.clientWidth || !stage.clientHeight) return
    try {
      const page = await pdf.getPage(pageNumber)
      if (revision !== current) return
      const original = page.getViewport({ scale: 1 })
      const scale = Math.min((stage.clientWidth - 42) / original.width, (stage.clientHeight - 42) / original.height) * zoom
      const viewport = page.getViewport({ scale })
      const density = Math.min(window.devicePixelRatio || 1, 2)
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.ceil(viewport.width * density))
      canvas.height = Math.max(1, Math.ceil(viewport.height * density))
      canvas.style.width = viewport.width + 'px'
      canvas.style.height = viewport.height + 'px'
      canvas.setAttribute('role', 'img')
      canvas.setAttribute('aria-label', 'Document preview, page ' + pageNumber)
      render = page.render({ canvas, viewport, transform: [density, 0, 0, density, 0, 0] })
      await render.promise
      if (revision !== current) return
      paper.replaceChildren(canvas)
      status.hidden = true
      paper.hidden = false
    } catch (error) {
      if (revision === current) tell('Preview unavailable. ' + (error instanceof Error ? error.message : 'Unable to render page.'))
    }
  }

  function refresh() {
    syncControls()
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => void paint())
  }
  prev.onclick = () => { pageNumber--; refresh() }
  next.onclick = () => { pageNumber++; refresh() }
  smaller.onclick = () => { zoom -= 0.25; refresh() }
  larger.onclick = () => { zoom += 0.25; refresh() }
  fit.onclick = () => { zoom = 1; refresh() }
  expand.hidden = !document.fullscreenEnabled
  expand.onclick = async () => {
    try {
      if (document.fullscreenElement === panel) await document.exitFullscreen()
      else await panel.requestFullscreen()
    } catch { expand.hidden = true }
  }
  document.addEventListener('fullscreenchange', () => {
    const label = document.fullscreenElement === panel ? 'Close expanded preview' : 'Expand preview'
    expand.setAttribute('aria-label', label)
    expand.title = label
    refresh()
  })
  new ResizeObserver(refresh).observe(stage)

  return async function show(input?: Uint8Array) {
    revision++
    render?.cancel()
    const previous = task
    task = undefined
    pdf = undefined
    if (previous) void previous.destroy().catch(() => {})
    pageNumber = 1
    zoom = 1
    syncControls()
    paper.replaceChildren()
    tell(input ? 'Opening preview…' : 'Choose a PDF to preview.')
    if (!input) return

    const active = openPdfView(input)
    task = active
    active.onPassword = () => {
      if (task === active) tell('This document is password-protected.')
      void active.destroy().catch(() => {})
    }
    try {
      const loaded = await active.promise
      if (task !== active) return
      pdf = loaded
      refresh()
    } catch (error) {
      if (task === active) tell('Preview unavailable. ' + (error instanceof Error ? error.message : 'Unable to read document.'))
    }
  }
}
