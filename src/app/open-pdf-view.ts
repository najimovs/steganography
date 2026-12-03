import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

GlobalWorkerOptions.workerSrc = workerUrl

export function openPdfView(bytes: Uint8Array) {
  const assets = new URL(import.meta.env.BASE_URL + 'pdfjs/', document.baseURI).href
  return getDocument({
    // PDF.js transfers the supplied buffer to its worker. Keep the editor's original intact.
    data: bytes.slice(),
    enableXfa: false,
    cMapPacked: true,
    cMapUrl: assets + 'cmaps/',
    standardFontDataUrl: assets + 'standard_fonts/',
    wasmUrl: assets + 'wasm/',
    iccUrl: assets + 'iccs/',
  })
}
