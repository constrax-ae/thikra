// The phone's one outbox and one sender for the signed-in person, the counterpart of web/src/sending.ts and over the same
// shared code (core/outbox.ts, core/sender.ts): a message written without signal is kept on the phone, survives closing the
// app, and goes out when the connection returns, in the order written, never twice. Photos, videos and files have their own
// resumable outbox (uploads.ts), started and stopped here with it. Encrypted chats use neither: they are encrypted and sent at once.
import { AppState } from 'react-native';
import { Storage } from 'expo-sqlite/kv-store';
import { createOutbox, type Outbox } from '../../core/outbox';
import { createSender, type Sender } from '../../core/sender';
import { api, ApiError } from './api';
import { live } from './live';
import { clearUploads, kickUploads, startUploads } from './uploads';

interface Sending { userId: number; box: Outbox; sender: Sender; stop(): void }
let current: Sending | null = null;

/** A synchronous store on the phone, shaped like a browser's localStorage (what the outbox expects). */
const store = {
  getItem: (k: string) => Storage.getItemSync(k),
  setItem: (k: string, v: string) => { Storage.setItemSync(k, v); },
  removeItem: (k: string) => { Storage.removeItemSync(k); },
};

export function startSending(userId: number): Sending {
  if (current?.userId === userId) return current;
  current?.stop();
  const box = createOutbox(store, userId);
  const sender = createSender(box, {
    connected: () => live.connected,
    socketSend: i => live.send({ t: 'send', circle: i.circle, client_msg_id: i.cid, body: i.body, reply_to: i.replyTo, mentions: i.mentions ?? [], written_ago: Date.now() - i.at, ...(i.preview ? { preview: i.preview } : {}) }),
    httpSend: async i => {
      try { await api(`/circles/${i.circle}/messages`, { body: { body: i.body, client_msg_id: i.cid, reply_to: i.replyTo, mentions: i.mentions ?? [], written_ago: Date.now() - i.at, ...(i.preview ? { preview: i.preview } : {}) } }); }
      catch (e) { throw { code: e instanceof ApiError ? (e.status === 0 ? 'network' : e.code) : 'generic' }; }
    },
  });
  const off = live.on(f => {
    if (f.t === 'open') { sender.kick(); kickUploads(); }
    else if (f.t === 'close') sender.socketClosed();
    else if (f.t === 'ack' && typeof f.client_msg_id === 'string') sender.acked(f.client_msg_id);
    else if (f.t === 'err' && typeof f.client_msg_id === 'string') sender.errored(f.client_msg_id, String(f.error ?? 'generic'));
  });
  const timer = setInterval(sender.kick, 3000);
  const app = AppState.addEventListener('change', s => { if (s === 'active') { sender.kick(); kickUploads(); } });
  sender.kick();
  startUploads(userId);
  current = { userId, box, sender, stop() { off(); clearInterval(timer); app.remove(); if (current?.userId === userId) current = null; } };
  return current;
}

export const getSending = (): Sending | null => current;

/** Signing out: stop, and leave nothing unsent on this phone. */
export function endSending() { current?.box.clear(); current?.stop(); clearUploads(); }
