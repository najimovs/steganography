import { PDFContext, PDFDict, PDFName, PDFNumber, PDFObject, PDFRef } from "pdf-lib/es/core/index.js";
import { IsWhitespace } from "pdf-lib/es/core/syntax/Whitespace.js";
import { decodeStructuralStream } from "./structural-stream";
import { IndirectObjectParser } from "./syntax";

function dictionaryInteger(dict: PDFDict, key: string) {
  const field = dict.get(PDFName.of(key));
  if (!(field instanceof PDFNumber) || !Number.isSafeInteger(field.asNumber()) || field.asNumber() < 0) {
    throw new Error(`Invalid object stream /${key}.`);
  }
  return field.asNumber();
}

// The header's length is /First, independent of delimiters in member values.
// Check separators and retain offsets without making a textual copy of it.
function memberIndex(data: Uint8Array, first: number, count: number, expected: ReadonlyMap<number, number>) {
  let pos = 0;
  function skipSpace() {
    while (pos < first) {
      if (IsWhitespace[data[pos]]) {
        pos++;
      } else if (data[pos] === 37) {
        while (pos < first && data[pos] !== 13 && data[pos] !== 10) pos++;
        if (pos === first && first < data.length) throw new Error("Object stream header comment crosses /First.");
      } else {
        break;
      }
    }
  }
  function integer() {
    skipSpace();
    if (data[pos] === 43 && pos < first) pos++;
    const start = pos;
    let value = 0;
    while (pos < first && data[pos] >= 48 && data[pos] <= 57) {
      value = 10 * value + (data[pos++] - 48);
      if (!Number.isSafeInteger(value)) throw new Error("Object stream header integer exceeds the supported range.");
    }
    if (pos === start || (pos < first && !IsWhitespace[data[pos]] && data[pos] !== 37)) {
      throw new Error("Invalid integer or separator in an object stream header.");
    }
    return value;
  }

  const index: Array<{ id: number; start: number }> = [];
  for (let i = 0; i < count; i++) {
    const id = integer();
    const offset = integer();
    if (id === 0 || expected.get(id) !== i) throw new Error("Object stream member index disagrees with the cross-reference stream.");
    if ((i === 0 && offset !== 0) || offset >= data.length - first || (i > 0 && first + offset <= index[i - 1].start)) {
      throw new Error("Invalid object stream member offsets.");
    }
    index.push({ id, start: first + offset });
  }
  skipSpace();
  if (pos !== first) throw new Error("Unexpected data in the object stream header.");
  return index;
}

/** Read every member of a single-revision object stream into an isolated span. */
export async function readObjectStream(
  bytes: Uint8Array,
  dict: PDFDict,
  context: PDFContext,
  expected: ReadonlyMap<number, number>,
  budget: number,
): Promise<{ members: Array<{ id: number; object: PDFObject }>; decodedBytes: number }> {
  if (dict.get(PDFName.of("Type")) !== PDFName.of("ObjStm")) throw new Error("Expected an object stream dictionary.");
  const count = dictionaryInteger(dict, "N");
  const first = dictionaryInteger(dict, "First");
  if (count !== expected.size) throw new Error("Object stream member count disagrees with its cross-reference entries.");
  // The shortest possible pair is "1 0", separated from the next by a space.
  if (first > budget || count > Math.floor((first + 1) / 4)) throw new Error("Invalid object stream header extent.");
  const data = await decodeStructuralStream(bytes, dict, budget);
  if (first > data.length || (count === 0 && first !== data.length)) throw new Error("Invalid object stream /First.");
  const index = memberIndex(data, first, count, expected);
  const members = index.map(({ id, start }, i) => {
    const end = index[i + 1]?.start ?? data.length;
    const object = new IndirectObjectParser(data.subarray(start, end), context).readPackedObject();
    if (object instanceof PDFRef) throw new Error("A packed object cannot consist solely of an indirect reference.");
    return { id, object };
  });
  return { members, decodedBytes: data.length };
}
