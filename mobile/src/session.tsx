import { AppState } from 'react-native';
import { Image } from 'expo-image';
// Who is signed in on this phone, shared by every screen (it used to live in App.tsx's state).
// undefined = still reading the saved session; null = signed out.
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, ApiError, clearSession, loadSession, type Me } from './api';
import { Storage } from 'expo-sqlite/kv-store';
import { startE2ee, stopE2ee } from './e2ee';
import { devSignIn } from './platform/devSignIn';
import { endSending, startSending } from './sending';
import { sweepViewOnce } from './media';
import { playbackMode } from './Recorder';
import { chatLock } from './chatLock';
import { disablePush, refreshPush, setBadge, watchBadge } from './push';
import { resyncReminders } from './reminders';
import { resumeShares, stopWatching } from './livelocation';
import { setOwnNumber } from './addressBook';
import { startCallListener } from './calls';

interface Session {
  me: Me | null | undefined;
  /** Fetch /me again (after signing in, or after a profile change). */
  refresh: () => Promise<void>;
  /** Forget the session on this phone (the server call is the caller's). */
  signedOut: () => Promise<void>;
  /** Unread chats for the tab badge, reported by the chat list. */
  unread: number;
  setUnread: (n: number) => void;
}

// One context for the life of the app: if this file is evaluated again (a reload of the code while the app runs), a new
// context would leave every screen outside the provider and show "useSession outside SessionProvider" (QA #3).
const g = globalThis as { __tamtimSessionCtx?: React.Context<Session | null> };
const Ctx = (g.__tamtimSessionCtx ??= createContext<Session | null>(null));

// The last /me the server gave, kept on this phone: with no connection at start the app opens signed in with it (as
// WhatsApp does) instead of showing the sign-in screen to someone who is still signed in. Only a refused session
// (401) signs out.
const ME_KEY = 'thekra.me';
const remember = (m: Me) => { Storage.setItem(ME_KEY, JSON.stringify(m)).catch(() => {}); };
async function remembered(): Promise<Me | null> { try { const s = await Storage.getItem(ME_KEY); return s ? JSON.parse(s) as Me : null; } catch { return null; } }
/** No answer in time counts as offline: the app must not sit on a blank screen waiting for a network that is not there. */
const inTime = <T,>(p: Promise<T>, ms: number) => Promise.race([p, new Promise<T>((_, no) => setTimeout(() => no(new ApiError('offline', 0)), ms))]);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [unread, setUnread] = useState(0);
  const [stale, setStale] = useState(false);   // opened with the remembered profile: check with the server again
  const refresh = useCallback(() => api<Me>('/me').then(m => { remember(m); setStale(false); setMe(m); }).catch(() => setMe(null)), []);
  // The keys stay on the phone after signing out, so signing back in keeps the encrypted chats.
  // Unregistering this phone's push is a network call: it goes on in the background, so signing out shows the sign-in
  // screen at once (it waited on that call and the screen stayed blank for up to 15 s, T34). Everything on the phone is
  // cleared before the screen changes.
  const signedOut = useCallback(async () => {
    const unpush = disablePush().catch(() => {});
    stopE2ee(); endSending(); await chatLock.clear();
    await Image.clearDiskCache().catch(() => false);   // the pictures kept for offline (NetImage) leave with the account
    Storage.removeItem(ME_KEY).catch(() => {}); Storage.removeItem('thekra.chats').catch(() => {}); Storage.removeItem('thekra.memory').catch(() => {}); Storage.removeItem('thekra.msgs').catch(() => {});
    // The messages read this session, in memory, go too (required here, not imported: the chat screen depends on this file).
    try { (require('./ChatScreen') as typeof import('./ChatScreen')).clearChatCaches(); } catch { /* not loaded yet */ }
    setUnread(0); setStale(false); setMe(null);
    await Promise.race([unpush, new Promise(r => setTimeout(r, 3000))]);
    await clearSession();
  }, []);
  // No saved session: in a development build against this Mac's server, a QA account may sign itself in (platform/devSignIn.ts).
  useEffect(() => {
    (async () => {
      // A saved session that the server still accepts; otherwise (none, or refused) the dev sign-in may step in.
      if (await loadSession()) {
        try { const m = await inTime(api<Me>('/me'), 8000); remember(m); setMe(m); return; }
        catch (e) {
          // Offline or the server not answering: open with what this phone remembers, and keep checking (below).
          const saved = e instanceof ApiError && e.code === 'unauthorized' ? null : await remembered();
          if (saved) { setStale(true); setMe(saved); return; }
        }
      }
      if (await devSignIn()) { await refresh(); return; }
      setMe(null);
    })();
  }, [refresh]);
  // Opened offline: ask again every 15 s and whenever the app comes to the front, until the server answers. A refused
  // session then signs out; anything else (still offline) waits for the next try.
  useEffect(() => {
    if (!stale) return;
    let done = false;
    const check = () => { api<Me>('/me').then(m => { if (!done) { remember(m); setStale(false); setMe(m); } })
      .catch(e => { if (!done && e instanceof ApiError && e.code === 'unauthorized') { setStale(false); void signedOut(); } }); };
    const timer = setInterval(check, 15000);
    const sub = AppState.addEventListener('change', st => { if (st === 'active') check(); });
    return () => { done = true; clearInterval(timer); sub.remove(); };
  }, [stale, signedOut]);
  // Encryption runs for whoever is signed in (it does nothing when the server has it switched off).
  const userId = me?.id;
  // So are the outbox and its sender: a message written in one chat goes out even after moving to another screen.
  useEffect(() => { if (userId) { startE2ee(userId); startSending(userId); void refreshPush(); void resyncReminders(userId); } }, [userId]);
  // Voice calls: while signed in (and the app is in front) this phone listens, so it can be rung (TAM-08).
  useEffect(() => (userId ? startCallListener() : undefined), [userId]);
  // My time zone, so a time named in a chat ("tomorrow at 5") becomes a reminder at 5 where I am (TAM-03).
  useEffect(() => {
    if (!userId) return;
    let tz = '';
    try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone ?? ''; } catch { tz = ''; }
    if (tz) void api('/me/timezone', { body: { tz } }).catch(() => {});
  }, [userId]);
  // The number on the app icon follows the notifications while the app runs, and goes when the app is opened.
  useEffect(() => { if (!userId) { void setBadge(0); return; } return watchBadge(); }, [userId]);
  useEffect(() => { sweepViewOnce(); void playbackMode(); }, []);   // voice notes keep playing with the screen locked
  // A live location still running carries on when the app opens or comes back to the front (it never runs in the background).
  useEffect(() => {
    if (!userId) return;
    resumeShares();
    const sub = AppState.addEventListener('change', st => { if (st === 'active') resumeShares(); else stopWatching(); });
    return () => { sub.remove(); stopWatching(); };
  }, [userId]);
  // Contacts saved the local way are read in the country of the person's own number (see addressBook.ts).
  useEffect(() => { setOwnNumber(me?.phone); }, [me?.phone]);
  const value = useMemo(() => ({ me, refresh, signedOut, unread, setUnread }), [me, refresh, signedOut, unread]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession(): Session {
  const s = useContext(Ctx);
  if (!s) throw new Error('useSession outside SessionProvider');
  return s;
}

/** For screens that only render when signed in (the router guards them). */
export function useMe(): Me {
  const { me } = useSession();
  if (!me) throw new Error('signed-in screen rendered without a session');
  return me;
}
