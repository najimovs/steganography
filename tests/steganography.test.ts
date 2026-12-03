import assert from 'node:assert/strict';
import test from 'node:test';
import { inflateSync } from 'node:zlib';
import { PDFDocument, PDFName } from 'pdf-lib';
import { AuthenticationError, ENVELOPE_OVERHEAD, PayloadFormatError, openText, sealText } from '../src/crypto';
import { readCarrier } from '../src/deflate';
import { openPdf } from '../src/pdf';
import { InsufficientCapacityError, embedSecret, extractSecret, inspectPdf, secretByteLength } from '../src/steganography';
import { maximumEnvelopeSize } from '../src/steganography/capacity';

async function publicPdf(lengths: number[]) {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([100, 100]);
  const streams = lengths.map(length => {
    const operators = length >= 16 ? '0 0 12 12 re f\n' : 'q Q\n';
    assert.ok(length >= operators.length);
    return pdf.context.register(pdf.context.flateStream(operators.padEnd(length, ' ')));
  });
  page.node.set(PDFName.of('Contents'), pdf.context.obj(streams));
  return pdf.save({ useObjectStreams: false });
}

test('a complete envelope spans page streams and preserves public bytes at exact capacity', async () => {
  const source = await publicPdf([6, 184, 220]);
  const { capacityBytes, streamCount } = await inspectPdf(source);
  assert.equal(capacityBytes, 205 - ENVELOPE_OVERHEAD);
  assert.equal(streamCount, 3);
  const head = '\uFEFFXabar\r\n🌳 — ';
  const message = head + 'a'.repeat(capacityBytes - secretByteLength(head));
  const result = await embedSecret(source, message, ' maxfiy kalit ');
  assert.equal(await extractSecret(result, ' maxfiy kalit '), message);
  await assert.rejects(extractSecret(result, 'maxfiy kalit'), AuthenticationError);
  const original = await openPdf(source);
  const rewritten = await openPdf(result);
  assert.deepEqual(rewritten.streams.map(s => s.id), original.streams.map(s => s.id));
  for (let index = 0; index < original.streams.length; index++) {
    assert.deepEqual(inflateSync(rewritten.streams[index].bytes), inflateSync(original.streams[index].bytes));
  }

  const updated = await embedSecret(result, 'new', 'other');
  assert.equal(await extractSecret(updated, 'other'), 'new');
  assert.equal(readCarrier((await openPdf(updated)).streams[2].bytes).length, 0);
});

test('capacity accounts for UTF-8 and envelope overhead before embedding', async () => {
  const small = await publicPdf([8]);
  assert.equal((await inspectPdf(small)).capacityBytes, 0);
  await assert.rejects(embedSecret(small, '', 'pass'), InsufficientCapacityError);
  const source = await publicPdf([2 * (ENVELOPE_OVERHEAD + 3)]);
  await assert.rejects(embedSecret(source, '🌳', 'pass'), (error: unknown) =>
    error instanceof InsufficientCapacityError && error.requiredBytes === 4 && error.capacityBytes === 3);
  await assert.rejects(extractSecret(source, 'pass'), PayloadFormatError);
  await assert.rejects(embedSecret(source, '\uD800', 'pass'), /unpaired Unicode surrogate/);
  await assert.rejects(embedSecret(source, 'a', '\uDC00'), /unpaired Unicode surrogate/);
});

test('output capacity reserves space for old streams that a shorter replacement must clear', () => {
  const streams = [
    { capacity: 3, baseGrowth: -15, previousPayload: false },
    { capacity: 10, baseGrowth: 40, previousPayload: true },
    { capacity: 7, baseGrowth: 20, previousPayload: true },
  ];
  // Prefixes can use the slack in stream one. Even a one-byte message needs
  // another 60 bytes of headroom to clear the existing prefixes in two and three.
  assert.equal(maximumEnvelopeSize(streams, 59), 0);
  assert.equal(maximumEnvelopeSize(streams, 60), 1);
  assert.equal(maximumEnvelopeSize(streams, 74), 2);
  assert.equal(maximumEnvelopeSize(streams, 75), 3);
  assert.equal(maximumEnvelopeSize(streams, 115), 7);
  assert.equal(maximumEnvelopeSize(streams, 245), 20);
});

test('version 1 opens an independent Argon2id and AES-GCM reference vector', async () => {
  // Produced using Node crypto.argon2Sync and crypto.createCipheriv.
  const vector = Uint8Array.from(Buffer.from(
    '504453310000000c000102030405060708090a0b0c0d0e0f101112131415161718191a1b' +
    '83f0d542c1bfd4e7d9e813a3410477272b466a1434eff61cf71250dd', 'hex'));
  assert.equal(await openText(vector, 'example passphrase'), 'Known answer');
  vector[8] ^= 1;
  await assert.rejects(openText(vector, 'example passphrase'), AuthenticationError);
});

test('every encryption uses a fresh salt and nonce and authenticates the message', async () => {
  const bytes = new TextEncoder().encode('test');
  const a = await sealText(bytes, 'a password');
  const b = await sealText(bytes, 'a password');
  assert.notDeepEqual(a.subarray(8, 24), b.subarray(8, 24));
  assert.notDeepEqual(a.subarray(24, 36), b.subarray(24, 36));
  a[a.length - 1] ^= 1;
  await assert.rejects(openText(a, 'a password'), AuthenticationError);
  b[4] = 0xff;
  await assert.rejects(openText(b, 'a password'), PayloadFormatError);
});
