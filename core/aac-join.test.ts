// Joining paused-and-continued voice recordings into one ADTS stream. Fixtures: two short AAC .m4a files made with
// macOS afconvert (mono, 44.1 kHz, 0.6 s and 0.4 s), the same format both phones record.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AacJoinError, aacFrames, isAdts, joinAacMp4 } from './aac-join.ts';

const a = new Uint8Array(readFileSync(new URL('./fixtures/voice-440hz.m4a', import.meta.url)));
const b = new Uint8Array(readFileSync(new URL('./fixtures/voice-660hz.m4a', import.meta.url)));

/** Walks an ADTS stream frame by frame; returns the payloads, failing on any header that does not hold. */
function readAdts(s: Uint8Array) {
  const frames: Uint8Array[] = [];
  let at = 0;
  while (at < s.length) {
    assert.equal(s[at], 0xff); assert.equal(s[at + 1], 0xf1, 'sync, MPEG-4, no CRC');
    const len = ((s[at + 3] & 3) << 11) | (s[at + 4] << 3) | (s[at + 5] >> 5);
    assert.ok(len > 7 && at + len <= s.length, 'frame length inside the stream');
    assert.equal((s[at + 2] >> 6) + 1, 2, 'AAC LC');
    assert.equal((s[at + 2] >> 2) & 0x0f, 4, '44.1 kHz');
    assert.equal(((s[at + 2] & 1) << 2) | (s[at + 3] >> 6), 1, 'mono');
    frames.push(s.subarray(at + 7, at + len));
    at += len;
  }
  return frames;
}

test('aac join: reads the AAC frames and format of an .m4a recording', () => {
  const { config, frames } = aacFrames(a);
  assert.deepEqual(config, { objectType: 2, rateIndex: 4, channels: 1 });
  assert.equal(frames.length, 28);
  assert.ok(frames.every(f => f.length > 0));
});

test('aac join: two recordings become one ADTS stream holding every frame of both, untouched and in order', () => {
  const joined = joinAacMp4([a, b]);
  assert.ok(isAdts(joined));
  const got = readAdts(joined);
  const want = [...aacFrames(a).frames, ...aacFrames(b).frames];
  assert.equal(got.length, want.length);
  got.forEach((f, i) => assert.deepEqual(f, want[i], `frame ${i}`));
});

test('aac join: one recording alone also converts (a single piece is sent as it is, but must not break)', () => {
  assert.equal(readAdts(joinAacMp4([a])).length, 28);
});

test('aac join: refuses what is not an MP4 recording, or recordings in different formats', () => {
  assert.throws(() => joinAacMp4([]), AacJoinError);
  assert.throws(() => joinAacMp4([new TextEncoder().encode('not audio at all, just text')]), AacJoinError);
  assert.throws(() => joinAacMp4([new Uint8Array([0xff, 0xf1, 0x50, 0x80, 0x00, 0x1f, 0xfc, 1, 2])]), AacJoinError);   // ADTS header, frame cut short
  assert.equal(isAdts(a), false);
});

test('aac join: a note joined before (a kept draft) can be carried on: ADTS plus a new recording, every frame kept', () => {
  const first = joinAacMp4([a]);
  const again = readAdts(joinAacMp4([first, b]));
  const want = [...aacFrames(a).frames, ...aacFrames(b).frames];
  assert.equal(again.length, want.length);
  again.forEach((f, i) => assert.deepEqual(f, want[i], `frame ${i}`));
});
