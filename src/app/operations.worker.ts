import { embedSecret, extractSecret, inspectPdf } from '../steganography'

export type Request =
  | { kind: 'inspect'; bytes: Uint8Array }
  | { kind: 'embed'; bytes: Uint8Array; secret: string; password: string }
  | { kind: 'extract'; bytes: Uint8Array; password: string }

export type Reply =
  | { kind: 'inspect'; capacityBytes: number; streamCount: number }
  | { kind: 'embed'; output: Uint8Array }
  | { kind: 'extract'; secret: string }
  | { kind: 'error'; message: string }

self.onmessage = async (event: MessageEvent<Request>) => {
  const req = event.data
  try {
    switch (req.kind) {
      case 'inspect':
        self.postMessage({ kind: 'inspect', ...await inspectPdf(req.bytes) } satisfies Reply)
        break
      case 'embed': {
        const output = await embedSecret(req.bytes, req.secret, req.password)
        self.postMessage({ kind: 'embed', output } satisfies Reply, { transfer: [output.buffer] })
        break
      }
      case 'extract':
        self.postMessage({ kind: 'extract', secret: await extractSecret(req.bytes, req.password) } satisfies Reply)
        break
    }
  } catch (error) {
    self.postMessage({ kind: 'error', message: error instanceof Error ? error.message : 'Could not process this PDF.' } satisfies Reply)
  }
}
