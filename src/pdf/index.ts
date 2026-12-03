import {
  PDFArray, PDFContext, PDFDict, PDFName, PDFNumber, PDFObject,
  PDFRawStream, PDFRef,
} from "pdf-lib/es/core/index.js";
import { readClassicXref } from "./classic-xref";
import { readFooter, type PdfFooter } from "./xref-common";
import { readXrefStream } from "./xref-stream";
import { readObjectStream } from "./object-stream";
import { IndirectObjectParser, type StreamPosition } from "./syntax";
import { MAX_PDF_BYTES } from "./limits";
export { MAX_PDF_BYTES } from "./limits";

export interface PdfCarrierDocument {
  readonly rewriteOverheadBytes: number;
  readonly streams: readonly { id: number; bytes: Uint8Array }[];
  rewrite(replacements: ReadonlyMap<number, Uint8Array>): Promise<Uint8Array>;
}

function ensureFileSize(size: number) {
  if (size > MAX_PDF_BYTES) throw new Error("The PDF exceeds the 64 MiB file size limit.");
}

const name = PDFName.of;
const encoder = new TextEncoder();

function checkStructure(value: PDFObject) {
  const pending = [value];
  while (pending.length) {
    const item = pending.pop()!;
    if (item instanceof PDFDict) {
      const dict = item;
      if (dict.has(name("Linearized"))) throw new Error("Linearized PDFs are unsupported.");
      if (dict.has(name("ByteRange")) || dict.get(name("Type")) === name("Sig")) {
        throw new Error("Digitally signed PDFs cannot be modified.");
      }
      for (const child of dict.values()) pending.push(child);
    } else if (item instanceof PDFArray) {
      for (const child of item.asArray()) pending.push(child);
    }
    // Indirect references are examined individually from the cross-reference table.
  }
}

function collectPageStreams(context: PDFContext, catalog: PDFDict) {
  const carriers = new Map<number, PDFRawStream>();
  const visited = new Set<PDFObject>();
  const pending = [catalog.lookup(name("Pages"), PDFDict)];
  while (pending.length) {
    const node = pending.pop()!;
    if (visited.has(node)) throw new Error("The PDF page tree contains a repeated node.");
    visited.add(node);
    const type = node.get(name("Type"));
    if (type === name("Pages")) {
      for (const child of node.lookup(name("Kids"), PDFArray).asArray()) {
        pending.push(context.lookup(child, PDFDict));
      }
      continue;
    }
    if (type !== name("Page")) throw new Error("Unexpected object in the PDF page tree.");
    const contents = node.get(name("Contents"));
    if (!contents) continue;
    const resolved = context.lookup(contents);
    const references = resolved instanceof PDFArray ? resolved.asArray() : [contents];
    for (const ref of references) {
      const stream = context.lookup(ref);
      if (!(ref instanceof PDFRef) || !(stream instanceof PDFRawStream)) {
        throw new Error("Invalid reference to PDF page content.");
      }
      const type = stream.dict.get(name("Type"));
      if (type === name("ObjStm") || type === name("XRef")) {
        throw new Error("A PDF structural stream cannot be page content.");
      }
      if (stream.dict.has(name("F"))) continue;
      const filter = stream.dict.lookup(name("Filter"));
      const singleFilter = filter instanceof PDFArray && filter.size() === 1 ? filter.lookup(0) : filter;
      if (singleFilter !== name("FlateDecode")) continue;
      carriers.set(ref.objectNumber, stream);
    }
  }
  return carriers;
}

function concatenate(chunks: Uint8Array[]) {
  const size = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  ensureFileSize(size);
  const result = new Uint8Array(size);
  let pos = 0;
  for (const chunk of chunks) {
    result.set(chunk, pos);
    pos += chunk.length;
  }
  return result;
}

async function readDirectory(bytes: Uint8Array, footer: PdfFooter, context: PDFContext) {
  if (bytes[footer.offset] !== 0x78) { // A classic table begins with "xref".
    const xref = await readXrefStream(bytes, footer, context);
    return { ...xref, bodyEnd: footer.footerOffset };
  }
  const table = readClassicXref(bytes, footer, context);
  const { trailer } = table;
  const size = trailer.get(name("Size"));
  if (!(size instanceof PDFNumber) || !Number.isSafeInteger(size.asNumber()) || size.asNumber() < table.minimumSize) {
    throw new Error("The PDF trailer has an invalid cross-reference size.");
  }
  return {
    id: undefined, entries: table.entries, trailer, bodyEnd: footer.offset, serialize: table.serialize,
    compressed: new Map<number, { streamId: number; index: number }>(), rewriteOverheadBytes: 0,
  };
}

type Directory = Awaited<ReturnType<typeof readDirectory>>;
type LocatedStream = StreamPosition & { ref: PDFRef; dict: PDFDict; end: number };

function resolveStream(bytes: Uint8Array, context: PDFContext, location: LocatedStream) {
  const { ref, dict, dataStart, end } = location;
  const length = dict.lookup(name("Length"), PDFNumber).asNumber();
  if (!Number.isSafeInteger(length) || length < 0 || dataStart + length > end) {
    throw new Error("The PDF stream length is inconsistent.");
  }
  const dataEnd = dataStart + length;
  const parser = new IndirectObjectParser(bytes.subarray(dataEnd, end), context);
  const objectEnd = dataEnd + parser.requireStreamEnd();
  const contents = bytes.subarray(dataStart, dataEnd);
  context.assign(ref, PDFRawStream.of(dict, contents));
  return { contents, objectEnd };
}

async function resolveObjects(bytes: Uint8Array, context: PDFContext, directory: Directory) {
  const positions = new Map<number, LocatedStream>();
  for (const [i, entry] of directory.entries.entries()) {
    const end = directory.entries[i + 1]?.offset ?? directory.bodyEnd;
    if (end <= entry.bodyOffset) throw new Error("PDF object extents overlap.");
    const parser = new IndirectObjectParser(bytes.subarray(entry.bodyOffset, end), context);
    const { object, position } = parser.readBody();
    checkStructure(object);
    const ref = PDFRef.of(entry.id, entry.generation);
    context.assign(ref, object);
    if (object instanceof PDFDict) {
      const type = object.get(name("Type"));
      if (type === name("XRef") && (!position || entry.id !== directory.id)) {
        throw new Error("Additional cross-reference streams are unsupported.");
      }
      if (type === name("ObjStm") && (!position || directory.id === undefined)) {
        throw new Error("An object stream requires a cross-reference stream.");
      }
      if (position) {
        positions.set(entry.id, {
          ref, dict: object, end,
          lengthStart: entry.bodyOffset + position.lengthStart,
          lengthEnd: entry.bodyOffset + position.lengthEnd,
          dataStart: entry.bodyOffset + position.dataStart,
        });
      }
    }
    if ((i + 1) % 150 === 0) await new Promise<void>((done) => setTimeout(done, 0));
  }

  // A compressed reference identifies its container and member index. An
  // ordinary stream's indirect /Length may itself be one of these members.
  const byContainer = new Map<number, Map<number, number>>();
  for (const [id, { streamId, index }] of directory.compressed) {
    if (positions.get(streamId)?.dict.get(name("Type")) !== name("ObjStm")) {
      throw new Error("A compressed object references an invalid object stream.");
    }
    let members = byContainer.get(streamId);
    if (!members) {
      members = new Map();
      byContainer.set(streamId, members);
    }
    members.set(id, index);
  }
  let decodedBudget = MAX_PDF_BYTES;
  for (const [id, location] of positions) {
    if (location.dict.get(name("Type")) !== name("ObjStm")) continue;
    const length = location.dict.get(name("Length"));
    if (location.ref.generationNumber !== 0 || (length instanceof PDFRef && directory.compressed.has(length.objectNumber))) {
      throw new Error("Invalid object stream generation or compressed /Length reference.");
    }
    const { contents } = resolveStream(bytes, context, location);
    const packed = await readObjectStream(contents, location.dict, context, byContainer.get(id) ?? new Map(), decodedBudget);
    decodedBudget -= packed.decodedBytes;
    for (const { id: memberId, object } of packed.members) {
      checkStructure(object);
      context.assign(PDFRef.of(memberId, 0), object);
    }
  }
  let xrefEnd = 0;
  for (const [id, location] of positions) {
    if (location.dict.get(name("Type")) === name("ObjStm")) continue;
    const { objectEnd } = resolveStream(bytes, context, location);
    if (id === directory.id) xrefEnd = objectEnd;
  }
  return { positions, xrefEnd };
}

export async function openPdf(input: Uint8Array): Promise<PdfCarrierDocument> {
  ensureFileSize(input.byteLength);
  const bytes = new Uint8Array(input);
  const footer = readFooter(bytes);
  const context = PDFContext.create();
  const directory = await readDirectory(bytes, footer, context);
  const { trailer, entries, bodyEnd } = directory;
  if (!entries.length) throw new Error("The PDF has no live indirect objects.");
  const { positions, xrefEnd } = await resolveObjects(bytes, context, directory);
  const catalog = trailer.lookup(name("Root"), PDFDict);
  if (catalog.get(name("Type")) !== name("Catalog")) throw new Error("Invalid PDF document catalog.");
  const carriers = collectPageStreams(context, catalog);
  const streams = Array.from(carriers, ([id, stream]) => ({ id, bytes: stream.asUint8Array() }))
    .sort((a, b) => a.id - b.id);

  // /Length and startxref fit in eight decimal digits at the file limit.
  let rewriteOverheadBytes = directory.rewriteOverheadBytes + 8 - Math.min(8, footer.pointerLength);
  for (const id of carriers.keys()) {
    const { lengthStart, lengthEnd } = positions.get(id)!;
    rewriteOverheadBytes += Math.max(0, 8 - (lengthEnd - lengthStart));
  }

  return {
    rewriteOverheadBytes,
    streams,
    async rewrite(replacements) {
      for (const id of replacements.keys()) {
        if (!carriers.has(id)) throw new Error("Only an existing Flate page-content stream can be rewritten.");
      }
      if (!replacements.size) return bytes.slice();
      const chunks: Uint8Array[] = [bytes.subarray(0, entries[0].offset)];
      const offsets = new Map<number, number>();
      let written = chunks[0].length;
      let xrefSuffix: Uint8Array | undefined;
      for (const [i, entry] of entries.entries()) {
        const end = entries[i + 1]?.offset ?? bodyEnd;
        if (entry.id === directory.id) {
          // Emit the same xref object last, once all new offsets are known.
          const suffix = bytes.subarray(xrefEnd, end);
          if (end === bodyEnd) xrefSuffix = suffix;
          else {
            chunks.push(suffix);
            written += suffix.length;
          }
          continue;
        }
        offsets.set(entry.id, written);
        const replacement = replacements.get(entry.id);
        if (replacement === undefined) {
          chunks.push(bytes.subarray(entry.offset, end));
          written += end - entry.offset;
          continue;
        }
        const { lengthStart, lengthEnd, dataStart } = positions.get(entry.id)!;
        const oldSize = carriers.get(entry.id)!.contents.length;
        const length = encoder.encode(String(replacement.length));
        chunks.push(bytes.subarray(entry.offset, lengthStart), length, bytes.subarray(lengthEnd, dataStart),
          replacement, bytes.subarray(dataStart + oldSize, end));
        written += end - entry.offset + length.length - (lengthEnd - lengthStart) + replacement.length - oldSize;
      }
      if (directory.id !== undefined) offsets.set(directory.id, written);
      const updatedDirectory = directory.serialize(offsets);
      if (xrefSuffix?.length) {
        // serialize() ends in LF; reuse the source's original separator and comments.
        chunks.push(updatedDirectory.subarray(0, -1), xrefSuffix);
      } else chunks.push(updatedDirectory);
      chunks.push(bytes.subarray(footer.footerOffset, footer.pointerOffset), encoder.encode(String(written)),
        bytes.subarray(footer.pointerOffset + footer.pointerLength));
      return concatenate(chunks);
    },
  };
}
