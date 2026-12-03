import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { deflateSync, inflateSync } from "node:zlib";
import { PDFDocument } from "pdf-lib";
import { encodeCarrier } from "../src/deflate";
import { openPdf } from "../src/pdf/index";
import { readClassicXref } from "../src/pdf/classic-xref";

function stream(bytes: Uint8Array, dictionary: string) {
  return Buffer.concat([Buffer.from(`<< ${dictionary} >>\r\nstream\r\n`), bytes, Buffer.from("\r\nendstream")]);
}

const paint = Buffer.from("0.2 0.4 0.6 rg\n10 10 40 50 re f\n");
const compressed = deflateSync(paint, { level: 1 });

function fixture(options: {
  trailer?: string; extra?: string; carrier?: Uint8Array; declaredLength?: number; lengthToken?: string;
} = {}) {
  const carrier = options.carrier ?? compressed;
  const length = options.declaredLength ?? carrier.length;
  // Both pages reference object 4; object 7 is a private stream of the same
  // size and encoding. Only the painted page content is a candidate.
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count 2 /Kids [3 0 R 8 0 R] >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Resources <<>> /Contents 6 0 R >>",
    stream(carrier, `/Filter [/FlateDecode] /Length ${options.lengthToken ?? "5 0 R"} % preserve this comment\r\n`),
    String(length),
    "[4 3 R]",
    stream(compressed, `/Filter /FlateDecode /Length ${compressed.length}`),
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Resources <<>> /Contents 4 3 R >>",
    options.extra ?? "<< /Subject (xref startxref endstream endobj) >>",
  ];
  const chunks = [Buffer.from("%PDF-1.7\r\n")];
  const offsets = [0];
  let pos = chunks[0].length;
  for (const [i, object] of objects.entries()) {
    offsets.push(pos);
    const entry = Buffer.concat([
      Buffer.from(`${i + 1} ${i === 3 ? 3 : 0} obj\r\n`), Buffer.from(object), Buffer.from("\r\nendobj\r\n"),
    ]);
    pos += entry.length;
    chunks.push(entry);
    if (i === 3) {
      const comment = Buffer.from("% Inter-object comment with endstream and /Length.\r\n");
      chunks.push(comment);
      pos += comment.length;
    }
  }
  const row = (id: number) => `${String(offsets[id]).padStart(10, "0")} ${id === 4 ? "00003" : "00000"} n\r\n`;
  const table = "xref\r\n0 5\r\n0000000000 65535 f\r\n" + [1, 2, 3, 4].map(row).join("")
    + "5 5\r\n" + [5, 6, 7, 8, 9].map(row).join("");
  chunks.push(Buffer.from(`${table}trailer\r\n<< /Size 10 /Root 1 0 R /Info 9 0 R ${options.trailer ?? ""} >>\r\nstartxref\r\n${pos}\r\n%%EOF\r\n`));
  return Buffer.concat(chunks);
}

test("rewrites shared Flate page content once and preserves other objects, references and decoded bytes", async () => {
  const source = fixture();
  const pdf = await openPdf(source);
  assert.deepEqual(pdf.streams.map((s) => s.id), [4]);
  assert.deepEqual(Buffer.from(pdf.streams[0].bytes), compressed);
  assert.deepEqual(Buffer.from(await pdf.rewrite(new Map())), source);
  await assert.rejects(pdf.rewrite(new Map([[7, compressed]])), /page-content/);
  const replacement = deflateSync(paint, { level: 0 });
  const rewritten = await pdf.rewrite(new Map([[4, replacement]]));
  const reopened = await openPdf(rewritten);
  assert.deepEqual(Buffer.from(reopened.streams[0].bytes), replacement);
  assert.deepEqual(inflateSync(reopened.streams[0].bytes), paint);
  const before = readClassicXref(source);
  const after = readClassicXref(rewritten);
  assert.deepEqual(before.entries.map(({ id, generation }) => [id, generation]), after.entries.map(({ id, generation }) => [id, generation]));
  for (const [i, entry] of before.entries.entries()) {
    if (entry.id === 4) continue;
    const oldObject = source.subarray(entry.offset, before.entries[i + 1]?.offset ?? before.offset);
    const newObject = rewritten.subarray(after.entries[i].offset, after.entries[i + 1]?.offset ?? after.offset);
    assert.deepEqual(Buffer.from(newObject), oldObject);
  }
  const ordinaryReader = await PDFDocument.load(rewritten, { updateMetadata: false });
  assert.equal(ordinaryReader.getPageCount(), 2);
  assert.equal(ordinaryReader.context.enumerateIndirectObjects().length, 9);
});

test("uses declared stream extent even when compressed bytes contain literal PDF terminators", async () => {
  const text = Buffer.from("% stream\nendstream\nendobj\nstream\n and /Length 23\nq Q\n");
  const carrier = deflateSync(text, { level: 0 });
  assert.ok(carrier.includes(Buffer.from("endstream")));
  const encoded = deflateSync(text, { level: 9 });
  for (const lengthToken of ["5 0 R", "+" + String(carrier.length).padStart(4, "0")]) {
    const input = fixture({ carrier, lengthToken });
    const opened = await openPdf(input);
    const output = Buffer.from(await opened.rewrite(new Map([[4, encoded]])));
    const slot = (pdf: Buffer) => {
      const info = readClassicXref(pdf);
      const index = info.entries.findIndex((entry) => entry.id === 4);
      return pdf.subarray(info.entries[index].offset, info.entries[index + 1].offset).toString("latin1");
    };
    // Dictionary spelling, comments, the end-of-stream marker and the trailing
    // inter-object bytes must survive exactly. Only /Length and data change.
    const expected = slot(input).replace("/Length " + lengthToken, "/Length " + encoded.length)
      .replace(carrier.toString("latin1"), () => encoded.toString("latin1"));
    assert.equal(slot(output), expected);
    assert.ok(output.length <= input.length + opened.rewriteOverheadBytes + Math.max(0, encoded.length - carrier.length));
  }
  await assert.rejects(openPdf(fixture({ carrier, declaredLength: carrier.length - 3 })), /stream length/i);
});

test("opens ordinary pdf-lib classic PDFs and skips non-Flate streams", async () => {
  const source = await PDFDocument.create();
  const page = source.addPage();
  page.drawText("Visible public content");
  const raw = source.context.register(source.context.stream("q Q"));
  page.node.addContentStream(raw);
  const pdf = await openPdf(await source.save({ useObjectStreams: false }));
  assert.equal(pdf.streams.length, 1);
  assert.notEqual(pdf.streams[0].id, raw.objectNumber);
  assert.match(inflateSync(pdf.streams[0].bytes).toString(), /\bBT\b/);
});

test("rejects unsafe PDF structures and invalid offsets explicitly", async () => {
  await assert.rejects(openPdf(fixture({ trailer: "/Prev 111" })), /incremental/i);
  await assert.rejects(openPdf(fixture({ trailer: "/E#6ecrypt 4 3 R" })), /encrypted/i);
  await assert.rejects(openPdf(fixture({ extra: "<< /V << /ByteRange [0 11 12 13] >> >>" })), /signed/i);
  await assert.rejects(openPdf(fixture({ extra: "<< /Linearized 1 >>" })), /linearized/i);
  const broken = fixture();
  const xref = readClassicXref(broken);
  broken.set(Buffer.from("0000000000"), xref.entries[2].rowOffset);
  await assert.rejects(openPdf(broken), /wrong PDF object/);
});

test("distinguishes an empty revision from a single classic table missing object zero", async () => {
  const base = fixture();
  const previous = readClassicXref(base).offset;
  for (const key of ["/Pr#65v", "/XRefStm"]) {
    const update = `xref\r\n0 0\r\ntrailer\r\n<< /Size 10 ${key} ${previous} >>\r\nstartxref\r\n${base.length}\r\n%%EOF\r\n`;
    await assert.rejects(openPdf(Buffer.concat([base, Buffer.from(update)])), /Incremental or hybrid-reference PDFs are unsupported/);
  }

  // Neither a string nor a nested dictionary entry is a revision pointer.
  const single = fixture({ trailer: "/Note (/Prev) /Private << /XRefStm 123 >>" });
  const missingHead = single.toString("latin1").replace("0 5\r\n0000000000 65535 f\r\n", "1 4\r\n");
  await assert.rejects(openPdf(Buffer.from(missingHead, "latin1")), /lacks the required free-list head/);
});

const popplerInstalled = !spawnSync("pdftoppm", ["-v"]).error;
test("Poppler renders each rewritten page pixel-identically", { skip: !popplerInstalled }, async () => {
  const source = fixture();
  const pdf = await openPdf(source);
  const encoded = await encodeCarrier(paint, Uint8Array.of(0, 255, 63, 4));
  const result = await pdf.rewrite(new Map([[4, encoded]]));
  for (const page of ["1", "2"]) {
    const render = (bytes: Uint8Array) => {
      const raster = spawnSync("pdftoppm", ["-r", "72", "-f", page, "-l", page, "-singlefile", "-"], { input: bytes });
      assert.equal(raster.status, 0, raster.stderr.toString());
      assert.match(raster.stdout.subarray(0, 20).toString("latin1"), /^P6\s+100 100/);
      return raster.stdout;
    };
    assert.deepEqual(render(source), render(result));
  }
});
