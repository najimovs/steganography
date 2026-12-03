import assert from 'node:assert/strict'
import test from 'node:test'
import { packPayloadContent, payloadContentSize, unpackPayloadContent } from '../src/payload/content'

test('text capacity counts UTF-8 bytes and recovery preserves the BOM and whitespace', async () => {
  const text = '\uFEFF  Yaproq 🍃\n\u0000'
  const payload = { kind: 'text' as const, text }
  const length = 3 + Buffer.byteLength(text)
  assert.equal(payloadContentSize(payload), length)
  await assert.rejects(packPayloadContent(payload, length - 1), /needs/)
  const content = await packPayloadContent(payload, length)
  assert.deepEqual(unpackPayloadContent(content), { kind: 'payload-text', text })
})

test('file framing preserves Unicode names, arbitrary bytes, and named empty files', async () => {
  for (const bytes of [Uint8Array.of(0, 255, 128, 7), new Uint8Array()]) {
    const file = new File([bytes], 'o‘lchov.bin')
    const payload = { kind: 'file' as const, file }
    const capacity = 3 + Buffer.byteLength(file.name) + file.size
    assert.equal(payloadContentSize(payload), capacity)
    const content = await packPayloadContent(payload, capacity)
    const recovered = unpackPayloadContent(content)
    content.fill(0)
    assert.equal(recovered.kind, 'payload-file')
    assert.equal(recovered.name, file.name)
    assert.deepEqual(new Uint8Array(await recovered.file.arrayBuffer()), bytes)
  }
})

test('content decoding rejects invalid types, truncated names, and malformed UTF-8 text', () => {
  for (const content of [[], [2, 0, 0], [1, 0, 2, 65], [0, 0, 1, 65], [0, 0, 0, 255]]) {
    assert.throws(() => unpackPayloadContent(Uint8Array.from(content)))
  }
})
