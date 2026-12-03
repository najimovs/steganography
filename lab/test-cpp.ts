import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { imageCapacity } from '../src/image/index.ts'
import { payloadContentOverhead } from '../src/payload/content.ts'
import { payloadCapacity } from '../src/payload/index.ts'

test('C++ steganography exercises', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'steganolab-cpp-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  function compile(name: string) {
    const executable = join(dir, process.platform === 'win32' ? name + '.exe' : name)
    const source = fileURLToPath(new URL('./cpp/' + name + '.cpp', import.meta.url))
    const flags = ['-std=c++23', '-Wall', '-Wextra', '-Wpedantic', source, '-o', executable]
    const build = spawnSync(process.env.CXX || 'c++', flags, { encoding: 'utf8' })
    if (build.error) throw build.error
    assert.equal(build.status, 0, build.stderr)
    return executable
  }

  function run(executable: string, input: string, expectedStatus = 0) {
    const result = spawnSync(executable, [], { input: input + '\n', encoding: 'utf8' })
    if (result.error) throw result.error
    assert.equal(result.status, expectedStatus, result.stderr)
    return result.stdout.replaceAll('\r\n', '\n').trimEnd()
  }

  const calculator = compile('image_capacity')
  for (const [width, height] of [[1, 1], [7, 21], [10, 15], [1024, 1024], [4000, 4000]]) {
    await t.test(`${width} × ${height} opaque pixels`, () => {
      const pixels = new Uint8ClampedArray(width * height * 4).fill(255)
      const textBytes = Math.max(0, payloadCapacity(pixels) - payloadContentOverhead())
      const expected = `Text capacity: ${textBytes} UTF-8 bytes\nHidden image capacity: ${imageCapacity(pixels)} bytes`
      const output = run(calculator, `${width} ${height}`)
      assert.ok(output.endsWith(expected), output)
    })
  }

  await t.test('rejects more than 16 million pixels', () => {
    run(calculator, '4001 4000', 1)
  })

  await t.test('UTF-8 text fits exactly and exceeds a smaller capacity by one byte', () => {
    const executable = compile('text_size')
    const message = 'A é雪😀'
    const bytes = new TextEncoder().encode(message).length
    for (const capacity of [bytes, bytes - 1]) {
      const output = run(executable, `${message}\n${capacity}`)
      assert.ok(output.includes(`Text size: ${bytes} UTF-8 bytes`), output)
      assert.ok(output.includes(capacity === bytes ? 'The text fits.' : 'The text is too large.'), output)
    }
  })

  await t.test('stores and reads either bit while preserving the other channel bits', () => {
    const executable = compile('pixel_bits')
    for (const [channel, bit, updated] of [[126, 1, 127], [255, 0, 254]]) {
      const output = run(executable, `${channel} ${bit}`)
      assert.ok(output.includes(`Updated channel: ${updated}\n`), output)
      assert.ok(output.endsWith(`Stored bit: ${bit}`), output)
    }
  })
})
