import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { deflateSync, inflateSync } from 'node:zlib';
import { PDFArray, PDFDocument, PDFName, PDFRef, rgb } from 'pdf-lib';
import { AuthenticationError } from '../src/crypto';
import { openPdf } from '../src/pdf';
import { embedSecret, extractSecret } from '../src/steganography';

// This reader is deliberately limited to these fixtures. It checks exact offsets and
// declared lengths independently of the application, pdf-lib's recovery scanner or Poppler.
function integer(dict: string, key: string): number {
  const match = dict.match(new RegExp('/' + key + '\\s+(\\d+)\\b'));
  assert.ok(match, 'Missing /' + key);
  return Number(match[1]);
}

function array(dict: string, key: string): number[] | undefined {
  const match = dict.match(new RegExp('/' + key + '\\s*\\[([\\d\\s]+)\\]'));
  return match?.[1].trim().split(/\s+/).map(Number);
}

function streamAt(file: Buffer, offset: number, packedLengths = new Map<number, number>()) {
  const front = file.subarray(offset, offset + 4096).toString('latin1');
  const header = /^(\d+)\s+(\d+)\s+obj\s+(<<[\s\S]*?>>)\s*\bstream\r?\n/.exec(front);
  assert.ok(header, 'No stream object begins exactly at ' + offset);
  const id = Number(header[1]);
  const gen = Number(header[2]);
  const dict = header[3];
  const start = offset + header[0].length;
  const ref = /\/Length\s+(\d+)\s+0\s+R\b/.exec(dict);
  const length = ref ? packedLengths.get(Number(ref[1])) : integer(dict, 'Length');
  assert.ok(length !== undefined, 'Unresolved /Length');
  const end = start + length;
  const terminator = /^\s*endstream\s+endobj\b/.exec(file.subarray(end, end + 32).toString('latin1'));
  assert.ok(terminator, 'Incorrect stream /Length for object ' + id);
  return { id, gen, dict, bytes: file.subarray(start, end), end: end + terminator[0].length };
}

function xrefData(file: Buffer) {
  const tail = file.subarray(-100).toString('latin1').match(/startxref\s+(\d+)\s+%%EOF\s*$/);
  assert.ok(tail, 'Missing final startxref');
  const offset = Number(tail[1]);
  const stream = streamAt(file, offset);
  assert.match(stream.dict, /\/Type\s*\/XRef\b/);
  const widths = array(stream.dict, 'W');
  assert.equal(widths?.length, 3);
  const width = widths!.reduce((a, b) => a + b, 0);
  const size = integer(stream.dict, 'Size');
  const intervals = array(stream.dict, 'Index') ?? [0, size];
  const rowIds: number[] = [];
  for (let i = 0; i < intervals.length; i += 2) {
    for (let j = 0; j < intervals[i + 1]; j++) rowIds.push(intervals[i] + j);
  }
  assert.equal(new Set(rowIds).size, rowIds.length);
  let decoded = /\/FlateDecode\b/.test(stream.dict) ? inflateSync(stream.bytes) : stream.bytes;
  if (/\/Predictor\b/.test(stream.dict)) {
    assert.equal(integer(stream.dict, 'Predictor'), 12);
    assert.equal(integer(stream.dict, 'Columns'), width);
    assert.equal(decoded.length, rowIds.length * (width + 1));
    const rows = Buffer.alloc(width * rowIds.length);
    for (let row = 0; row < rowIds.length; row++) {
      const from = row * (width + 1);
      assert.equal(decoded[from], 2);
      for (let col = 0; col < width; col++) {
        const i = row * width + col;
        rows[i] = decoded[from + col + 1] + (row ? rows[i - width] : 0);
      }
    }
    decoded = rows;
  }
  assert.equal(decoded.length, width * rowIds.length);
  return { offset, stream, decoded, size, rowIds, width, widths: widths! };
}

function census(file: Buffer, packedLengths = new Map<number, number>()) {
  const info = xrefData(file);
  const direct = new Map<number, ReturnType<typeof streamAt>>();
  const packed = new Map<number, [number, number]>();
  const identity: [number, number, number, number][] = [];
  const offsets: [number, number][] = [];
  const containers = new Map<number, Buffer>();
  const free = new Set<number>();
  for (const [row, id] of info.rowIds.entries()) {
    let position = info.width * row;
    const [kind, a, b] = info.widths.map((width, index) => {
      const value = width ? info.decoded.readUIntBE(position, width) : Number(index === 0);
      position += width;
      return value;
    });
    assert.ok(id < info.size);
    if (kind === 0) {
      free.add(id);
    } else if (kind === 1) {
      const obj = streamAt(file, a, packedLengths);
      assert.equal(obj.id, id);
      assert.equal(obj.gen, b);
      direct.set(id, obj);
      offsets.push([a, id]);
    } else {
      assert.equal(kind, 2);
      packed.set(id, [a, b]);
    }
    identity.push([id, kind, kind === 1 ? 0 : a, b]);
  }
  assert.ok(free.has(0));
  assert.equal(direct.get(info.stream.id)?.end, info.stream.end, 'The xref stream must index itself');
  offsets.sort(([a], [b]) => a - b);
  assert.match(file.subarray(0, offsets[0][0]).toString('latin1'), /^%PDF-[^\n]+\n/);
  function checkGap(text: string) { assert.equal(text.replace(/%[^\r\n]*/g, '').trim(), ''); }
  checkGap(file.subarray(0, offsets[0][0]).toString('latin1'));
  const tail = file.subarray(direct.get(offsets.at(-1)![1])!.end).toString('latin1');
  const footer = /startxref\s+\d+\s+%%EOF\s*$/.exec(tail);
  assert.ok(footer);
  checkGap(tail.slice(0, footer.index));
  let count = 0;
  for (const [i, [offset, id]] of offsets.entries()) {
    const obj = direct.get(id)!;
    if (i + 1 < offsets.length) {
      checkGap(file.subarray(obj.end, offsets[i + 1][0]).toString('latin1'));
    }
    if (!/\/Type\s*\/ObjStm\b/.test(obj.dict)) continue;
    containers.set(id, file.subarray(offset, obj.end));
    const raw = inflateSync(obj.bytes);
    const first = integer(obj.dict, 'First');
    const pairs = raw.subarray(0, first).toString('ascii').trim().split(/\s+/).map(Number);
    const n = integer(obj.dict, 'N');
    assert.equal(pairs.length, 2 * n);
    for (let j = 0; j < n; j++) {
      assert.deepEqual(packed.get(pairs[2 * j]), [id, j]);
      const body = first + pairs[2 * j + 1];
      const next = j + 1 < n ? first + pairs[2 * j + 3] : raw.length;
      assert.ok(first <= body && body < next && next <= raw.length);
      const packedLength = packedLengths.get(pairs[2 * j]);
      if (packedLength !== undefined) assert.equal(raw.subarray(body, next).toString('ascii').trim(), String(packedLength));
      count++;
    }
  }
  assert.equal(count, packed.size, 'Each type-2 xref entry must resolve to a packed object');
  assert.ok(packed.size > 0 && containers.size > 0);
  return { ...info, direct, packed, identity, containers };
}

async function defaultSave(signed = false) {
  const pdf = await PDFDocument.create();
  const carrierIds: number[] = [];
  let signatureId: number | undefined;
  if (signed) {
    const signature = pdf.context.register(pdf.context.obj({ Type: 'Sig', ByteRange: [0, 0, 0, 0] }));
    signatureId = signature.objectNumber;
    pdf.catalog.set(PDFName.of('Perms'), pdf.context.obj({ DocMDP: signature }));
  }
  for (let index = 0; index < 2; index++) {
    const page = pdf.addPage([144, 112]);
    page.drawText('Public page ' + (index + 1), { x: 6, y: 90, size: 12 });
    page.drawRectangle({ x: 12 + index * 15, y: 16, width: 24, height: 18, color: rgb(0.1, 0.3, 0.65) });
    const commands = ('q 0.3 0.4 0.6 rg ' + (14 + index) + ' 44 8 9 re f Q\n').repeat(240);
    const ref = pdf.context.register(pdf.context.flateStream(commands));
    page.node.addContentStream(ref);
    const contents = page.node.Contents();
    assert.ok(contents instanceof PDFArray);
    for (const value of contents.asArray()) {
      assert.ok(value instanceof PDFRef);
      carrierIds.push(value.objectNumber);
    }
  }
  return { file: Buffer.from(await pdf.save()), carrierIds, signatureId };
}

function replaceXref(file: Buffer, dict: string, bytes: Buffer) {
  const { offset, stream } = xrefData(file);
  const updated = dict.replace(/\/Length\s+\d+/, '/Length ' + bytes.length);
  return Buffer.concat([
    file.subarray(0, offset), Buffer.from(stream.id + ' ' + stream.gen + ' obj\n' + updated + '\nstream\n'),
    bytes, Buffer.from('\nendstream\nendobj\n\nstartxref\n' + offset + '\n%%EOF'),
  ]);
}

function raster(file: Buffer, page: number) {
  const rendered = spawnSync('pdftoppm',
    ['-r', '72', '-f', String(page), '-l', String(page), '-singlefile', '-'], { input: file });
  assert.equal(rendered.status, 0, rendered.stderr.toString());
  assert.equal(rendered.stderr.toString(), '', 'Poppler must open without repairing structure');
  assert.match(rendered.stdout.subarray(0, 20).toString('ascii'), /^P6\s+144 112/);
  return rendered.stdout;
}

test('default-saved pdf-lib PDF retains its full object census and decrypts after xref offsets outgrow two bytes', async t => {
  const { file, carrierIds } = await defaultSave();
  const before = census(file);
  assert.equal(before.widths[1], 2);
  const secret = '🏔 Terrain notes — '.repeat(290);
  const result = Buffer.from(await embedSecret(file, secret, 'Archa 17'));
  assert.equal(await extractSecret(result, 'Archa 17'), secret);
  await assert.rejects(extractSecret(result, 'Archa 71'), AuthenticationError);
  const after = census(result);
  assert.ok(after.offset > 0xffff && after.widths[1] >= 3);
  assert.equal(after.size, before.size);
  assert.equal(after.stream.id, before.stream.id);
  assert.deepEqual(after.identity, before.identity);
  assert.deepEqual(after.containers, before.containers);
  assert.equal(carrierIds.length, 4);
  let changed = 0;
  for (const id of carrierIds) {
    const original = before.direct.get(id)!.bytes;
    const rewritten = after.direct.get(id)!.bytes;
    assert.deepEqual(inflateSync(rewritten), inflateSync(original));
    if (!original.equals(rewritten)) changed++;
  }
  assert.ok(changed >= 3, 'Exercise a single encrypted payload spanning both pages');
  assert.deepEqual((await openPdf(result)).streams.map(s => s.id), carrierIds);
  await t.test('Poppler renders both pages pixel-identically', { skip: !!spawnSync('pdftoppm', ['-v']).error }, () => {
    for (const page of [1, 2]) assert.deepEqual(raster(file, page), raster(result, page));
  });
});

test('opens and rewrites a Flate xref stream with PNG Up row prediction', async () => {
  const { file, carrierIds } = await defaultSave();
  const src = xrefData(file);
  const rows = Buffer.alloc(src.rowIds.length * (src.width + 1));
  for (let row = 0; row < src.rowIds.length; row++) {
    const start = row * (src.width + 1);
    rows[start] = 2;
    for (let col = 0; col < src.width; col++) {
      const i = row * src.width + col;
      rows[start + 1 + col] = src.decoded[i] - (row ? src.decoded[i - src.width] : 0);
    }
  }
  const params = '/DecodeParms << /Predictor 12 /Columns ' + src.width + ' >>';
  const predicted = replaceXref(file, src.stream.dict.replace('/FlateDecode', '/FlateDecode ' + params), deflateSync(rows));
  const before = census(predicted);
  const doc = await openPdf(predicted);
  const first = doc.streams[0];
  const replacement = deflateSync(inflateSync(first.bytes), { level: 0 });
  const output = census(Buffer.from(await doc.rewrite(new Map([[first.id, replacement]]))));
  assert.equal(first.id, carrierIds[0]);
  assert.deepEqual(output.identity, before.identity);
  assert.deepEqual(output.containers, before.containers);
  assert.deepEqual(output.direct.get(first.id)!.bytes, replacement);
});

test('rejects signatures packed in an object stream and xrefs pointing to the wrong packed slot', async () => {
  const signed = await defaultSave(true);
  assert.ok(census(signed.file).packed.has(signed.signatureId!));
  await assert.rejects(openPdf(signed.file), /signed|signature/i);

  const { file } = await defaultSave();
  const src = census(file);
  const [[a, first], [b, second]] = [...src.packed];
  assert.equal(first[0], second[0]);
  const rows = Buffer.from(src.decoded);
  const column = src.widths[0] + src.widths[1];
  rows.writeUIntBE(second[1], src.rowIds.indexOf(a) * src.width + column, src.widths[2]);
  rows.writeUIntBE(first[1], src.rowIds.indexOf(b) * src.width + column, src.widths[2]);
  const mismatch = replaceXref(file, src.stream.dict, deflateSync(rows));
  await assert.rejects(openPdf(mismatch), /object stream|packed|compressed object|type.?2/i);
});

function earlyXrefFixture() {
  const operators = Buffer.from('0.4 0.5 0.6 rg 12 20 35 25 re f\n'.repeat(35));
  const paint = deflateSync(operators);
  const members: [number, string][] = [
    [1, '<< /Type /Catalog /Pages 2 0 R >>'],
    [2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>'],
    [3, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 144 112] /Resources <<>> /Contents [5 0 R 12 0 R] >>'],
    [6, String(paint.length)],
  ];
  let body = '';
  let pairs = '';
  for (const [id, value] of members) {
    pairs += id + ' ' + body.length + ' ';
    body += value + '\n';
  }
  function stream(id: number, dict: string, bytes: Buffer) {
    return Buffer.concat([Buffer.from(id + ' 0 obj\n<< ' + dict + ' >>\nstream\n'), bytes, Buffer.from('\nendstream\nendobj\n')]);
  }
  const containerBytes = deflateSync(Buffer.from(pairs + body));
  const container = stream(11, '/Type /ObjStm /N 4 /First ' + pairs.length +
    ' /Length ' + containerBytes.length + ' /Filter /FlateDecode', containerBytes);
  const painted = stream(5, '/Filter /FlateDecode /Length 6 0 R', paint);
  const plain = stream(12, '/Length 4', Buffer.from('q Q\n'));
  const ids = [0, 1, 2, 3, 5, 6, 7, 11, 12];
  const data = Buffer.alloc(7 * ids.length);
  const xrefDict = '/Type /XRef /Root 1 0 R /Size 13 /W [1 4 2] /Index [0 4 5 3 11 2] /Length ' + data.length;
  const header = Buffer.from('%PDF-1.7\n%\x81\x82\x83\x84\n', 'latin1');
  const comment = '% Keep this inter-object comment when relocating the xref.';
  const separator = Buffer.from(comment + '\n');
  const paintOffset = header.length + stream(7, xrefDict, data).length + separator.length;
  const offsets = new Map([[7, header.length], [5, paintOffset], [11, paintOffset + painted.length],
    [12, paintOffset + painted.length + container.length]]);
  for (const [row, id] of ids.entries()) {
    const position = 7 * row;
    const slot = members.findIndex(([num]) => num === id);
    data[position] = id === 0 ? 0 : slot < 0 ? 1 : 2;
    data.writeUInt32BE(id === 0 ? 0 : slot < 0 ? offsets.get(id)! : 11, position + 1);
    data.writeUInt16BE(id === 0 ? 65535 : Math.max(0, slot), position + 5);
  }
  const file = Buffer.concat([header, stream(7, xrefDict, data), separator, painted, container, plain,
    Buffer.from('startxref\n' + header.length + '\n%%EOF\n')]);
  return { file, operators, packedLengths: new Map([[6, paint.length]]), plain, comment };
}

test('relocates an early sparse xref and resolves page /Length through a packed numeric object', async () => {
  const { file, operators, packedLengths, plain, comment } = earlyXrefFixture();
  const before = census(file, packedLengths);
  assert.equal(before.stream.id, 7);
  assert.match(before.direct.get(5)!.dict, /\/Length 6 0 R/);
  assert.deepEqual(before.packed.get(6), [11, 3]);
  assert.deepEqual(before.rowIds, [0, 1, 2, 3, 5, 6, 7, 11, 12]);
  const secret = 'Reopen after changing the xref location.';
  const output = Buffer.from(await embedSecret(file, secret, 'Archa'));
  const after = census(output, packedLengths);
  assert.ok(before.offset < file.indexOf('5 0 obj') && after.offset > output.indexOf('12 0 obj'));
  assert.deepEqual(after.identity, before.identity);
  assert.deepEqual(after.containers, before.containers);
  assert.deepEqual(inflateSync(after.direct.get(5)!.bytes), operators);
  assert.ok(output.includes(plain));
  assert.equal(output.toString('latin1').split(comment).length, 2);
  assert.equal(await extractSecret(output, 'Archa'), secret);
});
