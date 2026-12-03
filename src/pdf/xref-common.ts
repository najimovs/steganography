export interface PdfFooter {
  offset: number;
  footerOffset: number;
  pointerOffset: number;
  pointerLength: number;
}

export interface PhysicalEntry {
  id: number;
  generation: number;
  offset: number;
  bodyOffset: number;
}

const ascii = new TextDecoder("latin1");

export function readFooter(bytes: Uint8Array): PdfFooter {
  if (!/^%PDF-\d\.\d/.test(ascii.decode(bytes.subarray(0, 8)))) {
    throw new Error("The file does not start with a PDF header.");
  }

  const tailOffset = Math.max(0, bytes.length - 4096);
  const tail = ascii.decode(bytes.subarray(tailOffset));
  const footer = /(?:^|[\r\n])(startxref[\t \r\n]+)(\d+)[\t \r\n]+%%EOF[\t \r\n]*$/.exec(tail);
  if (!footer) throw new Error("The PDF has an invalid or missing startxref footer.");
  const footerOffset = tailOffset + footer.index + footer[0].indexOf("startxref");
  const pointerOffset = footerOffset + footer[1].length;
  const offset = Number(footer[2]);
  if (!Number.isSafeInteger(offset) || offset >= footerOffset) throw new Error("Invalid PDF cross-reference offset.");
  return { offset, footerOffset, pointerOffset, pointerLength: footer[2].length };
}

export function readObjectHeader(bytes: Uint8Array, offset: number) {
  const header = ascii.decode(bytes.subarray(offset, offset + 100));
  const object = /^(\d+)[\x00\t\n\f\r ]+(\d+)[\x00\t\n\f\r ]+obj(?=[\x00\t\n\f\r ()<>\[\]{}/%])/.exec(header);
  if (!object) throw new Error("A cross-reference entry points to the wrong PDF object.");
  const id = Number(object[1]);
  const generation = Number(object[2]);
  if (!Number.isSafeInteger(id) || id === 0 || generation > 65535) throw new Error("Invalid indirect object header.");
  return { id, generation, bodyOffset: offset + object[0].length };
}
