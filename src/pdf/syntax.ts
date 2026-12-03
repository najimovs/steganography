import { PDFContext, PDFDict, PDFName, PDFNumber, PDFObjectParser, PDFRef } from "pdf-lib/es/core/index.js";
import ByteStream from "pdf-lib/es/core/parser/ByteStream.js";

const encoder = new TextEncoder();
const keyword = (value: string) => Array.from(encoder.encode(value));
const openDict = keyword("<<");
const closeDict = keyword(">>");
const streamCRLF = keyword("stream\r\n");
const streamLF = keyword("stream\n");
const endStream = keyword("endstream");
const endObject = keyword("endobj");

export interface StreamPosition {
  lengthStart: number;
  lengthEnd: number;
  dataStart: number;
}

export function checkSupportedTrailer(trailer: PDFDict) {
  if (trailer.has(PDFName.of("Prev")) || trailer.has(PDFName.of("XRefStm"))) {
    throw new Error("Incremental or hybrid-reference PDFs are unsupported.");
  }
  if (trailer.has(PDFName.of("Encrypt"))) throw new Error("Encrypted source PDFs are unsupported.");
}

// Use pdf-lib's object grammar for values and retain source positions for the
// two edits a carrier needs. Stream data is never searched for PDF keywords.
export class IndirectObjectParser extends PDFObjectParser {
  constructor(private readonly source: Uint8Array, context: PDFContext) {
    super(ByteStream.of(source), context);
  }

  protected override parseName(): PDFName {
    const start = this.bytes.offset() + 1;
    const name = super.parseName();
    const spelling = this.source.subarray(start, this.bytes.offset());
    if (!spelling.includes(35)) return name;
    // pdf-lib 1.17 decodes uppercase hex in names. PDF names also accept
    // lowercase hex, including in structural keys such as /Encrypt.
    let raw = "";
    for (const byte of spelling) raw += String.fromCharCode(byte);
    return PDFName.of(raw.replace(/#[0-9a-fA-F]{2}/g, (escape) => escape.toUpperCase()));
  }

  readPackedObject() {
    const object = this.parseObject();
    this.skipWhitespaceAndComments();
    if (!this.bytes.done()) throw new Error("Unexpected data after a packed PDF object.");
    return object;
  }

  readTrailer() {
    const dict = this.parseObject();
    this.skipWhitespaceAndComments();
    if (!(dict instanceof PDFDict) || !this.bytes.done()) throw new Error("Invalid PDF trailer dictionary.");
    return dict;
  }

  protected override parseDictOrStream(): PDFDict {
    // Direct dictionaries in trailers and packed objects cannot contain stream bodies.
    if (!this.matchKeyword(openDict)) throw new Error("Invalid PDF dictionary.");
    return this.readDictionaryEntries().dict;
  }

  private readDictionaryEntries() {
    const dict = PDFDict.withContext(this.context);
    let lengthStart = -1;
    let lengthEnd = -1;
    this.skipWhitespaceAndComments();
    while (!this.matchKeyword(closeDict)) {
      const key = this.parseName();
      if (dict.get(key, true) !== undefined) throw new Error("Duplicate PDF dictionary key.");
      this.skipWhitespaceAndComments();
      const start = this.bytes.offset();
      const value = this.parseObject();
      dict.set(key, value);
      if (key === PDFName.Length) {
        lengthStart = start;
        lengthEnd = this.bytes.offset();
        if (value instanceof PDFNumber) {
          // pdf-lib's number/reference lookahead consumes trailing comments
          // and whitespace for direct numbers. Keep those bytes verbatim.
          lengthEnd = start;
          if (this.source[lengthEnd] === 43) lengthEnd++;
          const digits = lengthEnd;
          while (this.source[lengthEnd] >= 48 && this.source[lengthEnd] <= 57) lengthEnd++;
          if (digits === lengthEnd) lengthStart = -1;
          const following = this.source[lengthEnd];
          if (following === 46 || following === 43 || following === 45) lengthStart = -1;
        } else if (!(value instanceof PDFRef)) {
          lengthStart = -1;
        }
      }
      this.skipWhitespaceAndComments();
    }
    return { dict, lengthStart, lengthEnd };
  }

  readBody() {
    this.skipWhitespaceAndComments();
    if (!this.matchKeyword(openDict)) {
      const object = this.parseObject();
      this.requireObjectEnd();
      return { object };
    }
    const { dict, lengthStart, lengthEnd } = this.readDictionaryEntries();
    this.skipWhitespaceAndComments();
    if (this.matchKeyword(streamCRLF) || this.matchKeyword(streamLF)) {
      if (lengthStart < 0) throw new Error("The stream lacks a valid /Length.");
      return { object: dict, position: { lengthStart, lengthEnd, dataStart: this.bytes.offset() } };
    }
    this.requireObjectEnd();
    return { object: dict };
  }

  requireStreamEnd() {
    if (this.bytes.peek() === 13) this.bytes.next();
    if (this.bytes.peek() === 10) this.bytes.next();
    if (!this.matchKeyword(endStream)) throw new Error("The PDF stream length is inconsistent.");
    return this.requireObjectEnd();
  }

  private requireObjectEnd() {
    this.skipWhitespaceAndComments();
    if (!this.matchKeyword(endObject)) throw new Error("Missing PDF endobj delimiter.");
    const end = this.bytes.offset();
    this.skipWhitespaceAndComments();
    if (!this.bytes.done()) throw new Error("Unexpected data between PDF indirect objects.");
    return end;
  }
}
