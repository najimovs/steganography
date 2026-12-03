import {
  ENVELOPE_OVERHEAD, LENGTH_PREFIX_BYTES, PayloadFormatError, envelopeLength, openText, sealText, validateUnicode,
} from '../crypto';
import {
  MAX_DECODED_STREAM_BYTES, carrierCapacity, encodeCarrier,
  inflateZlib, readCarrier, storedZlibSize,
} from '../deflate';
import { MAX_PDF_BYTES, openPdf, type PdfCarrierDocument } from '../pdf';
import { maximumEnvelopeSize } from './capacity';

const MAX_TOTAL_DECODED_BYTES = 64 * 1024 * 1024;

export class InsufficientCapacityError extends Error {
  readonly capacityBytes: number;
  readonly requiredBytes: number;

  constructor(rawCapacity: number, requiredBytes: number) {
    const capacityBytes = Math.max(0, rawCapacity - ENVELOPE_OVERHEAD);
    super(rawCapacity < ENVELOPE_OVERHEAD
      ? `This PDF has ${rawCapacity} carrier bytes. The message header and tag require ${ENVELOPE_OVERHEAD}.`
      : `The message needs ${requiredBytes} UTF-8 bytes. This PDF can hold ${capacityBytes}.`);
    this.name = 'InsufficientCapacityError';
    this.capacityBytes = capacityBytes;
    this.requiredBytes = requiredBytes;
  }
}

export function secretByteLength(text: string): number {
  validateUnicode(text, 'Message');
  let count = 0;
  for (const char of text) {
    const value = char.codePointAt(0)!;
    if (value <= 0x7f) count += 1;
    else if (value <= 0x7ff) count += 2;
    else if (value <= 0xffff) count += 3;
    else count += 4;
  }
  return count;
}

async function measureStreams(document: PdfCarrierDocument, fileSize: number) {
  const carriers = [];
  let remainingDecoded = MAX_TOTAL_DECODED_BYTES;
  for (const stream of document.streams) {
    let decoded: Uint8Array;
    try {
      decoded = await inflateZlib(stream.bytes, Math.min(remainingDecoded, MAX_DECODED_STREAM_BYTES));
    } catch (error) {
      if (error instanceof RangeError && remainingDecoded < MAX_DECODED_STREAM_BYTES) {
        throw new RangeError('Eligible page streams exceed the combined 64 MiB decoded limit.', { cause: error });
      }
      throw error;
    }
    remainingDecoded -= decoded.length;
    const capacity = carrierCapacity(decoded.length);
    if (capacity > 0) {
      const previousPayload = readCarrier(stream.bytes).length > 0;
      const baseGrowth = storedZlibSize(decoded.length) - stream.bytes.length;
      carriers.push({ ...stream, capacity, previousPayload, baseGrowth });
    }
  }
  const rawCapacity = maximumEnvelopeSize(carriers, MAX_PDF_BYTES - fileSize - document.rewriteOverheadBytes);
  return { carriers, rawCapacity };
}

export async function inspectPdf(input: Uint8Array) {
  const document = await openPdf(input);
  const { carriers, rawCapacity } = await measureStreams(document, input.length);
  return {
    capacityBytes: Math.max(0, rawCapacity - ENVELOPE_OVERHEAD),
    streamCount: carriers.length,
  };
}

export async function embedSecret(input: Uint8Array, secret: string, password: string): Promise<Uint8Array> {
  if (!password.length) throw new Error('Enter a password.');
  validateUnicode(password, 'Password');
  const byteLength = secretByteLength(secret);
  const document = await openPdf(input);
  // Only retain sizes during preflight. Decoded streams can be much larger
  // than their PDF file and can be released individually.
  const { carriers, rawCapacity } = await measureStreams(document, input.length);
  if (byteLength + ENVELOPE_OVERHEAD > rawCapacity) throw new InsufficientCapacityError(rawCapacity, byteLength);
  const plaintext = new TextEncoder().encode(secret);
  let envelope: Uint8Array;
  try {
    envelope = await sealText(plaintext, password);
  } finally {
    plaintext.fill(0);
  }

  const replacements = new Map<number, Uint8Array>();
  let offset = 0;
  for (const stream of carriers) {
    const chunk = envelope.subarray(offset, offset + stream.capacity);
    // When replacing a longer message, remove carrier prefixes left in later streams.
    if (chunk.length === 0 && !stream.previousPayload) continue;
    const decoded = await inflateZlib(stream.bytes);
    const encoded = await encodeCarrier(decoded, chunk);
    const check = await inflateZlib(encoded);
    if (check.length !== decoded.length || !decoded.every((byte, index) => byte === check[index])) {
      throw new Error('The rewritten stream failed byte-for-byte verification.');
    }
    replacements.set(stream.id, encoded);
    offset += chunk.length;
  }
  return document.rewrite(replacements);
}

function readEnvelope(streams: PdfCarrierDocument['streams']): Uint8Array {
  const prefix = new Uint8Array(LENGTH_PREFIX_BYTES);
  const chunks: Uint8Array[] = [];
  let received = 0;
  let expected: number | undefined;
  for (const stream of streams) {
    const chunk = readCarrier(stream.bytes);
    if (chunk.length === 0) continue;
    if (received < prefix.length) prefix.set(chunk.subarray(0, prefix.length - received), received);
    received += chunk.length;
    chunks.push(chunk);
    if (expected === undefined && received >= prefix.length) expected = envelopeLength(prefix);
    if (expected !== undefined && received >= expected) {
      // Allocate only after all declared bytes have actually been found.
      const envelope = new Uint8Array(expected);
      let offset = 0;
      for (const bytes of chunks) {
        const part = bytes.subarray(0, expected - offset);
        envelope.set(part, offset);
        offset += part.length;
      }
      return envelope;
    }
  }
  throw new PayloadFormatError();
}

export async function extractSecret(input: Uint8Array, password: string): Promise<string> {
  if (!password.length) throw new Error('Enter a password.');
  const document = await openPdf(input);
  return openText(readEnvelope(document.streams), password);
}
