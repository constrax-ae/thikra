// What waits to be sent in each chat (typed messages in the outbox, photos and files in the upload queue), for the chat list: the row shows the newest one with its clock, as WhatsApp does (QA #12).
import { useEffect, useState } from 'react';
import { getSending } from './sending';
import { onUploadsChange, uploadsIn } from './uploads';

export interface Pending { text: string; kind: 'text' | 'image' | 'video' | 'file'; at: number; failed: boolean }

function newestIn(circle: number): Pending | null {
  const all: Pending[] = [];
  for (const i of getSending()?.box.list(circle) ?? []) all.push({ text: i.body, kind: 'text', at: i.at, failed: !!i.failed });
  for (const j of uploadsIn(circle)) {
    const f = j.files[0];
    all.push({ text: j.caption, kind: f?.isFile ? 'file' : f?.isVideo ? 'video' : 'image', at: j.at, failed: !!j.failed });
  }
  return all.sort((a, b) => b.at - a.at)[0] ?? null;
}

/** The newest unsent message of each of these chats; redrawn as the queues move. */
export function usePending(circles: number[]): Map<number, Pending> {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const bump = () => setTick(n => n + 1);
    const offs = [onUploadsChange(bump), getSending()?.sender.subscribe(bump)];
    const timer = setInterval(bump, 3000);   // the typed outbox also changes from the sender's own timer
    return () => { offs.forEach(o => o?.()); clearInterval(timer); };
  }, []);
  const [map, setMap] = useState(new Map<number, Pending>());
  const key = circles.join();
  useEffect(() => {
    const next = new Map<number, Pending>();
    for (const c of circles) { const p = newestIn(c); if (p) next.set(c, p); }
    // Only a real change replaces the map, so the list's rows do not redraw every few seconds.
    const same = next.size === map.size && [...next].every(([c, p]) => { const o = map.get(c); return o && o.at === p.at && o.failed === p.failed && o.text === p.text; });
    if (!same) setMap(next);
  }, [tick, key]);   // eslint-disable-line react-hooks/exhaustive-deps
  return map;
}
