import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { embedPayload, extractPayload, payloadCapacity } from '../src/payload';

function opaqueCarrier(pixelCount: number, color = 0) {
  const rgba = new Uint8ClampedArray(pixelCount * 4).fill(color);
  for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255;
  return rgba;
}

function fixedHeader(t: TestContext) {
  // Deterministic salt/nonce only inside this fixture. The encoder still uses
  // its normal Web Crypto entry point and the production password derivation.
  t.mock.method(globalThis.crypto, 'getRandomValues', (bytes: Uint8Array) => {
    assert.ok(bytes.length === 16 || bytes.length === 12);
    const start = bytes.length === 16 ? 0 : 16;
    for (let i = 0; i < bytes.length; i++) bytes[i] = start + i;
    return bytes;
  });
}

test('KPS1 opens and emits an independent complete carrier vector', async t => {
  fixedHeader(t);
  // Generated using Node crypto.argon2Sync, hkdfSync and createCipheriv plus
  // an independent forward Fisher–Yates implementation. Each group of three
  // bits below belongs to the R, G and B channels of one opaque black pixel.
  const bits = Buffer.from(
    '4b50533100000005000102030405060708090a0b0c0d0e0f101112131415161718191a1b' +
    '030000180a00020202407000e0000303a0170c00000008001c20014006c60000060001d8' +
    '00000063b188e01000004b1fc000051001c0026200000c18', 'hex');
  const fixture = opaqueCarrier(256);
  assert.equal(bits.length * 8, fixture.length / 4 * 3);
  for (let i = 0; i < bits.length * 8; i++) {
    fixture[4 * Math.floor(i / 3) + i % 3] = (bits[i >> 3] >> (7 - i % 8)) & 1;
  }
  const secret = Uint8Array.of(0, 255, 17, 3, 128);
  const key = 'placement reference';
  assert.deepEqual(await extractPayload(fixture, key), secret);
  assert.deepEqual(await embedPayload(opaqueCarrier(256), secret, key), fixture);
});

test('the key changes the actual occupied RGB slots under an identical public header', async t => {
  fixedHeader(t);
  const secret = Uint8Array.of(3, 14, 159);
  async function occupied(key: string) {
    const a = await embedPayload(opaqueCarrier(1024, 0), secret, key);
    const b = await embedPayload(opaqueCarrier(1024, 255), secret, key);
    const slots = [];
    for (let i = 4 * 96; i < a.length; i++) {
      // A channel written in both runs carries the same deterministic bit;
      // every untouched channel retains the opposite starting bits.
      if (i % 4 !== 3 && (a[i] & 1) === (b[i] & 1)) slots.push(i);
    }
    assert.equal(slots.length, (secret.length + 16) * 8);
    return slots;
  }
  assert.notDeepEqual(await occupied('key A'), await occupied('key B'));
});

test('all opaque slots can be used across keystream batches, without changing any other bytes', async () => {
  const carrier = opaqueCarrier(21504, 115);
  // One of every 21 pixels is translucent or fully transparent; 20,480 remain.
  for (let i = 0; i < 1024; i++) carrier[4 * 21 * i + 3] = i % 2 ? 254 : 0;
  const original = carrier.slice();
  assert.equal(payloadCapacity(carrier), 20480 * 3 / 8 - 52);
  const secret = Uint8Array.from({ length: payloadCapacity(carrier) }, (_, index) => index % 251);
  const saved = await embedPayload(carrier, secret, 'moss');
  assert.deepEqual(await extractPayload(saved, 'moss'), secret);
  assert.deepEqual(carrier, original);
  for (let i = 0; i < saved.length; i++) {
    if (i % 4 === 3 || carrier[i - i % 4 + 3] !== 255) assert.equal(saved[i], carrier[i]);
    else assert.equal(saved[i] >> 1, carrier[i] >> 1);
  }
  await assert.rejects(extractPayload(saved, 'moos'), /authentication failed/i);
  saved[saved.length - 4] ^= 1;
  await assert.rejects(extractPayload(saved, 'moss'), /authentication failed/i);
  await assert.rejects(embedPayload(carrier, new Uint8Array(secret.length + 1), 'moss'), /can hold/);
});

test('validates framing, opaque capacity and input keys before decryption', async () => {
  assert.throws(() => payloadCapacity(new Uint8ClampedArray(3)), /complete RGBA pixels/);
  const small = opaqueCarrier(138);
  await assert.rejects(embedPayload(small, new Uint8Array(), 'a'), /insufficient opaque pixels/);
  const enough = opaqueCarrier(139);
  assert.equal(payloadCapacity(enough), 0);
  await assert.rejects(extractPayload(enough, 'a'), /no complete keyed payload/i);
  await assert.rejects(embedPayload(enough, new Uint8Array(), ''), /enter a key/i);
  const saved = await embedPayload(enough, new Uint8Array(), 'a');
  assert.deepEqual(await extractPayload(saved, 'a'), new Uint8Array());
  // Claim 4 GiB minus one byte in a carrier that barely fits the empty envelope.
  for (let bit = 32; bit < 64; bit++) saved[4 * Math.floor(bit / 3) + bit % 3] |= 1;
  await assert.rejects(extractPayload(saved, 'a'), /declared payload length/i);
});
