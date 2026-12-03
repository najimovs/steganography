import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { performance } from 'node:perf_hooks'
import { deflateSync, inflateSync } from 'node:zlib'
import { readCarrier } from '../src/deflate'
import { openPdf } from '../src/pdf'
import { embedSecret, extractSecret, inspectPdf } from '../src/steganography'

const path = process.argv[2] ?? 'public/sample/terrain-study.pdf'
const source = await readFile(path)
const original = await openPdf(source)
const { capacityBytes } = await inspectPdf(source)
const markedBefore = original.streams.filter(stream => readCarrier(stream.bytes).length > 0).length
console.log(`${path} • ${source.length} file bytes • ${capacityBytes} available UTF-8 bytes`)
console.log(`${markedBefore} of ${original.streams.length} eligible streams contain the recognizable block pattern in the input.`)

if (!capacityBytes) throw new Error('The sample needs at least one byte of secret text capacity.')
const rows = []
for (const size of new Set([1, Math.min(capacityBytes, 64), Math.min(capacityBytes, 4096)])) {
  const message = 'x'.repeat(size)
  const password = 'local-benchmark'
  const start = performance.now()
  const output = await embedSecret(source, message, password)
  const embedMs = performance.now() - start
  const recoverStart = performance.now()
  assert.equal(await extractSecret(output, password), message)
  const recoverMs = performance.now() - recoverStart

  const modified = await openPdf(output)
  assert.deepEqual(modified.streams.map(stream => stream.id), original.streams.map(stream => stream.id))
  let markedAfter = 0
  let recognizableBytes = 0
  const normalized = new Map<number, Uint8Array>()
  for (let i = 0; i < modified.streams.length; i++) {
    const stream = modified.streams[i]
    const publicBytes = inflateSync(stream.bytes)
    assert.deepEqual(publicBytes, inflateSync(original.streams[i].bytes))
    const marked = readCarrier(stream.bytes).length
    if (marked > 0) {
      markedAfter++
      recognizableBytes += marked
      normalized.set(stream.id, deflateSync(publicBytes))
    }
  }
  const recompressed = await openPdf(await modified.rewrite(normalized))
  const markedAfterRecompression = recompressed.streams.filter(stream => readCarrier(stream.bytes).length > 0).length
  assert.ok(markedAfter > 0)
  assert.equal(markedAfterRecompression, 0)

  rows.push({
    'Message (B)': size,
    'Output (B)': output.length,
    'Change (B)': output.length - source.length,
    'Embed (ms)': Math.round(embedMs),
    'Recover (ms)': Math.round(recoverMs),
    'Marked streams': markedAfter,
    'Readable frame (B)': recognizableBytes,
    'Marked after recompression': markedAfterRecompression,
  })
}
console.table(rows)
console.log('Decoded stream equality and password recovery passed for every row. Timings include Argon2id.')
