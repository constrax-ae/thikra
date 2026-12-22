import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agoraIn, newAgoraKey, withAgora } from './src/agoraCall.ts';

const sdp = 'v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\na=group:BUNDLE 0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=mid:0\r\n';

test('the Agora line goes in at session level, before the first m= line, and reads back', () => {
  const key = newAgoraKey();
  assert.match(key, /^[0-9a-f]{32}$/);   // Agora wraps the key in a 1024-bit RSA key: it must stay under 62 bytes
  assert.notEqual(key, newAgoraKey());
  const offer = withAgora(sdp, key);
  assert.ok(offer.indexOf(`a=x-tamtim-agora:${key}\r\n`) < offer.indexOf('m=audio'));
  assert.ok(offer.endsWith('a=mid:0\r\n'));
  assert.equal(agoraIn(offer), key);
  assert.equal(agoraIn(withAgora(sdp, '1')), '1');
  assert.equal(agoraIn(withAgora('v=0\r\n', '1')), '1');   // no m= line: at the end
  assert.equal(agoraIn(withAgora(sdp.replace(/\r\n/g, '\n'), key)), key);
});

test('a plain SDP (a phone without Agora) or a strange value means no Agora', () => {
  assert.equal(agoraIn(sdp), null);
  assert.equal(agoraIn(undefined), null);
  assert.equal(agoraIn(''), null);
  assert.equal(agoraIn(withAgora(sdp, 'abc')), null);
  assert.equal(agoraIn(withAgora(sdp, 'a'.repeat(64))), null);
  assert.equal(agoraIn(withAgora(sdp, 'A'.repeat(32))), null);
  assert.equal(agoraIn(`${sdp}a=x-tamtim-agora:2\r\n`), null);
});
