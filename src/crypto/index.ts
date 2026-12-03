import { argon2id } from 'hash-wasm';

type EnvelopeKind = 'pdf' | 'image';
const MAGIC = {
  pdf: new Uint8Array([0x50, 0x44, 0x53, 0x31]), // PDS1
  image: new Uint8Array([0x49, 0x4d, 0x53, 0x31]), // IMS1
};
const SALT_START = 8;
const NONCE_START = SALT_START + 16;
const HEADER_BYTES = NONCE_START + 12;
const TAG_BYTES = 16;
export const LENGTH_PREFIX_BYTES = SALT_START;
export const ENVELOPE_OVERHEAD = HEADER_BYTES + TAG_BYTES;

export class PayloadFormatError extends Error {
  constructor(kind: EnvelopeKind = 'pdf') {
    super(kind === 'pdf'
      ? 'No complete supported message was found in this PDF.'
      : 'No complete supported hidden image was found in this carrier.');
    this.name = 'PayloadFormatError';
  }
}

export class AuthenticationError extends Error {
  constructor(kind: EnvelopeKind = 'pdf') {
    super(kind === 'pdf'
      ? 'Authentication failed. Check the password and that the PDF is intact.'
      : 'Authentication failed. Check the password and that the carrier image is intact.');
    this.name = 'AuthenticationError';
  }
}

/** Read the declared envelope size without allocating from an untrusted length. */
export function envelopeLength(prefix: Uint8Array, kind: EnvelopeKind = 'pdf'): number {
  const magic = MAGIC[kind];
  if (prefix.length < LENGTH_PREFIX_BYTES || !magic.every((byte, index) => prefix[index] === byte)) {
    throw new PayloadFormatError(kind);
  }
  const view = new DataView(prefix.buffer, prefix.byteOffset, prefix.byteLength);
  return ENVELOPE_OVERHEAD + view.getUint32(magic.length, false);
}

export function getCrypto(): Crypto {
  if (!globalThis.crypto?.subtle) {
    throw new Error('Browser cryptography requires HTTPS or localhost.');
  }
  return globalThis.crypto;
}

export function validateUnicode(text: string, label: string) {
  // In Unicode mode a valid surrogate pair is matched as one scalar value.
  if (/[\ud800-\udfff]/u.test(text)) throw new Error(`${label} contains an unpaired Unicode surrogate.`);
}

async function passwordMaterial(password: string, salt: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
  if (!password.length) throw new Error('Enter a password.');
  validateUnicode(password, 'Password');
  const encoded = new TextEncoder().encode(password);
  try {
    // RFC 9106 section 4, second recommended profile. Version 1 fixes these
    // parameters so a document cannot select the cost of a decryption attempt.
    const derived = await argon2id({
      password: encoded,
      salt,
      memorySize: 65536,
      iterations: 3,
      parallelism: 4,
      hashLength: 32,
      outputType: 'binary',
    });
    try {
      return new Uint8Array(derived);
    } finally {
      derived.fill(0);
    }
  } finally {
    encoded.fill(0);
  }
}

async function deriveKey(password: string, salt: Uint8Array): Promise<CryptoKey> {
  const crypto = getCrypto();
  const material = await passwordMaterial(password, salt);
  try {
    return await crypto.subtle.importKey('raw', material, 'AES-GCM', false, ['encrypt', 'decrypt']);
  } finally {
    material.fill(0);
  }
}

export async function derivePayloadKeys(password: string, salt: Uint8Array<ArrayBuffer>) {
  const crypto = getCrypto();
  const material = await passwordMaterial(password, salt);
  let master: CryptoKey;
  try {
    master = await crypto.subtle.importKey('raw', material, 'HKDF', false, ['deriveKey']);
  } finally {
    material.fill(0);
  }
  const encoder = new TextEncoder();
  const params = { name: 'HKDF', hash: 'SHA-256', salt };
  const [encryption, placement] = await Promise.all([
    crypto.subtle.deriveKey(
      { ...params, info: encoder.encode('Underleaf/KPS1/encryption') },
      master, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
    ),
    crypto.subtle.deriveKey(
      { ...params, info: encoder.encode('Underleaf/KPS1/placement') },
      master, { name: 'AES-CTR', length: 256 }, false, ['encrypt'],
    ),
  ]);
  return { encryption, placement };
}

export async function sealBytes(plaintext: Uint8Array<ArrayBuffer>, password: string, kind: EnvelopeKind) {
  if (plaintext.length > 0xffffffff) {
    throw new RangeError(kind === 'pdf' ? 'The message exceeds the format length limit.' : 'The image exceeds the format length limit.');
  }
  const crypto = getCrypto();
  const header = new Uint8Array(HEADER_BYTES);
  header.set(MAGIC[kind]);
  new DataView(header.buffer).setUint32(MAGIC[kind].length, plaintext.length, false);
  const salt = crypto.getRandomValues(header.subarray(SALT_START, NONCE_START));
  const iv = crypto.getRandomValues(header.subarray(NONCE_START));
  const key = await deriveKey(password, salt);
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: header, tagLength: TAG_BYTES * 8 },
    key,
    plaintext,
  );
  const envelope = new Uint8Array(HEADER_BYTES + ciphertext.byteLength);
  envelope.set(header);
  envelope.set(new Uint8Array(ciphertext), HEADER_BYTES);
  return envelope;
}

export function sealText(plaintext: Uint8Array<ArrayBuffer>, password: string): Promise<Uint8Array> {
  return sealBytes(plaintext, password, 'pdf');
}

export async function openBytes(envelope: Uint8Array, password: string, kind: EnvelopeKind): Promise<Uint8Array<ArrayBuffer>> {
  if (envelope.length !== envelopeLength(envelope, kind)) throw new PayloadFormatError(kind);
  const crypto = getCrypto();
  const header = envelope.slice(0, HEADER_BYTES);
  const key = await deriveKey(password, header.subarray(SALT_START, NONCE_START));
  try {
    return new Uint8Array(await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: header.subarray(NONCE_START), additionalData: header, tagLength: TAG_BYTES * 8 },
      key,
      envelope.slice(HEADER_BYTES),
    ));
  } catch (error) {
    if (error instanceof DOMException && error.name === 'OperationError') throw new AuthenticationError(kind);
    throw error;
  }
}

export async function openText(envelope: Uint8Array, password: string): Promise<string> {
  const plaintext = await openBytes(envelope, password, 'pdf');
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(plaintext);
  } finally {
    plaintext.fill(0);
  }
}
