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

/**
 * The newest unsent message of each of these chats; redrawn as the queues move. The queues are looked at outside React and
 * the list is told only when what it shows has changed: a tick held in its state redrew the whole chat list (behind an open
 * chat as well) every 3 seconds and at every upload event, up to 0.75 s on the Oppo each time.
 */
export function usePending(circles: number[]): Map<number, Pending> {
  const [map, setMap] = useState(new Map<number, Pending>());
  const key = circles.join();
  useEffect(() => {
    const ids = key ? key.split(',').map(Number) : [];
    const look = () => {
      const next = new Map<number, Pending>();
      for (const c of ids) { const p = newestIn(c); if (p) next.set(c, p); }
      setMap(cur => {
        const same = next.size === cur.size && [...next].every(([c, p]) => { const o = cur.get(c); return o && o.at === p.at && o.failed === p.failed && o.text === p.text && o.kind === p.kind; });
        return same ? cur : next;
      });
    };
    look();
    const offs = [onUploadsChange(look), getSending()?.sender.subscribe(look)];
    const timer = setInterval(look, 3000);   // the typed outbox also changes from the sender's own timer
    return () => { offs.forEach(o => o?.()); clearInterval(timer); };
  }, [key]);
  return map;
}
