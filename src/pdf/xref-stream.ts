import { PDFArray, PDFContext, PDFDict, PDFName, PDFNumber, type PDFObject } from "pdf-lib/es/core/index.js";
import { MAX_PDF_BYTES } from "./limits";
import { decodeStructuralStream } from "./structural-stream";
import { checkSupportedTrailer, IndirectObjectParser } from "./syntax";
import { readObjectHeader, type PdfFooter, type PhysicalEntry } from "./xref-common";

const MAX_ENTRIES = 250_000;
const name = PDFName.of;
const encoder = new TextEncoder();
const streamStart = encoder.encode("\nstream\n");
const streamEnd = encoder.encode("\nendstream\nendobj\n");

function integer(value: PDFObject | undefined, label: string) {
  if (!(value instanceof PDFNumber) || !Number.isSafeInteger(value.asNumber()) || value.asNumber() < 0) {
    throw new Error(`Invalid cross-reference stream ${label}.`);
  }
  return value.asNumber();
}

function integers(value: PDFObject | undefined, label: string) {
  if (!(value instanceof PDFArray) || value.size() > MAX_ENTRIES * 2) {
    throw new Error(`Invalid cross-reference stream ${label} array.`);
  }
  return value.asArray().map(item => integer(item, label));
}

function readField(bytes: Uint8Array, start: number, width: number) {
  let value = 0;
  for (let i = 0; i < width; i++) value = value * 256 + bytes[start + i];
  if (!Number.isSafeInteger(value)) throw new Error("Cross-reference stream field exceeds the supported integer range.");
  return value;
}

function writeField(bytes: Uint8Array, start: number, width: number, value: number) {
  for (let i = width - 1; i >= 0; i--) {
    bytes[start + i] = value % 256;
    value = Math.floor(value / 256);
  }
}

function byteWidth(value: number) {
  let width = 1;
  while (value >= 256) {
    width++;
    value = Math.floor(value / 256);
  }
  return width;
}

export async function readXrefStream(bytes: Uint8Array, footer: PdfFooter, context: PDFContext) {
  const header = readObjectHeader(bytes, footer.offset);
  const parser = new IndirectObjectParser(bytes.subarray(header.bodyOffset, footer.footerOffset), context);
  const { object, position } = parser.readBody();
  if (!(object instanceof PDFDict) || object.get(name("Type")) !== name("XRef") || !position) {
    throw new Error("startxref does not point to a cross-reference table or /XRef stream.");
  }
  const trailer = object;
  checkSupportedTrailer(trailer);
  if (trailer.has(name("F"))) throw new Error("External cross-reference stream data is unsupported.");

  const length = integer(trailer.get(name("Length")), "/Length");
  const dataStart = header.bodyOffset + position.dataStart;
  const dataEnd = dataStart + length;
  if (!Number.isSafeInteger(dataEnd) || dataEnd >= footer.footerOffset) throw new Error("Invalid cross-reference stream length.");
  const size = integer(trailer.get(name("Size")), "/Size");
  if (size <= header.id || size > 0x80000000) throw new Error("Invalid cross-reference stream /Size.");
  const widths = integers(trailer.get(name("W")), "/W");
  if (widths.length !== 3 || widths.some(w => w > 8)) throw new Error("Unsupported cross-reference field widths.");
  const [typeWidth, offsetWidth, lastWidth] = widths;
  const stride = typeWidth + offsetWidth + lastWidth;
  if (!stride) throw new Error("Empty cross-reference field widths.");

  const index = trailer.has(name("Index")) ? integers(trailer.get(name("Index")), "/Index") : [0, size];
  if (!index.length || index.length % 2) throw new Error("Invalid cross-reference stream /Index pairs.");
  let rowCount = 0;
  let previousEnd = 0;
  for (let pair = 0; pair < index.length; pair += 2) {
    const first = index[pair];
    const count = index[pair + 1];
    if (first < previousEnd || count === 0 || count > size - first) {
      throw new Error("Overlapping or out-of-range cross-reference stream /Index.");
    }
    previousEnd = first + count;
    rowCount += count;
    if (rowCount > MAX_ENTRIES) throw new Error("The PDF exceeds the 250,000 cross-reference entry limit.");
  }
  const dataSize = rowCount * stride;
  const data = await decodeStructuralStream(bytes.subarray(dataStart, dataEnd), trailer, dataSize);
  if (data.length !== dataSize) throw new Error("The cross-reference stream size does not match /W and /Index.");

  const entries: PhysicalEntry[] = [];
  const compressed = new Map<number, { streamId: number; index: number }>();
  const physicalRows = new Map<number, number>();
  const free = new Map<number, number>();
  let row = 0;
  for (let pair = 0; pair < index.length; pair += 2) {
    const limit = index[pair] + index[pair + 1];
    for (let id = index[pair]; id < limit; id++, row++) {
      const start = row * stride;
      const type = typeWidth ? readField(data, start, typeWidth) : 1;
      const field = readField(data, start + typeWidth, offsetWidth);
      const last = readField(data, start + typeWidth + offsetWidth, lastWidth);
      if (type === 0) {
        if (field >= size || last > 65535) throw new Error("Invalid free cross-reference entry.");
        free.set(id, field);
      } else if (type === 1) {
        if (!id || !field || last > 65535 || field >= footer.footerOffset) {
          throw new Error("Invalid physical cross-reference entry.");
        }
        const physical = readObjectHeader(bytes, field);
        if (physical.id !== id || physical.generation !== last) {
          throw new Error("A cross-reference entry points to the wrong PDF object.");
        }
        physicalRows.set(id, row);
        entries.push({ ...physical, offset: field });
      } else if (type === 2) {
        if (!id || !field || field >= size || field === id || last >= MAX_ENTRIES) {
          throw new Error("Invalid compressed object entry in the cross-reference stream.");
        }
        compressed.set(id, { streamId: field, index: last });
      } else {
        throw new Error("Unsupported cross-reference stream entry type.");
      }
    }
  }

  const checked = new Set([0]); // A free-list chain terminates at object zero.
  for (let current of free.values()) {
    if (checked.has(current)) continue;
    const path = new Set<number>();
    while (!checked.has(current)) {
      const next = free.get(current);
      if (next === undefined || path.has(current)) throw new Error("Invalid cross-reference free-list link.");
      path.add(current);
      current = next;
    }
    for (const id of path) checked.add(id);
  }
  const containerSlots = new Map<number, Set<number>>();
  for (const { streamId, index: slot } of compressed.values()) {
    const streamRow = physicalRows.get(streamId);
    if (streamRow === undefined || streamId === header.id ||
        readField(data, streamRow * stride + typeWidth + offsetWidth, lastWidth) !== 0) {
      throw new Error("A compressed object points to an invalid object stream.");
    }
    const used = containerSlots.get(streamId) ?? new Set<number>();
    if (used.has(slot)) throw new Error("Duplicate object-stream slot in the cross-reference stream.");
    used.add(slot);
    containerSlots.set(streamId, used);
  }
  entries.sort((a, b) => a.offset - b.offset);
  const self = entries.findIndex(entry => entry.id === header.id);
  if (self < 0 || entries[self].offset !== footer.offset || entries[self].generation !== header.generation) {
    throw new Error("The cross-reference stream lacks a valid entry for itself.");
  }
  const nextObject = entries[self + 1]?.offset ?? footer.footerOffset;
  if (dataEnd > nextObject) throw new Error("Cross-reference stream overlaps another PDF object.");
  new IndirectObjectParser(bytes.subarray(dataEnd, nextObject), context).requireStreamEnd();

  const prefix = encoder.encode(`${header.id} ${header.generation} obj\n`);
  function outputDictionary(newWidth: number) {
    const dict = trailer.clone();
    dict.delete(name("Filter"));
    dict.delete(name("DecodeParms"));
    const length = PDFNumber.of(rowCount * (typeWidth + newWidth + lastWidth));
    if (dict.has(name("DL"))) dict.set(name("DL"), length);
    dict.set(name("W"), context.obj([typeWidth, newWidth, lastWidth]));
    dict.set(name("Length"), length);
    return dict;
  }
  const maximumWidth = Math.max(offsetWidth, byteWidth(MAX_PDF_BYTES));
  const fixedLength = prefix.length + streamStart.length + streamEnd.length;
  const largestOutput = fixedLength + outputDictionary(maximumWidth).sizeInBytes()
    + rowCount * (typeWidth + maximumWidth + lastWidth);

  return {
    id: header.id,
    trailer,
    entries,
    compressed,
    rewriteOverheadBytes: Math.max(0, largestOutput - (dataEnd - footer.offset)),
    serialize(offsets: ReadonlyMap<number, number>) {
      // Preserve the raw encoding of free and compressed entries. Only type-1
      // field two contains file offsets. Widen it if a rewritten offset needs it.
      let newWidth = offsetWidth;
      for (const entry of entries) {
        const offset = offsets.get(entry.id);
        if (offset === undefined || !Number.isSafeInteger(offset) || offset <= 0 || offset > MAX_PDF_BYTES) {
          throw new Error("Missing or out-of-range output cross-reference offset.");
        }
        newWidth = Math.max(newWidth, byteWidth(offset));
      }
      const newStride = typeWidth + newWidth + lastWidth;
      const dict = outputDictionary(newWidth);
      const output = new Uint8Array(fixedLength + dict.sizeInBytes() + rowCount * newStride);
      output.set(prefix);
      let pos = prefix.length + dict.copyBytesInto(output, prefix.length);
      output.set(streamStart, pos);
      pos += streamStart.length;
      if (newWidth === offsetWidth) {
        output.set(data, pos);
      } else {
        const padding = newWidth - offsetWidth;
        for (let r = 0; r < rowCount; r++) {
          const from = r * stride;
          const to = pos + r * newStride;
          output.set(data.subarray(from, from + typeWidth), to);
          output.set(data.subarray(from + typeWidth, from + stride), to + typeWidth + padding);
        }
      }
      for (const [id, r] of physicalRows) {
        writeField(output, pos + r * newStride + typeWidth, newWidth, offsets.get(id)!);
      }
      output.set(streamEnd, pos + rowCount * newStride);
      return output;
    },
  };
}
