// RFC 1951 §3.2.4 discards the alignment bits after a stored-block header.
// Both blocks carry an actual byte from the decoded PDF content stream.
const BLOCK_BYTES = 6
const PAIR_BYTES = 2 * BLOCK_BYTES
const MARK = 0x80
const ZLIB_HEADER_BYTES = 2
const CHECKSUM_BYTES = 4
const MAX_STORED_LENGTH = 65535
export const MAX_DECODED_STREAM_BYTES = 32 * 1024 * 1024
// The two six-byte prefix blocks replace two decoded bytes.
export const CARRIER_EXPANSION_BYTES = PAIR_BYTES - 2

function inputStream(data: Uint8Array) {
  const bytes = data.buffer instanceof ArrayBuffer
    ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
    : Uint8Array.from(data)
  let offset = 0
  return new ReadableStream<Uint8Array<ArrayBuffer>>({
    pull(controller) {
      if (offset === bytes.length) {
        controller.close()
        return
      }
      const chunk = bytes.subarray(offset, offset + 16 * 1024)
      offset += chunk.length
      controller.enqueue(chunk)
    },
  })
}

/** Inflate and validate a zlib-wrapped stream, limiting decoded output. */
export async function inflateZlib(
  stream: Uint8Array,
  maxOutputBytes = MAX_DECODED_STREAM_BYTES,
): Promise<Uint8Array> {
  if (!Number.isSafeInteger(maxOutputBytes) || maxOutputBytes < 0) {
    throw new RangeError('The decoded stream limit must be a non-negative integer.')
  }

  const reader = inputStream(stream).pipeThrough(new DecompressionStream('deflate')).getReader()
  const chunks: Uint8Array[] = []
  let length = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      length += value.length
      if (length > maxOutputBytes) {
        await reader.cancel()
        throw new RangeError(`Decoded stream exceeds the ${maxOutputBytes}-byte limit.`)
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }

  const result = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) {
    result.set(chunk, offset)
    offset += chunk.length
  }
  return result
}

export function carrierCapacity(decodedLength: number): number {
  if (!Number.isSafeInteger(decodedLength) || decodedLength < 0) {
    throw new RangeError('The decoded length must be a non-negative integer.')
  }
  return Math.floor(decodedLength / 2)
}

/** Size of the ordinary all-stored zlib encoding, including its wrapper. */
export function storedZlibSize(decodedLength: number): number {
  const blocks = Math.max(1, Math.ceil(decodedLength / MAX_STORED_LENGTH))
  return ZLIB_HEADER_BYTES + decodedLength + 5 * blocks + CHECKSUM_BYTES
}

// Adler-32 is the integrity checksum required by RFC 1950. It covers the
// complete decoded stream, including both the carrier prefix and its suffix.
function adler32(bytes: Uint8Array): number {
  let a = 1
  let b = 0
  for (let start = 0; start < bytes.length; start += 5552) {
    const end = Math.min(start + 5552, bytes.length)
    for (let i = start; i < end; i++) {
      a += bytes[i]
      b += a
    }
    a %= 65521
    b %= 65521
  }
  return ((b << 16) | a) >>> 0
}

async function compress(bytes: Uint8Array): Promise<Uint8Array> {
  const compressed = inputStream(bytes).pipeThrough(new CompressionStream('deflate'))
  const result = new Uint8Array(await new Response(compressed).arrayBuffer())
  const storedBytes = storedZlibSize(bytes.length)
  if (result.length <= storedBytes) return result

  // Bound suffix expansion independently of the browser's compressor.
  const stored = new Uint8Array(storedBytes)
  const view = new DataView(stored.buffer)
  stored.set([0x78, 0x01])
  let src = 0
  let dst = ZLIB_HEADER_BYTES
  do {
    const length = Math.min(bytes.length - src, MAX_STORED_LENGTH)
    stored[dst] = Number(src + length === bytes.length)
    view.setUint16(dst + 1, length, true)
    view.setUint16(dst + 3, 0xffff ^ length, true)
    stored.set(bytes.subarray(src, src + length), dst + 5)
    src += length
    dst += 5 + length
  } while (src < bytes.length)
  view.setUint32(dst, adler32(bytes))
  return stored
}

function writeBlock(target: Uint8Array, offset: number, header: number, literal: number) {
  target[offset] = header
  target[offset + 1] = 1 // LEN and NLEN are little-endian.
  target[offset + 2] = 0
  target[offset + 3] = 0xfe
  target[offset + 4] = 0xff
  target[offset + 5] = literal
}

/**
 * Encode one payload nibble per one-byte stored block. The first block of a
 * pair has its top padding bit set. The same bit in the second block means
 * another pair follows. This unusual structure is deliberately recognizable.
 */
export async function encodeCarrier(decoded: Uint8Array, payload: Uint8Array): Promise<Uint8Array> {
  if (payload.length > carrierCapacity(decoded.length)) {
    throw new RangeError('Payload exceeds the available DEFLATE carrier capacity.')
  }
  if (payload.length === 0) return compress(decoded)

  const consumed = 2 * payload.length
  let suffix: Uint8Array = new Uint8Array(0)
  if (consumed < decoded.length) {
    const compressed = await compress(decoded.subarray(consumed))
    // Independent compression starts its own history. Its raw DEFLATE blocks
    // can follow our byte-aligned stored prefix without changing distances.
    suffix = compressed.subarray(ZLIB_HEADER_BYTES, compressed.length - CHECKSUM_BYTES)
  }

  const result = new Uint8Array(ZLIB_HEADER_BYTES + payload.length * PAIR_BYTES + suffix.length + CHECKSUM_BYTES)
  result.set([0x78, 0x01]) // DEFLATE, 32 KiB window, no preset dictionary.
  let offset = ZLIB_HEADER_BYTES
  for (let i = 0; i < payload.length; i++) {
    const more = i + 1 < payload.length
    const final = !more && suffix.length === 0
    writeBlock(result, offset, MARK | ((payload[i] >>> 4) << 3), decoded[2 * i])
    const secondHeader = (more ? MARK : 0) | ((payload[i] & 15) << 3) | Number(final)
    writeBlock(result, offset + BLOCK_BYTES, secondHeader, decoded[2 * i + 1])
    offset += PAIR_BYTES
  }
  result.set(suffix, offset)
  new DataView(result.buffer).setUint32(result.length - CHECKSUM_BYTES, adler32(decoded))
  return result
}

function isOneByteBlock(stream: Uint8Array, offset: number) {
  return (stream[offset] & 6) === 0
    && stream[offset + 1] === 1 && stream[offset + 2] === 0
    && stream[offset + 3] === 0xfe && stream[offset + 4] === 0xff
}

/** Read complete marked pairs. This structural check does not authenticate a message. */
export function readCarrier(stream: Uint8Array): Uint8Array {
  const empty = new Uint8Array(0)
  const cmf = stream[0]
  const flags = stream[1]
  if ((cmf & 15) !== 8 || (cmf >>> 4) > 7 || (flags & 32) || ((cmf << 8) + flags) % 31 !== 0) return empty

  const dataEnd = stream.length - CHECKSUM_BYTES
  for (let first = ZLIB_HEADER_BYTES; first + PAIR_BYTES <= dataEnd; first += PAIR_BYTES) {
    const second = first + BLOCK_BYTES
    if ((stream[first] & (MARK | 1)) !== MARK || !isOneByteBlock(stream, first) || !isOneByteBlock(stream, second)) return empty
    const more = (stream[second] & MARK) !== 0
    const final = (stream[second] & 1) !== 0
    if (final !== (first + PAIR_BYTES === dataEnd) || (final && more)) return empty
    if (!more) {
      const count = (first - ZLIB_HEADER_BYTES) / PAIR_BYTES + 1
      const result = new Uint8Array(count)
      for (let i = 0; i < count; i++) {
        const pos = ZLIB_HEADER_BYTES + i * PAIR_BYTES
        result[i] = (((stream[pos] >>> 3) & 15) << 4) | ((stream[pos + BLOCK_BYTES] >>> 3) & 15)
      }
      return result
    }
  }
  return empty
}
