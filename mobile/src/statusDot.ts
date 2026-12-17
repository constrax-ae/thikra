// Whether someone has a status I have not seen yet: the green dot on the Updates tab, as WhatsApp has it. Kept here,
// apart from the Updates screen, so the tab bar knows before that screen was ever opened.
import { useEffect, useSyncExternalStore } from 'react';
import { api } from './api';
import { live } from './live';

let fresh = false;
const subs = new Set<() => void>();
const tell = () => subs.forEach(f => f());

/** Set from a feed (the Updates screen calls this whenever it loads one). */
export function noteFeed(feed: { feed: Array<{ unseen: number }> } | null | undefined) {
  const next = !!feed?.feed.some(x => x.unseen > 0);
  if (next !== fresh) { fresh = next; tell(); }
}

async function check() {
  try { noteFeed(await api<{ feed: Array<{ unseen: number }> }>('/status')); } catch { /* the dot just stays as it was */ }
}

/** For the tab bar: true while there is something new; checks once when signed in and again whenever a status comes. */
export function useNewStatuses(signedIn: boolean): boolean {
  useEffect(() => {
    if (!signedIn) return;
    void check();
    return live.on(f => { const k = (f as { t?: string }).t; if (k === 'status' || k === 'status_view') void check(); });
  }, [signedIn]);
  return useSyncExternalStore(cb => { subs.add(cb); return () => { subs.delete(cb); }; }, () => fresh);
}
