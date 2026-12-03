import { derivePayloadKeys, getCrypto, validateUnicode } from '../crypto';

const MAGIC = new Uint8Array([0x4b, 0x50, 0x53, 0x31]); // KPS1
const SALT_START = 8;
const NONCE_START = SALT_START + 16;
const HEADER_BYTES = NONCE_START + 12;
const HEADER_PIXELS = (HEADER_BYTES * 8) / 3;
const TAG_BYTES = 16;

function countOpaque(rgba: Uint8ClampedArray): number {
  if (rgba.length % 4 !== 0) throw new RangeError('The carrier must contain complete RGBA pixels.');
  if (rgba.length / 4 > 0xffffffff) throw new RangeError('The carrier exceeds the supported pixel count.');
  let count = 0;
  for (let alpha = 3; alpha < rgba.length; alpha += 4) {
    if (rgba[alpha] === 255) count++;
  }
  return count;
}

function capacity(opaque: number) {
  return Math.floor((opaque * 3) / 8) - HEADER_BYTES - TAG_BYTES;
}

export function payloadCapacity(rgba: Uint8ClampedArray): number {
  return Math.max(0, capacity(countOpaque(rgba)));
}

function checkKey(key: string) {
  if (!key.length) throw new Error('Enter a key.');
  validateUnicode(key, 'Key');
}

// Transfer up to three bits per visited pixel. Bytes are always MSB first.
function transferPixel(rgba: Uint8ClampedArray, bytes: Uint8Array, write: boolean) {
  let byte = 0;
  let mask = 128;
  return (pixel: number) => {
    for (let c = 0; c < 3 && byte < bytes.length; c++) {
      const index = 4 * pixel + c;
      if (write) rgba[index] = (rgba[index] & 0xfe) | Number((bytes[byte] & mask) !== 0);
      else if (rgba[index] & 1) bytes[byte] |= mask;
      mask >>= 1;
      if (mask === 0) {
        mask = 128;
        byte++;
      }
    }
  };
}

function transferHeader(rgba: Uint8ClampedArray, header: Uint8Array, write: boolean) {
  const transfer = transferPixel(rgba, header, write);
  let seen = 0;
  let pixel = 0;
  while (seen < HEADER_PIXELS) {
    if (pixel >= rgba.length / 4) throw new Error('The carrier has too few opaque pixels for a payload header.');
    if (rgba[4 * pixel + 3] === 255) {
      transfer(pixel);
      seen++;
    }
    pixel++;
  }
  return pixel;
}

function remainingPixels(rgba: Uint8ClampedArray, first: number, count: number) {
  const pool = new Uint32Array(count);
  let next = 0;
  for (let pixel = first; pixel < rgba.length / 4; pixel++) {
    if (rgba[4 * pixel + 3] === 255) pool[next++] = pixel;
  }
  if (next !== count) throw new Error('The carrier changed during processing.');
  return pool;
}

// A partial Fisher–Yates shuffle samples without replacement. There is one
// uint32 per available pixel, not one per RGB channel. Rejection removes
// modulo bias. Consume one continuous AES-CTR stream in bounded batches.
async function visitPixels(pool: Uint32Array, key: CryptoKey, count: number, visit: (pixel: number) => void) {
  const subtle = getCrypto().subtle;
  const counter = new Uint8Array(16);
  const counterView = new DataView(counter.buffer);
  const zeros = new Uint8Array(65536);
  let block = 0;
  let chosen = 0;
  while (chosen < count) {
    const blocks = Math.min(zeros.length / 16, Math.ceil((count - chosen) / 4));
    counterView.setBigUint64(8, BigInt(block), false);
    const random = new DataView(await subtle.encrypt(
      { name: 'AES-CTR', counter, length: 64 }, key, zeros.subarray(0, 16 * blocks),
    ));
    block += blocks;
    for (let pos = 0; pos < random.byteLength && chosen < count; pos += 4) {
      const available = pool.length - chosen;
      const word = random.getUint32(pos, false);
      if (word >= 0x100000000 - (0x100000000 % available)) continue;
      const selected = chosen + (word % available);
      visit(pool[selected]);
      // The discarded prefix is never read again.
      pool[selected] = pool[chosen++];
    }
  }
}

export async function embedPayload(
  rgba: Uint8ClampedArray, plaintext: Uint8Array<ArrayBuffer>, key: string,
): Promise<Uint8ClampedArray<ArrayBuffer>> {
  checkKey(key);
  const opaque = countOpaque(rgba);
  const max = capacity(opaque);
  if (max < 0) throw new RangeError('This carrier has insufficient opaque pixels for the encrypted payload header and tag.');
  if (plaintext.length > max) throw new RangeError(`The payload needs ${plaintext.length} bytes. This carrier can hold ${max}.`);
  const crypto = getCrypto();
  const header = new Uint8Array(HEADER_BYTES);
  header.set(MAGIC);
  new DataView(header.buffer).setUint32(MAGIC.length, plaintext.length, false);
  const salt = crypto.getRandomValues(header.subarray(SALT_START, NONCE_START));
  const iv = crypto.getRandomValues(header.subarray(NONCE_START));
  const output = new Uint8ClampedArray(rgba);
  const first = transferHeader(output, header, true);
  const snapshot = new Uint8Array(plaintext);
  let ciphertext: Uint8Array;
  let placement: CryptoKey;
  try {
    const keys = await derivePayloadKeys(key, salt);
    placement = keys.placement;
    ciphertext = new Uint8Array(await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: header, tagLength: TAG_BYTES * 8 }, keys.encryption, snapshot,
    ));
  } finally {
    snapshot.fill(0);
  }
  const pool = remainingPixels(output, first, opaque - HEADER_PIXELS);
  await visitPixels(pool, placement, Math.ceil(ciphertext.length * 8 / 3), transferPixel(output, ciphertext, true));
  return output;
}

export async function extractPayload(rgba: Uint8ClampedArray, key: string): Promise<Uint8Array<ArrayBuffer>> {
  checkKey(key);
  const opaque = countOpaque(rgba);
  const max = capacity(opaque);
  if (max < 0) throw new Error('No complete keyed payload was found in this image.');
  const header = new Uint8Array(HEADER_BYTES);
  const first = transferHeader(rgba, header, false);
  if (!MAGIC.every((byte, i) => byte === header[i])) throw new Error('No complete keyed payload was found in this image.');
  const length = new DataView(header.buffer).getUint32(MAGIC.length, false);
  if (length > max) throw new Error('The declared payload length exceeds this carrier’s capacity.');
  const pool = remainingPixels(rgba, first, opaque - HEADER_PIXELS);
  const { encryption, placement } = await derivePayloadKeys(key, header.subarray(SALT_START, NONCE_START));
  const ciphertext = new Uint8Array(length + TAG_BYTES);
  await visitPixels(pool, placement, Math.ceil(ciphertext.length * 8 / 3), transferPixel(rgba, ciphertext, false));
  try {
    return new Uint8Array(await getCrypto().subtle.decrypt({
      name: 'AES-GCM', iv: header.subarray(NONCE_START), additionalData: header, tagLength: TAG_BYTES * 8,
    }, encryption, ciphertext));
  } catch (error) {
    if (error instanceof DOMException && error.name === 'OperationError') {
      throw new Error('Authentication failed. Check the key and that the carrier image is intact.');
    }
    throw error;
  }
}
