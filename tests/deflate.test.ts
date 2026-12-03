import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import test from 'node:test'
import { constants, deflateSync, inflateSync } from 'node:zlib'
import {
  carrierCapacity, CARRIER_EXPANSION_BYTES, encodeCarrier, inflateZlib, readCarrier, storedZlibSize,
} from '../src/deflate/index.ts'

const ordinary = new TextEncoder().encode('BT /F1 12 Tf (Visible text) Tj ET\n'.repeat(6500))
const everyByte = Uint8Array.from({ length: 256 }, (_, i) => i)

test('stored, fixed-Huffman, and dynamic-Huffman inputs preserve every decoded byte', async () => {
  for (const options of [{ level: 0 }, { strategy: constants.Z_FIXED }, { level: 9 }]) {
    const source = deflateSync(ordinary, options)
    assert.equal(readCarrier(source).length, 0)
    const decoded = await inflateZlib(source)
    assert.deepEqual(decoded, ordinary)
    const encoded = await encodeCarrier(decoded, everyByte)
    assert.deepEqual(readCarrier(encoded), everyByte)
    assert.deepEqual(Uint8Array.from(inflateSync(encoded)), ordinary)
  }
})

test('all 256 payload bytes round trip at exact capacity and with short suffixes', async () => {
  for (const extra of [0, 1, 2, 3, 11]) {
    const decoded = Uint8Array.from({ length: 512 + extra }, (_, i) => (127 * i + 1) & 255)
    const encoded = await encodeCarrier(decoded, everyByte)
    assert.equal(carrierCapacity(decoded.length), Math.floor(decoded.length / 2))
    assert.deepEqual(readCarrier(encoded), everyByte)
    assert.deepEqual(await inflateZlib(encoded, decoded.length), decoded)
    assert.deepEqual(Uint8Array.from(inflateSync(encoded)), decoded)
  }
})

test('empty payloads produce ordinary streams, including for a zero-byte source', async () => {
  for (const decoded of [new Uint8Array(), new Uint8Array([0]), ordinary]) {
    const encoded = await encodeCarrier(decoded, new Uint8Array())
    assert.equal(readCarrier(encoded).length, 0)
    assert.deepEqual(await inflateZlib(encoded, decoded.length), decoded)
  }
})

test('insufficient capacity and invalid lengths are rejected', async () => {
  await assert.rejects(encodeCarrier(new Uint8Array(3), new Uint8Array(2)), /capacity/)
  for (const invalid of [-1, 0.5, Infinity, NaN]) {
    assert.throws(() => carrierCapacity(invalid), RangeError)
  }
})

test('inflation rejects bad Adler-32 checksums, truncated input, and over-limit output', async () => {
  const encoded = await encodeCarrier(ordinary, everyByte)
  await assert.rejects(inflateZlib(encoded, ordinary.length - 1), /limit/)
  await assert.rejects(inflateZlib(encoded.subarray(0, encoded.length - 1)))
  encoded[encoded.length - 1] ^= 1
  await assert.rejects(inflateZlib(encoded))
})

test('extraction rejects incomplete pairs, invalid lengths, and an invalid zlib header', async () => {
  const encoded = await encodeCarrier(everyByte, everyByte.subarray(0, 3))
  for (const offset of [0, 3, 5, 9]) {
    const malformed = encoded.slice()
    malformed[offset] ^= 1
    assert.equal(readCarrier(malformed).length, 0)
  }
  assert.equal(readCarrier(encoded.subarray(0, 18)).length, 0)
})

test('ordinary recompression removes the marked representation and preserves public bytes', async () => {
  const encoded = await encodeCarrier(ordinary, everyByte)
  const normalized = deflateSync(inflateSync(encoded))
  assert.equal(readCarrier(normalized).length, 0)
  assert.deepEqual(Uint8Array.from(inflateSync(normalized)), ordinary)
})

test('incompressible data respects the file-size bound across maximum stored block lengths', async () => {
  const decoded = randomBytes(131073)
  for (const length of [65535, 65536, 131073]) {
    const data = decoded.subarray(0, length)
    for (const size of [0, 1, 17]) {
      const payload = everyByte.subarray(0, size)
      const stream = await encodeCarrier(data, payload)
      assert.ok(stream.length <= storedZlibSize(length) + size * CARRIER_EXPANSION_BYTES)
      assert.deepEqual(inflateSync(stream), data)
      assert.deepEqual(readCarrier(stream), payload)
    }
  }
})
