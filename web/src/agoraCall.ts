// Voice calls over Agora (the audio only): ringing, answering and hanging up stay on our own signalling (callSignal.ts).
//
// Agreed per call inside the set-up messages both sides already send, so a phone that does not know Agora yet still gets
// a normal peer-to-peer call:
//   the offer carries   a=x-tamtim-agora:<32 hex>   (the caller supports Agora; a fresh random key for this call)
//   the answer carries  a=x-tamtim-agora:1          (the callee joins Agora too)
// Without both, the call stays peer-to-peer. With both, each side joins the Agora channel named after the call id with a
// token from our server (GET /api/calls/:id/agora), and the audio is encrypted with Agora's built-in AES-128-GCM2 under
// that key (secret = the 32 hex characters as text, salt = SHA-256 of the call id). Note: the Agora SDK hands the key to
// Agora's servers (wrapped in Agora's RSA key, which is why it may be at most 62 bytes), so this guards the audio on the way,
// not from Agora itself.
// The peer-to-peer connection is still made, for the in-call reactions; it just carries no audio.
import { api } from './api';

export const AGORA_ATTR = 'a=x-tamtim-agora:';

let configured: Promise<boolean> | null = null;
/** Does this server hand out Agora tokens (keys set)? Asked once per page. */
export const agoraOn = () => (configured ??= api<{ configured: boolean }>('/calls/agora').then(r => !!r.configured).catch(() => { configured = null; return false; }));

/** A fresh call key: 16 random bytes as 32 hex characters. */
export const newAgoraKey = () => [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');

/** The SDP as sent, with our line added at session level (before the first m= line, where an unknown attribute is ignored). */
export function withAgora(sdp: string, value: string): string {
  const i = sdp.search(/\r?\nm=/);
  return i < 0 ? `${sdp}${AGORA_ATTR}${value}\r\n` : `${sdp.slice(0, i)}\r\n${AGORA_ATTR}${value}${sdp.slice(i)}`;
}
/** Our line's value in a received SDP: the key (offer), '1' (answer), or null. */
export function agoraIn(sdp: string | undefined | null): string | null {
  const m = /(?:^|\r?\n)a=x-tamtim-agora:([0-9a-f]{32}|1)\r?(?:\n|$)/.exec(sdp ?? '');
  return m ? m[1] : null;
}

interface Pass { appId: string; channel: string; uid: number; token: string }
/** The token for this call. The callee's is refused (409) until the server has seen the answer, and the caller's is not
 *  found (404) until the server has the offer (it goes in its own request, which may still be on the way): a few quick retries. */
async function pass(call: string): Promise<Pass> {
  for (let i = 0; ; i++) {
    try { return await api<Pass>(`/calls/${encodeURIComponent(call)}/agora`); }
    catch (e: any) { if (i >= 12 || (e?.status !== 409 && e?.status !== 404)) throw e; await new Promise(r => setTimeout(r, 250)); }
  }
}

export interface AgoraSession {
  /** Start sending the microphone. */ publish(): Promise<void>;
  /** Another microphone in the middle of the call. */ replaceTrack(track: MediaStreamTrack): Promise<void>;
  /** Mute or unmute (silence keeps being sent, as on the direct path). */ setMuted(muted: boolean): void;
  /** Leave the channel and close everything. Safe to call twice. */ leave(): void;
}
export interface AgoraHandlers {
  /** The other person's voice (play it in the page's own audio element, so the speaker can be chosen). */ onRemote(track: MediaStreamTrack): void;
  /** 'good' | 'weak' | 'bad' from Agora's own network grades. */ onQuality(q: 'good' | 'weak' | 'bad'): void;
  /** The connection to Agora was lost for good. */ onFailed(): void;
}

/** Join the call's channel with this microphone track (not sending yet: publish() does that). */
export async function joinAgora(call: string, key: string, track: MediaStreamTrack, h: AgoraHandlers): Promise<AgoraSession> {
  const { default: AgoraRTC } = await import('agora-rtc-sdk-ng');   // about 1 MB, loaded only when a call uses it
  AgoraRTC.setLogLevel(3);   // errors only in the console
  const client = AgoraRTC.createClient({ mode: 'rtc', codec: 'vp8' });
  const salt = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(call)));
  client.setEncryptionConfig('aes-128-gcm2', key, salt);
  client.on('user-published', async (user, kind) => {
    if (kind !== 'audio') return;
    try { await client.subscribe(user, 'audio'); const tr = user.audioTrack?.getMediaStreamTrack(); if (tr) h.onRemote(tr); } catch { /* the call may be ending */ }
  });
  client.on('network-quality', s => {
    const worst = Math.max(s.downlinkNetworkQuality || 0, s.uplinkNetworkQuality || 0);   // 0 unknown, 1 best … 6 down
    if (worst) h.onQuality(worst <= 2 ? 'good' : worst <= 4 ? 'weak' : 'bad');
  });
  client.on('connection-state-change', (now, _prev, reason) => { if (now === 'DISCONNECTED' && reason !== 'LEAVE') h.onFailed(); });
  client.on('token-privilege-will-expire', async () => { try { await client.renewToken((await pass(call)).token); } catch { /* the call ends when it runs out */ } });
  const p = await pass(call);
  await client.join(p.appId, p.channel, p.token, p.uid);
  // Agora gets its own copy of the microphone track: closing an Agora track stops the track it was made from, and the call's
  // own track must outlive Agora (when the answer turns Agora down, the direct connection goes on with it).
  let mine = track.clone();
  let local = AgoraRTC.createCustomAudioTrack({ mediaStreamTrack: mine });
  let gone = false, sending = false;
  return {
    async publish() { if (gone || sending) return; sending = true; await client.publish([local]); },
    // An audio track cannot be swapped in place here: the old one stops being sent and the new one starts.
    async replaceTrack(tr) {
      const old = local, muted = !mine.enabled;
      mine = tr.clone(); mine.enabled = !muted;
      local = AgoraRTC.createCustomAudioTrack({ mediaStreamTrack: mine });
      if (!sending || gone) { old.close(); return; }
      await client.unpublish([old]).catch(() => {});
      old.close();
      await client.publish([local]).catch(() => {});
    },
    setMuted(m) { mine.enabled = !m; },
    leave() { if (gone) return; gone = true; local.close(); mine.stop(); client.removeAllListeners(); client.leave().catch(() => {}); },
  };
}

// ---- group calls (TAM-09) ----------------------------------------------------------------------------------------------
// Everyone joins the call's channel; each voice is played by Agora itself (one audio element per person). The key comes from
// our server with the join (POST /api/groupcalls…), and the token is renewed from GET /api/groupcalls/:id/agora.
export interface GroupPass { appId: string; channel: string; uid: number; token: string }
export interface GroupAgoraHandlers {
  /** Who is speaking now (user ids, me included as my own id), about every half second. */ onSpeaking(ids: number[]): void;
  /** Someone came into or went out of the audio channel (their user id): the page asks our server who is in the call. */ onPeople?(): void;
  onQuality(q: 'good' | 'weak' | 'bad'): void;
  onFailed(): void;
}
export interface GroupAgoraSession {
  replaceTrack(track: MediaStreamTrack): Promise<void>;
  setMuted(muted: boolean): void;
  /** Play everyone's voice on this speaker (where the browser allows choosing). */ setSpeaker(deviceId: string): void;
  leave(): void;
}

export async function joinGroupAgora(first: GroupPass, key: string, track: MediaStreamTrack, h: GroupAgoraHandlers): Promise<GroupAgoraSession> {
  const { default: AgoraRTC } = await import('agora-rtc-sdk-ng');
  AgoraRTC.setLogLevel(3);
  const client = AgoraRTC.createClient({ mode: 'rtc', codec: 'vp8' });
  const call = first.channel;
  const salt = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(call)));
  client.setEncryptionConfig('aes-128-gcm2', key, salt);
  let speaker = '';
  client.on('user-published', async (user, kind) => {
    if (kind !== 'audio') return;
    try {
      await client.subscribe(user, 'audio');
      if (speaker) await user.audioTrack?.setPlaybackDevice(speaker).catch(() => {});
      user.audioTrack?.play();
    } catch { /* they may be leaving */ }
  });
  client.on('user-joined', () => h.onPeople?.());
  client.on('user-left', () => h.onPeople?.());
  client.enableAudioVolumeIndicator();
  client.on('volume-indicator', (list: Array<{ uid: number | string; level: number }>) => {
    h.onSpeaking(list.filter(v => v.level > 5).map(v => (Number(v.uid) || first.uid)));   // my own line comes as uid 0
  });
  client.on('network-quality', s => {
    const worst = Math.max(s.downlinkNetworkQuality || 0, s.uplinkNetworkQuality || 0);
    if (worst) h.onQuality(worst <= 2 ? 'good' : worst <= 4 ? 'weak' : 'bad');
  });
  client.on('connection-state-change', (now, _prev, reason) => { if (now === 'DISCONNECTED' && reason !== 'LEAVE') h.onFailed(); });
  client.on('token-privilege-will-expire', async () => {
    try { await client.renewToken((await api<GroupPass>(`/groupcalls/${encodeURIComponent(call)}/agora`)).token); } catch { /* it ends when it runs out */ }
  });
  await client.join(first.appId, first.channel, first.token, first.uid);
  let mine = track.clone();
  let local = AgoraRTC.createCustomAudioTrack({ mediaStreamTrack: mine });
  let gone = false;
  await client.publish([local]);
  return {
    async replaceTrack(tr) {
      if (gone) return;
      const old = local, muted = !mine.enabled;
      mine = tr.clone(); mine.enabled = !muted;
      local = AgoraRTC.createCustomAudioTrack({ mediaStreamTrack: mine });
      await client.unpublish([old]).catch(() => {});
      old.close();
      await client.publish([local]).catch(() => {});
    },
    setMuted(m) { mine.enabled = !m; },
    setSpeaker(id) { speaker = id; for (const u of client.remoteUsers) void u.audioTrack?.setPlaybackDevice(id).catch(() => {}); },
    leave() { if (gone) return; gone = true; local.close(); mine.stop(); client.removeAllListeners(); client.leave().catch(() => {}); },
  };
}
