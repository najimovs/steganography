import { embedImage, extractImage, imageCapacity } from '../image'
import { embedPayload, extractPayload, payloadCapacity } from '../payload'
import { packPayloadContent, unpackPayloadContent, type PayloadContent } from '../payload/content'

type Format = 'image/png' | 'image/jpeg' | 'image/webp'
export type ImageInfo = { type: Format; width: number; height: number; size: number }
export type ImageRequest =
  | { kind: 'inspect'; file: Blob; carrier: boolean; pngOnly: boolean; keyed?: boolean }
  | { kind: 'embed'; file: Blob; secret: Blob; password: string }
  | { kind: 'extract'; file: Blob; password: string }
  | { kind: 'embed-payload'; file: Blob; payload: PayloadContent; key: string }
  | { kind: 'extract-payload'; file: Blob; key: string }
export type ImageReply =
  | { kind: 'inspect'; info: ImageInfo; thumbnail: Blob; capacity: number }
  | { kind: 'result'; info: ImageInfo; thumbnail: Blob; file: Blob }
  | ReturnType<typeof unpackPayloadContent>
  | { kind: 'error'; message: string }

const maxBytes = 64 * 1024 * 1024
const maxSide = 8192
const maxPixels = 16_000_000

function checkSize(file: Blob) {
  if (!file.size || file.size > maxBytes) throw new Error('Choose a nonempty image up to 64 MiB.')
}

function checkDimensions(width: number, height: number) {
  if (!width || !height || width > maxSide || height > maxSide || width * height > maxPixels) {
    throw new Error('Images must be within 16,000,000 pixels and 8,192 pixels per side.')
  }
}

// Read dimensions before allowing the browser to allocate a decoded bitmap.
function header(bytes: Uint8Array): Pick<ImageInfo, 'type' | 'width' | 'height'> {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const tag = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4))
  if (bytes.length >= 33 && v.getUint32(0) === 0x89504e47 && v.getUint32(4) === 0x0d0a1a0a &&
      v.getUint32(8) === 13 && tag(12) === 'IHDR') {
    return { type: 'image/png', width: v.getUint32(16), height: v.getUint32(20) }
  }
  if (bytes.length >= 12 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let pos = 2
    while (pos + 4 <= bytes.length && bytes[pos] === 0xff) {
      while (bytes[pos] === 0xff) pos++
      const marker = bytes[pos++]
      if (marker === 0xda || marker === 0xd9 || pos + 2 > bytes.length) break
      const length = v.getUint16(pos)
      if (length < 2 || pos + length > bytes.length) break
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker) && length >= 8) {
        return { type: 'image/jpeg', width: v.getUint16(pos + 5), height: v.getUint16(pos + 3) }
      }
      pos += length
    }
  }
  if (bytes.length >= 20 && tag(0) === 'RIFF' && tag(8) === 'WEBP' && v.getUint32(4, true) + 8 <= bytes.length) {
    switch (tag(12)) {
      case 'VP8X': {
        if (bytes.length < 30) break
        const u24 = (p: number) => bytes[p] + bytes[p + 1] * 256 + bytes[p + 2] * 65536
        return { type: 'image/webp', width: 1 + u24(24), height: 1 + u24(27) }
      }
      case 'VP8L': {
        if (bytes.length < 25 || bytes[20] !== 0x2f) break
        const bits = v.getUint32(21, true)
        return { type: 'image/webp', width: 1 + (bits & 0x3fff), height: 1 + ((bits >>> 14) & 0x3fff) }
      }
      case 'VP8 ':
        if (bytes.length >= 30 && bytes[23] === 0x9d && bytes[24] === 1 && bytes[25] === 0x2a) {
          return { type: 'image/webp', width: v.getUint16(26, true) & 0x3fff, height: v.getUint16(28, true) & 0x3fff }
        }
    }
  }
  throw new Error('Choose a valid PNG, JPEG or WebP image.')
}

async function decode(file: Blob, pngOnly: boolean) {
  checkSize(file)
  const bytes = new Uint8Array(await file.arrayBuffer())
  const source = header(bytes)
  if (pngOnly && source.type !== 'image/png') throw new Error('Choose the exported PNG for extraction.')
  checkDimensions(source.width, source.height)
  if (typeof createImageBitmap !== 'function' || typeof OffscreenCanvas !== 'function') {
    throw new Error('This browser does not support the local image tools. Use a current browser.')
  }
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file.slice(0, file.size, source.type))
  } catch {
    throw new Error('This image could not be decoded. Choose an intact PNG, JPEG or WebP.')
  }
  try {
    checkDimensions(bitmap.width, bitmap.height)
    if (bitmap.width * bitmap.height !== source.width * source.height) throw new Error('Inconsistent image dimensions.')
    return { bitmap, info: { type: source.type, width: bitmap.width, height: bitmap.height, size: file.size } }
  } catch (error) {
    bitmap.close()
    throw error
  }
}

function drawingArea(width: number, height: number) {
  const canvas = new OffscreenCanvas(width, height)
  const ctx = canvas.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true })
  if (!ctx) throw new Error('A local image canvas could not be created.')
  return { canvas, ctx }
}

function pixels(bitmap: ImageBitmap) {
  const { canvas, ctx } = drawingArea(bitmap.width, bitmap.height)
  ctx.drawImage(bitmap, 0, 0)
  const result = ctx.getImageData(0, 0, bitmap.width, bitmap.height)
  canvas.width = 1
  return result
}

async function thumbnail(bitmap: ImageBitmap) {
  const scale = Math.min(1, 1000 / Math.max(bitmap.width, bitmap.height))
  const { canvas, ctx } = drawingArea(Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)))
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  return canvas.convertToBlob({ type: 'image/png' })
}

async function encodePng(cover: ImageData, modified: Uint8ClampedArray<ArrayBuffer>) {
  const { canvas, ctx } = drawingArea(cover.width, cover.height)
  ctx.putImageData(new ImageData(modified, cover.width, cover.height), 0, 0)
  const file = await canvas.convertToBlob({ type: 'image/png' })
  canvas.width = 1
  const { bitmap, info } = await decode(file, true)
  try {
    const decoded = pixels(bitmap).data
    for (let i = 0; i < modified.length; i += 4) {
      const opaque = modified[i + 3] === 255
      if ((decoded[i + 3] === 255) !== opaque || (opaque &&
          (decoded[i] !== modified[i] || decoded[i + 1] !== modified[i + 1] || decoded[i + 2] !== modified[i + 2]))) {
        throw new Error('This browser changed carrier pixels during PNG export.')
      }
    }
    return { kind: 'result' as const, file, info, thumbnail: await thumbnail(bitmap) }
  } finally {
    bitmap.close()
  }
}

async function processImage(request: ImageRequest): Promise<ImageReply> {
  const pngOnly = request.kind === 'inspect' ? request.pngOnly : request.kind === 'extract' || request.kind === 'extract-payload'
  const { bitmap, info } = await decode(request.file, pngOnly)
  let cover: ImageData
  try {
    if (request.kind === 'inspect') {
      const measure = request.keyed ? payloadCapacity : imageCapacity
      const capacity = request.carrier ? measure(pixels(bitmap).data) : 0
      return { kind: 'inspect', info, capacity, thumbnail: await thumbnail(bitmap) }
    }
    cover = pixels(bitmap)
  } finally {
    bitmap.close()
  }
  if (request.kind === 'embed-payload') {
    const content = await packPayloadContent(request.payload, payloadCapacity(cover.data))
    try {
      return encodePng(cover, await embedPayload(cover.data, content, request.key))
    } finally {
      content.fill(0)
    }
  }
  if (request.kind === 'extract-payload') {
    const content = await extractPayload(cover.data, request.key)
    try {
      return unpackPayloadContent(content)
    } finally {
      content.fill(0)
    }
  }
  if (request.kind === 'embed') {
    checkSize(request.secret)
    const bytes = new Uint8Array(await request.secret.arrayBuffer())
    return encodePng(cover, await embedImage(cover.data, bytes, request.password))
  }
  const original = await extractImage(cover.data, request.password)
  const type = header(original).type
  const file = new Blob([original], { type })
  original.fill(0)
  const recovered = await decode(file, false)
  try {
    return { kind: 'result', info: recovered.info, file, thumbnail: await thumbnail(recovered.bitmap) }
  } finally {
    recovered.bitmap.close()
  }
}

self.onmessage = async (event: MessageEvent<ImageRequest>) => {
  try {
    self.postMessage(await processImage(event.data))
  } catch (error) {
    self.postMessage({ kind: 'error', message: error instanceof Error ? error.message : 'Could not process this image.' } satisfies ImageReply)
  }
}
