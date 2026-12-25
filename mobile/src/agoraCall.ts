// Voice calls over Agora on the phone (the audio only); the same agreement as the web (web/src/agoraCall.ts):
//   the offer carries   a=x-tamtim-agora:<32 hex>   (the caller supports Agora; a fresh random key for this call)
//   the answer carries  a=x-tamtim-agora:1          (the callee joins Agora too)
// Without both, the call stays peer-to-peer. With both, each side joins the Agora channel named after the call id with a
// token from our server (GET /api/calls/:id/agora) and the audio is encrypted with AES-128-GCM2 under that key
// (secret = the 32 hex characters as text, salt = SHA-256 of the call id). Ringing, answering and hanging up stay on our
// own signalling (calls.tsx); the peer-to-peer connection is still made but carries no audio.
// The native Agora module is only in app builds made after it was added: an older build keeps peer-to-peer calls.
import { CryptoDigestAlgorithm, digestStringAsync, getRandomBytes } from 'expo-crypto';
import { Platform } from 'react-native';
import { api, ApiError } from './api';

type AgoraLib = typeof import('react-native-agora');
let lib: AgoraLib | null = null;
try { lib = require('react-native-agora') as AgoraLib; } catch { lib = null; }

export const AGORA_ATTR = 'a=x-tamtim-agora:';

let configured: Promise<boolean> | null = null;
/** Can this call go through Agora: this build has it and the server hands out tokens. Asked once, again after a failure. */
export const agoraOn = (): Promise<boolean> => {
  if (!lib) return Promise.resolve(false);
  return (configured ??= api<{ configured: boolean }>('/calls/agora').then(r => !!r.configured).catch(() => { configured = null; return false; }));
};

/** A fresh call key: 16 random bytes as 32 hex characters. */
export const newAgoraKey = () => Array.from(getRandomBytes(16), b => b.toString(16).padStart(2, '0')).join('');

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

export interface Pass { appId: string; channel: string; uid: number; token: string }
/** The token for this call. A server that has not seen the offer yet says 404, an older one refuses the callee (409) until the answer: a few quick retries. */
async function pass(call: string): Promise<Pass> {
  for (let i = 0; ; i++) {
    try { return await api<Pass>(`/calls/${encodeURIComponent(call)}/agora`); }
    catch (e) { if (i >= 8 || !(e instanceof ApiError) || (e.status !== 409 && e.status !== 404)) throw e; await new Promise(r => setTimeout(r, 250)); }
  }
}

export interface AgoraSession {
  /** Mute or unmute (silence keeps being sent, as on the direct path). */ setMuted(muted: boolean): void;
  /** The loudspeaker, or the earpiece. */ setSpeaker(on: boolean): void;
  /** Joined quietly while the call rang: now send the microphone and hear the other side. Safe to call twice. */ goLive(): void;
  /** Leave the channel. Safe to call twice. */ leave(): void;
}
export interface AgoraHandlers {
  /** The other person is in the channel and their voice is coming: the call is up. */ onRemote(): void;
  /** The connection to Agora was lost for good. */ onFailed(): void;
  /** Who is talking now (user ids, me included), about once a second: for a group call's green rings. */ onTalking?(ids: number[]): void;
}
/** Joining while the call still rings, so the voice is there the moment it is answered: nothing is sent, and the phone's
 *  ringing is left alone (the audio session is not touched) until goLive(). `listen`: hear the other side already (the caller). */
export interface AgoraQuiet { listen: boolean }
/** A group call hands its pass over with start/join, and renews it from its own route. */
export interface AgoraPasses { first?: Pass; renew?: () => Promise<Pass> }

// One engine for the app's life (made on the first call, kept: starting it takes a moment); one channel at a time.
type Engine = ReturnType<AgoraLib['createAgoraRtcEngine']>;
let engine: Engine | null = null;
let engineApp = '';
function engineFor(appId: string): Engine {
  const L = lib!;
  if (engine && engineApp === appId) return engine;
  if (engine) { try { engine.release(true); } catch { /* gone */ } engine = null; }
  const e = L.createAgoraRtcEngine();
  const r = e.initialize({ appId, channelProfile: L.ChannelProfileType.ChannelProfileCommunication, audioScenario: L.AudioScenarioType.AudioScenarioDefault });
  if (r < 0) { try { e.release(true); } catch { /* gone */ } throw new Error(`agora init ${r}`); }
  e.enableAudio();
  e.disableVideo();
  e.setDefaultAudioRouteToSpeakerphone(false);   // a phone call starts on the earpiece, as WhatsApp's
  engine = e; engineApp = appId;
  return e;
}

/** Join this call's channel. Without `quiet` the microphone is sent at once; with it, only after goLive(). */
export async function joinAgora(call: string, key: string, h: AgoraHandlers, passes: AgoraPasses = {}, quiet?: AgoraQuiet): Promise<AgoraSession> {
  const L = lib;
  if (!L) throw new Error('agora missing');
  const renew = passes.renew ?? (() => pass(call));
  const [p, saltHex] = await Promise.all([passes.first ? Promise.resolve(passes.first) : pass(call), digestStringAsync(CryptoDigestAlgorithm.SHA256, call)]);
  const salt = Array.from({ length: 32 }, (_, i) => parseInt(saltHex.slice(i * 2, i * 2 + 2), 16));
  const e = engineFor(p.appId);
  let gone = false, up = false, live = !quiet;
  const mine = (c: { channelId?: string }) => !gone && c.channelId === p.channel;
  const handler: Parameters<Engine['registerEventHandler']>[0] = {
    // Being in the channel is not the call being up (both sides are in it while it rings): only their voice arriving is.
    onRemoteAudioStateChanged: (c, uid, st) => {
      if (mine(c) && uid !== p.uid && !up && (st === L.RemoteAudioState.RemoteAudioStateStarting || st === L.RemoteAudioState.RemoteAudioStateDecoding)) { up = true; h.onRemote(); }
    },
    onConnectionStateChanged: (c, st, why) => {
      if (!mine(c)) return;
      if (st === L.ConnectionStateType.ConnectionStateFailed
        || (st === L.ConnectionStateType.ConnectionStateDisconnected && why !== L.ConnectionChangedReasonType.ConnectionChangedLeaveChannel)) h.onFailed();
    },
    onEncryptionError: c => { if (mine(c)) h.onFailed(); },
    onAudioVolumeIndication: (c, speakers) => {
      if (!h.onTalking || !mine(c)) return;
      h.onTalking(speakers.filter(x => (x.volume ?? 0) > 25).map(x => (x.uid === 0 ? p.uid : x.uid!)));
    },
    onTokenPrivilegeWillExpire: c => { if (mine(c)) renew().then(x => { if (!gone) e.renewToken(x.token); }).catch(() => { /* the call ends when it runs out */ }); },
  };
  e.registerEventHandler(handler);
  const enc = e.enableEncryption(true, { encryptionMode: L.EncryptionMode.Aes128Gcm2, encryptionKey: key, encryptionKdfSalt: salt });
  if (enc < 0) { e.unregisterEventHandler(handler); throw new Error(`agora encryption ${enc}`); }
  // While it rings the phone's own sounds (ringtone, ringback, CallKit) keep the audio session: Agora takes it at goLive().
  const restrict = (all: boolean) => {
    if (Platform.OS !== 'ios') return;   // Android has no such switch
    try { e.setAudioSessionOperationRestriction(all ? L.AudioSessionOperationRestriction.AudioSessionOperationRestrictionAll : L.AudioSessionOperationRestriction.AudioSessionOperationRestrictionNone); } catch { /* iPhone only */ }
  };
  restrict(!live);
  e.muteRecordingSignal(false);
  e.enableAudioVolumeIndication(h.onTalking ? 800 : 0, 3, true);   // only a group call shows who is talking
  const r = e.joinChannel(p.token, p.channel, p.uid, {
    channelProfile: L.ChannelProfileType.ChannelProfileCommunication,
    clientRoleType: L.ClientRoleType.ClientRoleBroadcaster,
    publishMicrophoneTrack: live, publishCameraTrack: false, autoSubscribeAudio: live || !!quiet?.listen, autoSubscribeVideo: false,
  });
  if (r < 0) { e.unregisterEventHandler(handler); throw new Error(`agora join ${r}`); }
  return {
    setMuted(m) { if (!gone) e.muteRecordingSignal(m); },
    setSpeaker(on) { if (!gone) e.setEnableSpeakerphone(on); },
    goLive() {
      if (gone || live) return;
      live = true;
      restrict(false);
      e.updateChannelMediaOptions({ publishMicrophoneTrack: true, autoSubscribeAudio: true });
    },
    leave() {
      if (gone) return;
      gone = true;
      restrict(false);
      try { e.leaveChannel(); } catch { /* gone */ }
      try { e.unregisterEventHandler(handler); } catch { /* gone */ }
      try { e.enableEncryption(false, {}); } catch { /* gone */ }
    },
  };
}
