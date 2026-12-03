import { validateUnicode } from '../crypto'

export type PayloadContent = { kind: 'text'; text: string } | { kind: 'file'; file: File }
const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
// One content type byte followed by a big-endian uint16 UTF-8 filename length.
const prefixBytes = 3

export function payloadContentOverhead(name?: string) {
  return prefixBytes + (name ? encoder.encode(name).length : 0)
}

export function payloadContentSize(payload: PayloadContent) {
  return payload.kind === 'text'
    ? prefixBytes + encoder.encode(payload.text).length
    : payloadContentOverhead(payload.file.name) + payload.file.size
}

export async function packPayloadContent(payload: PayloadContent, capacity: number) {
  const name = payload.kind === 'file' ? encoder.encode(payload.file.name) : new Uint8Array()
  if (name.length > 0xffff) throw new Error('The filename is too long to store.')
  // Check uploaded file sizes before reading any file data.
  const length = payloadContentSize(payload)
  if (length > capacity) throw new Error(`The payload needs ${length} bytes. This carrier holds ${capacity}.`)
  const content = new Uint8Array(length)
  if (payload.kind === 'text') {
    validateUnicode(payload.text, 'Payload text')
    encoder.encodeInto(payload.text, content.subarray(prefixBytes))
  } else {
    content[0] = 1
    new DataView(content.buffer).setUint16(1, name.length, false)
    content.set(name, prefixBytes)
    const bytes = new Uint8Array(await payload.file.arrayBuffer())
    content.set(bytes, prefixBytes + name.length)
    bytes.fill(0)
  }
  return content
}

export function unpackPayloadContent(content: Uint8Array<ArrayBuffer>) {
  const invalid = 'The recovered payload has an invalid content format.'
  if (content.length < prefixBytes) throw new Error(invalid)
  const nameLength = new DataView(content.buffer, content.byteOffset, content.byteLength).getUint16(1, false)
  const bodyAt = prefixBytes + nameLength
  if (bodyAt > content.length) throw new Error(invalid)
  if (content[0] === 0 && nameLength === 0) {
    return { kind: 'payload-text' as const, text: decoder.decode(content.subarray(bodyAt)) }
  }
  if (content[0] !== 1) throw new Error(invalid)
  const name = decoder.decode(content.subarray(prefixBytes, bodyAt)).split(/[\\/]/).pop()
  const file = new Blob([content.subarray(bodyAt)], { type: 'application/octet-stream' })
  return { kind: 'payload-file' as const, name: name && name !== '.' && name !== '..' ? name : 'payload.bin', file }
}
