import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CALLS_IN_UI, fingerprintOf, safetyCode, gradeQuality, readQuality, clock, endKey } from './src/calls.ts';

const fp = (h: string) => `v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=fingerprint:sha-256 ${h}\r\na=setup:actpass\r\n`;

test('the DTLS fingerprint is read from an SDP; none gives null', () => {
  assert.equal(fingerprintOf(fp('aa:bb:cc')), 'AA:BB:CC');
  assert.equal(fingerprintOf('v=0\r\n'), null);
  assert.equal(fingerprintOf(`${fp('aa:bb')}a=fingerprint:sha-256 aa:bb\r\n`), 'AA:BB', 'the same one twice is fine');
  assert.equal(fingerprintOf(`a=fingerprint:sha-256 11:22\r\n${fp('aa:bb')}`), null, 'two different ones: refused');
});

test('the safety code is the same on both phones whichever side asks, 15 digits in three groups, and changes if one key changes', async () => {
  const mine = fp('AA:11:22:33'), theirs = fp('BB:44:55:66');
  const x = await safetyCode(mine, theirs), y = await safetyCode(theirs, mine);
  assert.equal(x, y);
  assert.match(x!, /^\d{5} \d{5} \d{5}$/);
  assert.notEqual(await safetyCode(mine, fp('BB:44:55:67')), x);
  assert.equal(await safetyCode(mine, 'v=0'), null, 'no fingerprint, no code');
});

test('quality: good / weak / bad from round trip and packet loss; nothing known gives null', () => {
  assert.equal(gradeQuality({ rttMs: 80, lossPct: 0 }), 'good');
  assert.equal(gradeQuality({ rttMs: 250, lossPct: 0 }), 'weak');
  assert.equal(gradeQuality({ rttMs: 80, lossPct: 5 }), 'weak');
  assert.equal(gradeQuality({ rttMs: 500, lossPct: 0 }), 'bad');
  assert.equal(gradeQuality({ rttMs: 80, lossPct: 15 }), 'bad');
  assert.equal(gradeQuality({ rttMs: null, lossPct: null }), null);
  assert.equal(gradeQuality({ rttMs: null, lossPct: 12 }), 'bad');
});

test('stats: round trip from the selected pair, loss from what arrived since the last look', () => {
  const rep = (lost: number, got: number) => [
    { type: 'candidate-pair', state: 'succeeded', nominated: true, currentRoundTripTime: 0.12 },
    { type: 'inbound-rtp', kind: 'audio', packetsLost: lost, packetsReceived: got },
  ];
  const first = readQuality(rep(2, 98), null);
  assert.equal(first.rttMs, 120); assert.equal(first.lossPct, 2);
  const second = readQuality(rep(12, 188), first.next);   // 10 lost of 100 more
  assert.equal(second.lossPct, 10);
  assert.deepEqual(readQuality([], null).rttMs, null);
  assert.equal(readQuality([{ type: 'remote-inbound-rtp', kind: 'audio', roundTripTime: 0.3 }], null).rttMs, 300, 'falls back to the remote report');
});

test('time and end reasons', () => {
  assert.equal(clock(5), '0:05'); assert.equal(clock(65), '1:05'); assert.equal(clock(3725), '1:02:05');
  assert.equal(endKey('declined'), 'declined'); assert.equal(endKey('timeout'), 'noAnswer'); assert.equal(endKey('weird'), 'ended');
  assert.equal(endKey('lost'), 'lost'); assert.equal(endKey('offline'), 'offline'); assert.equal(endKey('cancelled'), 'ended');
});

/** TAM-08 (18 Dec 2026): 1:1 voice calls are back in scope, so a one-to-one chat's header offers a voice call. Never video. */
test('a one-to-one chat offers a voice call, and nothing offers video', () => {
  assert.equal(CALLS_IN_UI, true, 'voice calls are offered');
  const header = readFileSync('web/src/CircleView.tsx', 'utf8');
  assert.match(header, /\{CALLS_IN_UI && [^}]*<CallButton/, 'the one place that draws the button asks first');
  assert.doesNotMatch(readFileSync('web/src/CallUi.tsx', 'utf8'), /video:\s*true/, 'no call ever asks for the camera');
});

// ---- signalling over HTTP (callSignal.ts, TAM-08) ----------------------------------------------------------------
import { callSignal, newClientId } from './src/callSignal.ts';

test('the page id fits what the server accepts', () => {
  for (let i = 0; i < 20; i++) assert.match(newClientId(), /^[A-Za-z0-9_-]{16}$/);
});

test('events from the long poll reach listeners; frames go out in order with the page id; stop ends the asking', async () => {
  const posted: any[] = []; let polls = 0;
  const replies = [[{ t: 'call_incoming', call: 'c1' }], [{ t: 'call_end', call: 'c1' }]];
  const fake = (async (url: string, init: any) => {
    if (url.startsWith('/api/calls/frame')) { await new Promise(r => setTimeout(r, posted.length ? 0 : 5)); posted.push(JSON.parse(init.body)); return new Response('{"ok":true}'); }
    polls++;
    const ev = replies.shift();
    if (!ev) return new Promise<Response>((_, no) => init.signal.addEventListener('abort', () => no(new Error('aborted'))));
    return new Response(JSON.stringify({ events: ev }));
  }) as typeof fetch;
  const s = callSignal(fake, async () => {});
  const got: string[] = [];
  s.on(f => got.push(f.t));
  s.start(); s.start();   // a second start is ignored
  await new Promise(r => setTimeout(r, 20));
  assert.deepEqual(got, ['call_incoming', 'call_end']);
  assert.equal(s.connected, true);
  s.send({ t: 'call_offer', call: 'c2', circle: 3, sdp: 'x' }); s.send({ t: 'call_ice', call: 'c2', candidate: null });
  await new Promise(r => setTimeout(r, 20));
  assert.deepEqual(posted.map(p => p.frame.t), ['call_offer', 'call_ice'], 'the slower first POST is not overtaken');
  assert.equal(posted[0].client, posted[1].client);
  s.stop();
  const before = polls;
  await new Promise(r => setTimeout(r, 20));
  assert.equal(polls, before, 'no more polling after stop');
});

test('a stop then start (React double mount) leaves one loop asking', async () => {
  let open = 0, maxOpen = 0;
  const fake = ((_url: string, init: any) => { open++; maxOpen = Math.max(maxOpen, open);
    return new Promise<Response>((_, no) => init.signal.addEventListener('abort', () => { open--; no(new Error('aborted')); })); }) as typeof fetch;
  const s = callSignal(fake, async () => {});
  assert.equal(s.connected, true, 'a page that has not failed yet may call at once');
  s.start(); s.stop(); s.start();
  await new Promise(r => setTimeout(r, 20));
  assert.equal(open, 1);
  s.stop();
});

test('a failed events request marks the page not connected until one succeeds', async () => {
  let n = 0;
  const fake = ((_url: string, init: any) => {
    n++;
    if (n === 1) return Promise.resolve(new Response('{}', { status: 401 }));
    if (n === 2) return Promise.resolve(new Response('{"events":[]}'));
    return new Promise<Response>((_, no) => init.signal.addEventListener('abort', () => no(new Error('aborted'))));
  }) as typeof fetch;
  const seen: boolean[] = [];
  const s = callSignal(fake, async () => { seen.push(s.connected); });
  s.start();
  await new Promise(r => setTimeout(r, 20));
  assert.deepEqual(seen, [false]);
  assert.equal(s.connected, true);
  s.stop();
});

test('signal: a closing page tells the server it left (keepalive), with its own page id', async () => {
  const sent: Array<{ url: string; init?: RequestInit }> = [];
  const fake = (async (url: string, init?: RequestInit) => {
    sent.push({ url, init });
    if (url.startsWith('/api/calls/events')) return new Promise(() => {});   // the long poll keeps waiting
    return new Response('{}');
  }) as unknown as typeof fetch;
  const s = callSignal(fake, async () => {});
  s.start();
  await new Promise(r => setTimeout(r, 0));
  const client = new URL(sent[0].url, 'http://x').searchParams.get('client');
  s.leave();
  await new Promise(r => setTimeout(r, 0));
  const bye = sent.find(x => x.url === '/api/calls/leave');
  assert.ok(bye, 'sent');
  assert.equal(bye!.init?.keepalive, true, 'outlives the page');
  assert.deepEqual(JSON.parse(String(bye!.init?.body)), { client });
  s.stop();
});

test('signal: "on screen" and "typing" go over the call channel for a page without a socket, with the page id', async () => {
  const sent: Array<{ url: string; init?: RequestInit }> = [];
  const fake = (async (url: string, init?: RequestInit) => { sent.push({ url, init }); return url.startsWith('/api/calls/events') ? new Promise(() => {}) : new Response('{}'); }) as unknown as typeof fetch;
  const s = callSignal(fake, async () => {});
  s.start();
  await new Promise(r => setTimeout(r, 0));
  const client = new URL(sent[0].url, 'http://x').searchParams.get('client');
  s.sendLive({ t: 'typing', circle: 5, on: true, kind: 'text' });
  await new Promise(r => setTimeout(r, 0));
  const f = sent.find(x => x.url === '/api/live/frame');
  assert.deepEqual(JSON.parse(String(f!.init?.body)), { client, frame: { t: 'typing', circle: 5, on: true, kind: 'text' } });
  s.stop();
});

import { voiceSdp, readPath } from './src/calls.ts';
test('voiceSdp: opus gets mono, FEC, DTX and a speech bitrate; other params stay; no opus, no change', () => {
  const sdp = 'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111 0\r\na=rtpmap:111 opus/48000/2\r\na=fmtp:111 minptime=10;useinbandfec=0\r\na=rtpmap:0 PCMU/8000\r\n';
  const out = voiceSdp(sdp);
  assert.match(out, /a=fmtp:111 minptime=10;useinbandfec=1;usedtx=1;stereo=0;sprop-stereo=0;maxaveragebitrate=32000\r\n/);
  assert.equal(out.split('a=fmtp:111').length, 2, 'one fmtp line');
  const bare = 'v=0\r\na=rtpmap:109 opus/48000/2\r\n';
  assert.match(voiceSdp(bare), /a=rtpmap:109 opus\/48000\/2\r\na=fmtp:109 useinbandfec=1;usedtx=1/);
  const none = 'v=0\r\na=rtpmap:0 PCMU/8000\r\n';
  assert.equal(voiceSdp(none), none);
});
test('readPath: direct or through the relay (and its transport), with relay bytes, from getStats', () => {
  const direct = readPath([
    { id: 'T', type: 'transport', selectedCandidatePairId: 'P' },
    { id: 'P', type: 'candidate-pair', localCandidateId: 'L', remoteCandidateId: 'R', currentRoundTripTime: 0.08, bytesSent: 1000, bytesReceived: 2000 },
    { id: 'L', type: 'local-candidate', candidateType: 'srflx' }, { id: 'R', type: 'remote-candidate', candidateType: 'host' },
    { id: 'I', type: 'inbound-rtp', kind: 'audio', packetsLost: 1, packetsReceived: 99, jitter: 0.012 },
  ]);
  assert.deepEqual(direct, { path: 'direct', relayBytes: 0, rttMs: 80, jitterMs: 12, lossPct: 1 });
  const relay = readPath([
    { id: 'P', type: 'candidate-pair', selected: true, state: 'succeeded', localCandidateId: 'L', remoteCandidateId: 'R', bytesSent: 500, bytesReceived: 700 },
    { id: 'L', type: 'local-candidate', candidateType: 'relay', relayProtocol: 'tls' }, { id: 'R', type: 'remote-candidate', candidateType: 'srflx' },
  ]);
  assert.equal(relay.path, 'relay'); assert.equal(relay.proto, 'tls'); assert.equal(relay.relayBytes, 1200);
  assert.equal(readPath([]).path, 'none');
});

test('the microphone has a time limit: a browser that never answers ends the wait, and a late stream is stopped', async t => {
  const { micWithin } = await import('./src/calls.ts');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let resolve!: (s: any) => void, stopped = 0;
  const nav = globalThis.navigator as any;
  const old = nav?.mediaDevices;
  Object.defineProperty(globalThis, 'navigator', { value: { mediaDevices: { getUserMedia: () => new Promise(r => { resolve = r; }) } }, configurable: true });
  try {
    const p = micWithin({ audio: true }, false);
    t.mock.timers.tick(10_000);
    await assert.rejects(p, (e: any) => e.name === 'TimeoutError');
    resolve({ getTracks: () => [{ stop: () => { stopped++; } }] });
    await new Promise(r => setImmediate(r));
    assert.equal(stopped, 1, 'the stream that came too late is stopped, so the microphone light goes off');
    const asked = micWithin({ audio: true }, true);
    t.mock.timers.tick(10_000);
    const fine = { getTracks: () => [] };
    resolve(fine);
    assert.equal(await asked, fine, 'while the person is being asked, 10 s is not the limit');
  } finally {
    Object.defineProperty(globalThis, 'navigator', { value: old ? { ...nav, mediaDevices: old } : nav, configurable: true });
  }
});
