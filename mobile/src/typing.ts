// "Sara is typing…" on the phone: the shared store (core/typing.ts) fed by the live connection, as on the web.
import { useEffect, useState } from 'react';
import { createTyping, TYPING_MS, type Typer } from '../../core/typing';
import { live } from './live';

export { typingLabel, type Typer } from '../../core/typing';

const store = createTyping();
type Frame = Parameters<typeof store.note>[0];

/** Who is typing in a chat, kept fresh while the screen is mounted. `meId` is never shown to oneself. */
export function useTyping(meId: number): (circle: number) => Typer[] {
  const [, redraw] = useState(0);
  useEffect(() => {
    // A redraw just after a notice runs out, and only then: a timer every second re-rendered the whole open chat (every
    // bubble) once a second for as long as it was open, which kept the phone busy and made long presses miss.
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const off = live.on(f => {
      if (f.t === 'typing') {
        store.note(f as unknown as Frame); redraw(n => n + 1);
        const id = setTimeout(() => { timers.delete(id); redraw(n => n + 1); }, TYPING_MS + 100);
        timers.add(id);
      }
      else if (f.t === 'msg' && f.m?.userId) { store.clear(f.circle, f.m.userId); redraw(n => n + 1); }   // their message arrived
    });
    return () => { off(); timers.forEach(clearTimeout); };
  }, []);
  return circle => store.in(circle).filter(x => x.user !== meId);
}
