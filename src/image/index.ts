import { ENVELOPE_OVERHEAD, LENGTH_PREFIX_BYTES, PayloadFormatError, envelopeLength, openBytes, sealBytes } from '../crypto';

function carrierBytes(rgba: Uint8ClampedArray): number {
  if (rgba.length % 4 !== 0) throw new RangeError('The carrier must contain complete RGBA pixels.');
  let opaque = 0;
  for (let alpha = 3; alpha < rgba.length; alpha += 4) {
    if (rgba[alpha] === 255) opaque++;
  }
  return Math.floor((opaque * 3) / 8);
}

/** Maximum original file length in bytes, after the authenticated envelope. */
export function imageCapacity(rgba: Uint8ClampedArray): number {
  return Math.max(0, Math.min(0xffffffff, carrierBytes(rgba) - ENVELOPE_OVERHEAD));
}

/** Traverse opaque RGB channels in raster order; keep the cursor between reads. */
function channelCursor(rgba: Uint8ClampedArray) {
  let pixel = -4;
  let channel = 3;
  return () => {
    if (channel === 3) {
      do {
        pixel += 4;
        if (pixel >= rgba.length) throw new PayloadFormatError('image');
      } while (rgba[pixel + 3] !== 255);
      channel = 0;
    }
    return pixel + channel++;
  };
}

export async function embedImage(
  rgba: Uint8ClampedArray,
  secret: Uint8Array<ArrayBuffer>,
  password: string,
): Promise<Uint8ClampedArray<ArrayBuffer>> {
  if (!password.length) throw new Error('Enter a password.');
  const available = carrierBytes(rgba);
  if (available < ENVELOPE_OVERHEAD) {
    throw new RangeError(`The carrier has ${available} bytes available. The encrypted image header and tag require ${ENVELOPE_OVERHEAD}.`);
  }
  if (secret.length > available - ENVELOPE_OVERHEAD) {
    throw new RangeError(`The hidden image needs ${secret.length} bytes. This carrier can hold ${available - ENVELOPE_OVERHEAD}.`);
  }
  const output = new Uint8ClampedArray(rgba);
  const plaintext = new Uint8Array(secret);
  let envelope: Uint8Array;
  try {
    envelope = await sealBytes(plaintext, password, 'image');
  } finally {
    plaintext.fill(0);
  }
  const next = channelCursor(output);
  for (const byte of envelope) {
    for (let bit = 7; bit >= 0; bit--) {
      const index = next();
      output[index] = (output[index] & 0xfe) | ((byte >> bit) & 1);
    }
  }
  return output;
}

export async function extractImage(rgba: Uint8ClampedArray, password: string): Promise<Uint8Array<ArrayBuffer>> {
  if (!password.length) throw new Error('Enter a password.');
  const available = carrierBytes(rgba);
  if (available < ENVELOPE_OVERHEAD) throw new PayloadFormatError('image');
  const next = channelCursor(rgba);
  function read(bytes: Uint8Array) {
    for (let i = 0; i < bytes.length; i++) {
      let byte = 0;
      for (let bit = 0; bit < 8; bit++) byte = (byte << 1) | (rgba[next()] & 1);
      bytes[i] = byte;
    }
  }
  const prefix = new Uint8Array(LENGTH_PREFIX_BYTES);
  read(prefix);
  const length = envelopeLength(prefix, 'image');
  if (length > available) throw new PayloadFormatError('image');
  const envelope = new Uint8Array(length);
  envelope.set(prefix);
  read(envelope.subarray(prefix.length));
  return openBytes(envelope, password, 'image');
}
