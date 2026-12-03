import type { ImageReply, ImageRequest } from './image.worker'

export function runImageWorker(request: ImageRequest, signal: AbortSignal) {
  return new Promise<Exclude<ImageReply, { kind: 'error' }>>((resolve, reject) => {
    const worker = new Worker(new URL('./image.worker.ts', import.meta.url), { type: 'module' })
    function finish() {
      worker.terminate()
      signal.removeEventListener('abort', abort)
    }
    function abort() {
      finish()
      reject(new DOMException('Operation cancelled.', 'AbortError'))
    }
    if (signal.aborted) return abort()
    signal.addEventListener('abort', abort, { once: true })
    worker.onmessage = (event: MessageEvent<ImageReply>) => {
      finish()
      if (event.data.kind === 'error') reject(new Error(event.data.message))
      else resolve(event.data)
    }
    worker.onerror = event => {
      finish()
      reject(new Error(event.message || 'The local image processor could not start.'))
    }
    try { worker.postMessage(request) }
    catch (error) { finish(); reject(error) }
  })
}
