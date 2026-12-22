// iPhones' VoIP tokens (migration 0046) and the push that rings a phone whose app is closed (TAM-08).
import { all, run } from '../db.ts';
import { apnsConfig, apnsVoip, type ApnsEnv } from '../apns.ts';

const TOKEN = /^[0-9a-fA-F]{64,200}$/;
export function saveVoipToken(userId: number, token: unknown, env: unknown): boolean {
  if (typeof token !== 'string' || !TOKEN.test(token) || (env !== 'production' && env !== 'sandbox')) return false;
  run(`INSERT INTO voip_tokens (token, user_id, env) VALUES (?, ?, ?)
       ON CONFLICT(token) DO UPDATE SET user_id = excluded.user_id, env = excluded.env`, token.toLowerCase(), userId, env);
  return true;
}
export const removeVoipToken = (userId: number, token: unknown) => {
  if (typeof token === 'string') run('DELETE FROM voip_tokens WHERE user_id = ? AND token = ?', userId, token.toLowerCase());
};
/** Whether this person has an iPhone that can be rung by push (and this server can send to Apple). */
export const canRingByPush = (userId: number) => !!apnsConfig() && all('SELECT 1 FROM voip_tokens WHERE user_id = ? LIMIT 1', userId).length > 0;

/** Ring every iPhone of `userId` by VoIP push. Returns how many pushes Apple accepted. */
export async function ringByPush(userId: number, payload: Record<string, unknown>): Promise<number> {
  let sent = 0;
  for (const r of all('SELECT token, env FROM voip_tokens WHERE user_id = ?', userId)) {
    try {
      const went = await apnsVoip(r.env as ApnsEnv, String(r.token), payload);
      if (went === 'gone') { run('DELETE FROM voip_tokens WHERE token = ?', r.token); continue; }
      run("UPDATE voip_tokens SET env = ?, last_ok_at = datetime('now') WHERE token = ?", went, r.token);
      sent++;
    } catch (e) { console.error('[voip]', (e as Error).message); }
  }
  return sent;
}
