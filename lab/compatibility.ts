import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { inflateSync } from 'node:zlib'
import { AuthenticationError } from '../src/crypto'
import { openPdf } from '../src/pdf'
import { embedSecret, extractSecret, inspectPdf, InsufficientCapacityError } from '../src/steganography'

type Expected = { capacity: number } | { rejection: string }

interface Sample {
  label: string
  file: string
  sha256: string
  expected: Expected
}

const samples: Sample[] = [
  {
    label: 'Microsoft Word 2016', file: 'word.pdf',
    sha256: 'f0d3b0e32007d4b385b8d31bd759ce0b3ec8a465d48dc7471b99faf5d8bd3b57',
    expected: { capacity: 179 },
  },
  {
    label: 'Microsoft Word 2007 (hybrid)', file: 'word-hybrid.pdf',
    sha256: '336be0fb3c30d93a6f625c120f7e00b9419bccc2cc09a74a222f2c3f5869af7c',
    expected: { rejection: 'Incremental or hybrid-reference PDFs are unsupported.' },
  },
  {
    label: 'LibreOffice Writer', file: 'libreoffice-writer.pdf',
    sha256: 'dff8cc7d01ad6756709fb06b4ad701fec1765a9cfee84a3b0141f93482d072b9',
    expected: { capacity: 1598 },
  },
  {
    label: 'Google Chrome print', file: 'chrome-surface-observations.pdf',
    sha256: '7d141750d5e72afa49599b647b349d825c75a9e4759033bbb2804d49a7eceae1',
    expected: { capacity: 9134 },
  },
  {
    label: 'Synthetic scan (one image, no OCR)', file: 'scan-ridge-profile.pdf',
    sha256: '1614534d917ebc63ca8aecdd6463493c6aac72c73421d4a2923eb6409fc9f666',
    expected: { capacity: 0 },
  },
]

const message = 'Field note — tog‘ 🏔'
const password = 'compatibility-test-password'
const fixtures = new URL('./fixtures/', import.meta.url)

function poppler(command: string, args: string[], input: Uint8Array) {
  const result = spawnSync(command, args, {
    input, encoding: 'buffer', maxBuffer: 32 * 1024 * 1024, timeout: 30_000,
    env: { ...process.env, LC_ALL: 'C' },
  })
  if (result.error) throw result.error
  assert.equal(result.status, 0, command + ' failed: ' + result.stderr.toString())
  assert.equal(result.stderr.toString().trim(), '', command + ' emitted a diagnostic: ' + result.stderr.toString())
  return result.stdout
}

function pdfInfo(bytes: Uint8Array) {
  const text = poppler('pdfinfo', ['-enc', 'UTF-8', '-'], bytes).toString('utf8')
  const pages = Number(/^Pages:\s+(\d+)$/m.exec(text)?.[1])
  const producer = /^Producer:[ \t]*(.+)$/m.exec(text)?.[1]?.trim()
  assert.ok(Number.isSafeInteger(pages) && pages > 0, 'Missing page count')
  assert.ok(producer, 'Missing PDF Producer field')
  return { pages, producer }
}

function pagePixels(bytes: Uint8Array, page: number) {
  const which = String(page)
  const image = poppler('pdftoppm', ['-r', '96', '-f', which, '-l', which, '-singlefile', '-'], bytes)
  const header = /^P6\s+(\d+)\s+(\d+)\s+255\s/.exec(image.subarray(0, 64).toString('ascii'))
  assert.ok(header, 'Missing RGB page raster')
  assert.equal(image.length - header[0].length, Number(header[1]) * Number(header[2]) * 3)
  return image
}

async function checkSample(sample: Sample): Promise<string[]> {
  const bytes = await readFile(new URL(sample.file, fixtures))
  assert.equal(createHash('sha256').update(bytes).digest('hex'), sample.sha256, 'Fixture checksum changed')
  const { pages, producer } = pdfInfo(bytes)
  const originals = Array.from({ length: pages }, (_, index) => pagePixels(bytes, index + 1))
  const row = ['[' + sample.label + '](fixtures/' + sample.file + ')', producer, String(pages)]
  if ('rejection' in sample.expected) {
    const { rejection } = sample.expected
    await assert.rejects(inspectPdf(bytes), { message: rejection })
    await assert.rejects(embedSecret(bytes, message, password), { message: rejection })
    return [...row, '—', '—', '—', rejection]
  }

  const { capacityBytes } = await inspectPdf(bytes)
  assert.equal(capacityBytes, sample.expected.capacity, 'Usable UTF-8 capacity changed')
  // Exercise a real attempted write at the boundary for every supported layout.
  const tooLarge = 'x'.repeat(capacityBytes + 1)
  let limitReason = ''
  await assert.rejects(embedSecret(bytes, tooLarge, password), (error: unknown) => {
    assert.ok(error instanceof InsufficientCapacityError)
    assert.equal(error.capacityBytes, capacityBytes)
    assert.equal(error.requiredBytes, capacityBytes + 1)
    limitReason = error.message
    return true
  })
  if (!capacityBytes) {
    return [...row, '0', '—', '—', limitReason]
  }

  const modified = await embedSecret(bytes, message, password)
  assert.equal(await extractSecret(modified, password), message)
  await assert.rejects(extractSecret(modified, password + '!'), AuthenticationError)
  const original = await openPdf(bytes)
  const rewritten = await openPdf(modified)
  assert.deepEqual(rewritten.streams.map(s => s.id), original.streams.map(s => s.id))
  for (const [i, stream] of rewritten.streams.entries()) {
    assert.ok(inflateSync(stream.bytes).equals(inflateSync(original.streams[i].bytes)), 'Decoded page content changed')
  }

  assert.deepEqual(pdfInfo(modified), { pages, producer })
  for (const [index, originalPixels] of originals.entries()) {
    const page = index + 1
    assert.ok(originalPixels.equals(pagePixels(modified, page)), 'Pixel mismatch on page ' + page)
  }
  return [...row, String(capacityBytes), 'Pass', pages + '/' + pages, 'Embedded and recovered.']
}

const args = process.argv.slice(2)
if (args.length && !(args.length === 1 && args[0] === '--write-report')) {
  throw new Error('Usage: pnpm test:compat [--write-report]')
}
const rows = [
  ['Sample', 'PDF producer', 'Pages', 'Capacity (UTF-8 bytes)', 'Recovery', 'Identical pages', 'Outcome'],
  ['---', '---', '---:', '---:', '---', '---:', '---'],
]
for (const sample of samples) {
  try {
    rows.push(await checkSample(sample))
  } catch (cause) {
    throw new Error(sample.file + ' failed compatibility verification.', { cause })
  }
}
const report = [
  '# PDF compatibility results',
  '',
  'Run `pnpm test:compat` with Poppler (`pdfinfo` and `pdftoppm`) on the path. The suite runs offline against the pinned input files. Use `pnpm test:compat --write-report` to refresh this table after a successful run.',
  '',
  ...rows.map(row => '| ' + row.map(cell => cell.replaceAll('|', '\\|')).join(' | ') + ' |'),
  '',
  'Capacity is usable UTF-8 plaintext space after the encrypted envelope overhead. The suite checks each input checksum and asks Poppler to open and render every source page. For each successful embedding it compares the original and output page counts, inflated carrier bytes, and all RGB pixels at 96 dpi. It also recovers a Unicode message, checks rejection of a wrong password, and checks rejection of a message one byte over capacity.',
  '',
  'A dash in the capacity column means inspection rejected the layout. A zero means inspection succeeded and the document has insufficient usable space. In both cases the suite verifies the rejection reason and there is no output PDF to compare. Results apply to these files and export settings.',
  '',
  'The scan is a generated full-page raster without OCR. Its image bytes are outside the page-content carrier set. Source files, export settings, and provenance are documented for [Microsoft Word](fixtures/word-source.md), [LibreOffice Writer](fixtures/libreoffice-source.md), and the [Chrome and scan fixtures](fixtures/local-sources.md).',
  '',
].join('\n')
if (args.includes('--write-report')) await writeFile(new URL('./compatibility.md', import.meta.url), report)
process.stdout.write(report)
