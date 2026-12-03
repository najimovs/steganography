import assert from 'node:assert/strict';
import test from 'node:test';
import { AuthenticationError, PayloadFormatError, openText } from '../src/crypto';
import { embedImage, extractImage, imageCapacity } from '../src/image';

function mixedCarrier(opaque: number) {
  const rgba = new Uint8ClampedArray(opaque * 12);
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = i & 255;
    rgba[i + 1] = 255 - (i & 255);
    rgba[i + 2] = i % 7;
    rgba[i + 3] = [0, 255, 254][(i / 4) % 3];
  }
  return rgba;
}

// Independent view of the written channel order, including bit significance.
function slots(rgba: Uint8ClampedArray) {
  const indices: number[] = [];
  for (let p = 0; p < rgba.length; p += 4) {
    if (rgba[p + 3] === 255) indices.push(p, p + 1, p + 2);
  }
  return indices;
}

test('exact-fit image payload survives with alpha, translucent pixels, and inputs unchanged', async () => {
  const carrier = mixedCarrier(256);
  const original = carrier.slice();
  const secret = Uint8Array.from({ length: 44 }, (_, i) => (i * 43) & 255);
  const expected = secret.slice();
  assert.equal(imageCapacity(carrier), secret.length);
  const encoded = await embedImage(carrier, secret, 'moss and stone');
  assert.notEqual(encoded.buffer, carrier.buffer);
  assert.deepEqual(carrier, original);
  assert.deepEqual(secret, expected);
  for (let i = 0; i < carrier.length; i++) {
    if (i % 4 === 3 || carrier[i - i % 4 + 3] !== 255) assert.equal(encoded[i], carrier[i]);
    else assert.equal(encoded[i] >> 1, carrier[i] >> 1);
  }
  assert.deepEqual(await extractImage(encoded, 'moss and stone'), expected);
  await assert.rejects(extractImage(encoded, 'another password'), AuthenticationError);
});

test('image format authenticates its distinct header, ciphertext, and tag', async () => {
  const carrier = mixedCarrier(300);
  const raw = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
  const encoded = await embedImage(carrier, raw, 'pass');
  const indices = slots(encoded);
  const bytes = new Uint8Array(52 + raw.length);
  for (let i = 0; i < bytes.length; i++) {
    for (let b = 0; b < 8; b++) bytes[i] = (bytes[i] << 1) | (encoded[indices[8 * i + b]] & 1);
  }
  assert.deepEqual([...bytes.subarray(0, 8)], [73, 77, 83, 49, 0, 0, 0, 4]); // IMS1
  await assert.rejects(openText(bytes, 'pass'), PayloadFormatError);
  bytes.set(Buffer.from('PDS1'));
  await assert.rejects(openText(bytes, 'pass'), AuthenticationError);
  for (const offset of [8, 36, bytes.length - 1]) {
    const altered = encoded.slice();
    altered[indices[8 * offset]] ^= 1;
    await assert.rejects(extractImage(altered, 'pass'), AuthenticationError);
  }
  const repeated = await embedImage(carrier, raw, 'pass');
  assert.notDeepEqual(repeated, encoded);
  for (const index of indices.slice(bytes.length * 8)) assert.equal(encoded[index], carrier[index]);
});

test('capacity excludes partial bytes and reserved framing; malformed or truncated frames fail', async () => {
  const small = mixedCarrier(138); // 51 whole bytes
  assert.equal(imageCapacity(small), 0);
  await assert.rejects(embedImage(small, new Uint8Array(), 'pass'), /header and tag require 52/);
  const enough = mixedCarrier(139);
  assert.equal(imageCapacity(enough), 0);
  const encoded = await embedImage(enough, new Uint8Array(), 'pass');
  assert.deepEqual(await extractImage(encoded, 'pass'), new Uint8Array());
  await assert.rejects(embedImage(enough, Uint8Array.of(1), 'pass'), /can hold 0/);
  await assert.rejects(extractImage(enough, 'pass'), PayloadFormatError);
  const order = slots(encoded);
  for (let bit = 32; bit < 64; bit++) encoded[order[bit]] |= 1;
  await assert.rejects(extractImage(encoded, 'pass'), PayloadFormatError);
  assert.throws(() => imageCapacity(new Uint8ClampedArray(5)), /complete RGBA pixels/);
  await assert.rejects(extractImage(small, ''), /password/);
});
