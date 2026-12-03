import { PDFContext } from "pdf-lib/es/core/index.js";
import { checkSupportedTrailer, IndirectObjectParser } from "./syntax";
import { readFooter, readObjectHeader, type PhysicalEntry } from "./xref-common";

// ISO 32000-1 §7.5.4–5. Keep the original table, including its free list and
// subsections. Only the ten offset digits of live entries need updating.
export interface XrefEntry extends PhysicalEntry {
  rowOffset: number;
}

const ascii = new TextDecoder("latin1");
const encoder = new TextEncoder();

export function readClassicXref(bytes: Uint8Array, footer = readFooter(bytes), context = PDFContext.create()) {
  const { offset, footerOffset } = footer;
  const table = ascii.decode(bytes.subarray(offset, footerOffset));
  const heading = /^xref[\t ]*(?:\r\n|\r|\n)/.exec(table);
  if (!heading) throw new Error("Invalid classic cross-reference table header.");

  let pos = heading[0].length;
  const entries: XrefEntry[] = [];
  const usedIds = new Set<number>();
  let largestId = 0;
  const subsection = /(\d+)[\t ]+(\d+)[\t ]*(?:\r\n|\r|\n)/y;
  const row = /(\d{10}) (\d{5}) ([nf])[ ]?(?:\r\n|\r|\n)/y;
  const blank = /[\t \r\n]*/y;
  while (true) {
    blank.lastIndex = pos;
    blank.exec(table);
    pos = blank.lastIndex;
    if (table.startsWith("trailer", pos)) break;
    subsection.lastIndex = pos;
    const section = subsection.exec(table);
    if (!section) throw new Error("Invalid PDF cross-reference subsection.");
    const first = Number(section[1]);
    const count = Number(section[2]);
    pos = subsection.lastIndex;
    if (!Number.isSafeInteger(first + count) || count > (table.length - pos) / 19) {
      throw new Error("Invalid cross-reference subsection size.");
    }
    for (let i = 0; i < count; i++) {
      row.lastIndex = pos;
      const record = row.exec(table);
      if (!record) throw new Error("Invalid PDF cross-reference entry.");
      const id = first + i;
      if (usedIds.has(id)) throw new Error("Duplicate PDF cross-reference entry.");
      usedIds.add(id);
      largestId = Math.max(largestId, id);
      const generation = Number(record[2]);
      if (generation > 65535 || (id === 0 && (record[3] !== "f" || generation !== 65535))) {
        throw new Error("Invalid PDF cross-reference generation or free-list head.");
      }
      if (record[3] === "n") {
        const objectOffset = Number(record[1]);
        if (!id || objectOffset >= offset) throw new Error("Invalid indirect object offset.");
        entries.push({ id, generation, offset: objectOffset, rowOffset: offset + pos, bodyOffset: 0 });
      }
      pos = row.lastIndex;
    }
  }

  const trailerBytes = bytes.subarray(offset + pos + "trailer".length, footerOffset);
  const trailer = new IndirectObjectParser(trailerBytes, context).readTrailer();
  // An incremental update may omit object zero from its local table.
  checkSupportedTrailer(trailer);
  if (!usedIds.has(0)) throw new Error("The PDF lacks the required free-list head.");
  entries.sort((a, b) => a.offset - b.offset);
  for (const entry of entries) {
    const header = readObjectHeader(bytes, entry.offset);
    if (header.id !== entry.id || header.generation !== entry.generation) {
      throw new Error("A cross-reference entry points to the wrong PDF object.");
    }
    entry.bodyOffset = header.bodyOffset;
  }

  return {
    entries,
    serialize(offsets: ReadonlyMap<number, number>) {
      const table = bytes.slice(offset, footerOffset);
      for (const entry of entries) {
        table.set(encoder.encode(String(offsets.get(entry.id)!).padStart(10, "0")), entry.rowOffset - offset);
      }
      return table;
    },
    minimumSize: largestId + 1,
    ...footer,
    trailer,
  };
}
