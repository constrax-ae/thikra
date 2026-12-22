// Who is online, and when the others were last seen: the web's presence (web/src/presence.ts) on the phone. Loaded from the
// server (which applies each person's "last seen" privacy and blocks), kept current by the live connection's presence
// frames, and re-checked every minute for changes nobody announces.
import { useEffect, useState } from 'react';
import { api } from './api';
import { live } from './live';

export interface Presence { online: boolean; lastSeen: string | null }

export function usePresence(ids: number[]): Map<number, Presence> {
  const key = [...new Set(ids)].sort((a, b) => a - b).join(',');
  const [map, setMap] = useState<Map<number, Presence>>(new Map());
  useEffect(() => {
    if (!key) { setMap(new Map()); return; }
    const all = key.split(',').map(Number);
    const wanted = new Set(all);
    let stop = false;
    const load = async () => {
      try {
        const rows: Array<{ id: number; online: boolean; lastSeen: string | null }> = [];
        for (let i = 0; i < all.length; i += 200) rows.push(...await api<typeof rows>(`/presence?ids=${all.slice(i, i + 200).join(',')}`));
        // The minute's check mostly finds nothing new: the same answer keeps the same map, so the open chat (and a photo
        // preview over it) is not redrawn for it (0.6 s on the Oppo, once a minute).
        if (!stop) setMap(prev => {
          const same = prev.size === rows.length && rows.every(r => { const o = prev.get(r.id); return o && o.online === r.online && o.lastSeen === r.lastSeen; });
          return same ? prev : new Map(rows.map(r => [r.id, { online: r.online, lastSeen: r.lastSeen }]));
        });
      } catch { /* offline: keep what we had */ }
    };
    void load();
    const off = live.on((f: any) => {
      if (f.t === 'open') { void load(); return; }
      if (f.t !== 'presence' || !wanted.has(f.user)) return;
      if (f.gone) setMap(prev => { const next = new Map(prev); next.delete(f.user); return next; });
      else setMap(prev => new Map(prev).set(f.user, { online: !!f.online, lastSeen: f.last_seen ?? null }));
    });
    const timer = setInterval(() => { void load(); }, 60_000);
    return () => { stop = true; off(); clearInterval(timer); };
  }, [key]);
  return map;
}
