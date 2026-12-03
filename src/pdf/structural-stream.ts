import { PDFArray, PDFDict, PDFName, PDFNull, PDFNumber, type PDFObject } from "pdf-lib/es/core/index.js";
import { inflateZlib } from "../deflate";

function singleValue(value: PDFObject | undefined) {
  if (!(value instanceof PDFArray)) return value;
  if (value.size() !== 1) throw new Error("Structural streams require a single filter and parameter set.");
  return value.get(0);
}

function parameter(dict: PDFDict | undefined, key: string, fallback: number) {
  const value = dict?.get(PDFName.of(key));
  if (!value) return fallback;
  if (!(value instanceof PDFNumber) || !Number.isSafeInteger(value.asNumber()) || value.asNumber() < 1) {
    throw new Error(`Invalid structural stream /${key}.`);
  }
  return value.asNumber();
}

function paeth(left: number, above: number, diagonal: number) {
  const estimate = left + above - diagonal;
  const dl = Math.abs(estimate - left);
  const da = Math.abs(estimate - above);
  const dd = Math.abs(estimate - diagonal);
  if (dl <= da && dl <= dd) return left;
  return da <= dd ? above : diagonal;
}

// ISO 32000-1 §7.4.4.4. Each PNG row specifies its own predictor, even
// when the dictionary nominally requests a fixed predictor such as PNG Up.
function unfilterPng(data: Uint8Array, rowBytes: number, pixelBytes: number) {
  if (data.length % (rowBytes + 1) !== 0) throw new Error("Incomplete structural stream predictor row.");
  let src = 0;
  let dst = 0;
  while (src < data.length) {
    const tag = data[src++];
    if (tag > 4) throw new Error("Invalid PNG predictor tag in a structural stream.");
    for (let column = 0; column < rowBytes; column++) {
      const left = column >= pixelBytes ? data[dst - pixelBytes] : 0;
      const above = dst >= rowBytes ? data[dst - rowBytes] : 0;
      const diagonal = column >= pixelBytes && dst >= rowBytes ? data[dst - rowBytes - pixelBytes] : 0;
      let prediction = 0;
      switch (tag) {
        case 1: prediction = left; break;
        case 2: prediction = above; break;
        case 3: prediction = (left + above) >>> 1; break;
        case 4: prediction = paeth(left, above, diagonal); break;
      }
      data[dst++] = data[src++] + prediction;
    }
  }
  return data.subarray(0, dst);
}

export async function decodeStructuralStream(bytes: Uint8Array, dict: PDFDict, limit: number): Promise<Uint8Array> {
  if (!Number.isSafeInteger(limit) || limit < 0) throw new RangeError("Invalid structural stream decode limit.");
  if (["F", "FFilter", "FDecodeParms"].some(key => dict.has(PDFName.of(key)))) {
    throw new Error("External structural streams are unsupported.");
  }
  const filter = singleValue(dict.get(PDFName.of("Filter")));
  const rawParams = singleValue(dict.get(PDFName.of("DecodeParms")));
  const params = rawParams === PDFNull ? undefined : rawParams;
  if (!filter) {
    if (params) throw new Error("An unfiltered structural stream has decode parameters.");
    if (bytes.length > limit) throw new RangeError("The structural stream exceeds the decoded byte limit.");
    return bytes;
  }
  if (filter !== PDFName.of("FlateDecode")) throw new Error("Unsupported structural stream filter.");
  if (params && !(params instanceof PDFDict)) throw new Error("Invalid structural stream decode parameters.");
  const predictor = parameter(params, "Predictor", 1);
  if (predictor === 1) return inflateZlib(bytes, limit);
  if (predictor < 10 || predictor > 15) throw new Error("Unsupported structural stream predictor.");

  const columns = parameter(params, "Columns", 1);
  const colors = parameter(params, "Colors", 1);
  const bits = parameter(params, "BitsPerComponent", 8);
  if (![1, 2, 4, 8, 16].includes(bits)) throw new Error("Invalid PNG predictor component depth.");
  const rowBits = columns * colors * bits;
  if (!Number.isSafeInteger(rowBits)) throw new Error("Invalid PNG predictor dimensions.");
  const rowBytes = Math.ceil(rowBits / 8);
  const pixelBytes = Math.ceil(colors * bits / 8);
  // At most one selector byte per complete row. Enforce the limit while
  // inflating, before allocating memory based on the compressed input.
  const encodedLimit = Math.min(Number.MAX_SAFE_INTEGER, limit + Math.floor(limit / rowBytes));
  const data = await inflateZlib(bytes, encodedLimit);
  return unfilterPng(data, rowBytes, pixelBytes);
}
