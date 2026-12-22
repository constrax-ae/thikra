// ---- Agora voice calls: the token that lets one person join one call's channel ------------------------------------------
// Ringing, answering and hanging up stay on our own signalling (calls.ts, call-poll.ts, VoIP push); only the audio goes
// through Agora. The project is in secured mode (App ID + token), so nobody joins a channel without a token from here.
// AGORA_APP_ID is an identifier; AGORA_APP_CERTIFICATE is a secret and never leaves this server.
import agoraToken from 'agora-token';

const { RtcTokenBuilder, RtcRole } = agoraToken as unknown as typeof import('agora-token');

/** How long a token lasts. A call that runs longer renews it (the web and the phone ask again before it runs out). */
export const TOKEN_SECONDS = 3600;

const env = (k: string) => (process.env[k] ?? '').trim();
const HEX32 = /^[0-9a-f]{32}$/i;
export const agoraConfigured = () => HEX32.test(env('AGORA_APP_ID')) && HEX32.test(env('AGORA_APP_CERTIFICATE'));

/** One person's pass into one call's channel: their user id is their Agora uid, and the call id is the channel. */
export function agoraPass(callId: string, userId: number, now = Date.now()) {
  if (!agoraConfigured()) return null;
  const appId = env('AGORA_APP_ID');
  const token = RtcTokenBuilder.buildTokenWithUid(appId, env('AGORA_APP_CERTIFICATE'), callId, userId, RtcRole.PUBLISHER, TOKEN_SECONDS, TOKEN_SECONDS);
  return { appId, channel: callId, uid: userId, token, expiresAt: new Date(now + TOKEN_SECONDS * 1000).toISOString() };
}
