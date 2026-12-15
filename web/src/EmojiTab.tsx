import { useEffect, useRef, useState } from 'react';
import { EMOJI_GROUPS, TONES, addRecent, applyTone, readTone, withTone, type EmojiItem } from '../../core/emoji';
import { EMOJI_NAMES } from '../../core/emoji-names';
import type { FullEmojiGroup } from '../../core/emoji-full';
import { Icon } from './icons';
import { useI18n } from './i18n';

// The emoji tab of the panel. A short tap puts the emoji in the message box as it is (with your saved skin tone, if it has tones).
// A long press (about half a second) on an emoji that has tones opens a row above it: the plain one and five tones. Slide to one and
// let go to pick it; the tone is remembered on this device. Pointer events, so a finger and a mouse behave the same; scrolling the grid
// with a finger still works (the row only takes over once it is open).

const TONE_KEY = 'tamtim-skin-tone', RECENT_KEY = 'tamtim_recent_emoji', HOLD_MS = 480, MOVE_PX = 10;
const store = {
  get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* not remembered */ } },
};
const readRecent = (): string[] => { try { const v = JSON.parse(store.get(RECENT_KEY) ?? '[]'); return Array.isArray(v) ? v.filter((x: unknown) => typeof x === 'string') : []; } catch { return []; } };

interface Open { item: EmojiItem; left: number; top: number }

// The full set (1,870 emoji, about 80 KB) comes in its own file the first time a panel opens, so a chat that never opens the
// panel never loads it. Until it arrives (a moment, once) the small built-in set is shown.
type Group = { id: string; icon: string; items: Array<EmojiItem & { n?: string }> };
let full: FullEmojiGroup[] | null = null;
const loadFull = () => import('../../core/emoji-full').then(m => (full = m.EMOJI_ALL));

export function EmojiTab({ onPick }: { onPick: (emoji: string) => void }) {
  const { t } = useI18n();
  const [groups, setGroups] = useState<Group[]>(() => full ?? EMOJI_GROUPS);
  useEffect(() => { if (!full) loadFull().then(setGroups).catch(() => { /* the small set stays */ }); }, []);
  const [group, setGroup] = useState(EMOJI_GROUPS[0]!.id);
  const [tone, setTone] = useState(() => readTone(store.get(TONE_KEY)));
  const [recent, setRecent] = useState<string[]>(readRecent);
  const [open, setOpen] = useState<Open | null>(null);
  const [hot, setHot] = useState(-1);
  const [q, setQ] = useState('');
  const root = useRef<HTMLDivElement>(null);
  const openRef = useRef<Open | null>(null);
  openRef.current = open;

  const send = (e: string) => { const r = addRecent(recent, e); setRecent(r); store.set(RECENT_KEY, JSON.stringify(r)); onPick(e); };
  const choose = (item: EmojiItem, k: number) => { setTone(k); store.set(TONE_KEY, String(k)); setOpen(null); setHot(-1); send(withTone(item.e, k)); };

  const opener = useRef<HTMLElement | null>(null);       // the emoji the row belongs to (focus goes back to it)
  const focusRow = useRef(false);                          // the row was opened from the keyboard: move focus into it
  const clickOff = useRef(false);                          // a long press just ended: the click that may follow it is not a tap
  const cleanup = useRef<(() => void) | null>(null);       // ends a press in progress (also on unmount)

  function openRow(el: HTMLElement, item: EmojiItem) {
    const rootEl = root.current; if (!rootEl) return;
    opener.current = el;
    const box = rootEl.getBoundingClientRect(), r = el.getBoundingClientRect();
    const half = 118;   // half the width of the row (six 36px buttons and a divider)
    const left = Math.min(Math.max(r.left + r.width / 2 - box.left, half + 4), box.width - half - 4);
    const above = r.top - box.top - 52;
    setOpen({ item, left, top: above >= 0 ? above : r.bottom - box.top + 4 });
  }
  const closeRow = (back?: boolean) => { setOpen(null); setHot(-1); if (back) opener.current?.focus(); };

  /* Pointer down only starts the hold. A tap is sent from the click (so a touch that merely stops a scrolling grid sends nothing). */
  function down(e: React.PointerEvent, item: EmojiItem) {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    cleanup.current?.();
    clickOff.current = false;
    const el = e.currentTarget as HTMLElement, id = e.pointerId, x0 = e.clientX, y0 = e.clientY;
    let held = false, timer: ReturnType<typeof setTimeout> | undefined, done = false;
    const tonePick = (cx: number, cy: number) => { const b = document.elementFromPoint(cx, cy)?.closest('[data-tone]') as HTMLElement | null; return b ? Number(b.dataset.tone) : -1; };
    const stop = () => { done = true; clearTimeout(timer); cleanup.current = null; window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', cancel); window.removeEventListener('touchmove', block); };
    const block = (ev: TouchEvent) => { if (held && ev.cancelable) ev.preventDefault(); };   // once the row is open, sliding must not scroll the grid
    const move = (ev: PointerEvent) => {
      if (done || ev.pointerId !== id) return;
      if (!held) { if (Math.hypot(ev.clientX - x0, ev.clientY - y0) > MOVE_PX) stop(); return; }   // moved before the hold: it is a scroll, not a press
      setHot(tonePick(ev.clientX, ev.clientY));
    };
    const up = (ev: PointerEvent) => {
      if (done || ev.pointerId !== id) return; stop();
      if (!held) return;                                                         // a short tap: the click sends it
      clickOff.current = true;
      const k = tonePick(ev.clientX, ev.clientY);
      if (k >= 0) choose(item, k);                                               // let go over a tone: that one
      /* let go anywhere else: the row stays open, tap a tone to pick */
    };
    const cancel = (ev: PointerEvent) => { if (ev.pointerId !== id) return; stop(); if (held) closeRow(); };
    cleanup.current = stop;
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', cancel);
    window.addEventListener('touchmove', block, { passive: false });
    if (item.tone) timer = setTimeout(() => { if (done) return; held = true; openRow(el, item); }, HOLD_MS);
  }
  useEffect(() => () => cleanup.current?.(), []);

  useEffect(() => {
    if (!open) return;
    if (focusRow.current) { focusRow.current = false; (document.querySelector(`[data-tonerow] [data-tone="${tone}"]`) as HTMLElement | null)?.focus(); }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); closeRow(true); } };
    const away = (e: PointerEvent) => { if (!(e.target as HTMLElement).closest?.('[data-tonerow]')) setOpen(null); };
    document.addEventListener('keydown', esc, true); document.addEventListener('pointerdown', away);
    return () => { document.removeEventListener('keydown', esc, true); document.removeEventListener('pointerdown', away); };
  }, [open]);   // eslint-disable-line react-hooks/exhaustive-deps

  const g = groups.find(x => x.id === group) ?? groups[0]!;
  const cell = (item: EmojiItem, shown: string, key: string) => (
    <li key={key} className="flex justify-center">
      <button type="button" data-emoji={item.e} aria-label={shown} onPointerDown={e => down(e, item)}
        onClick={() => { if (clickOff.current) { clickOff.current = false; return; } send(applyTone(item, tone)); }}   /* a tap, a click or the keyboard; not the click that follows a long press */
        onKeyDown={e => { if (item.tone && (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10') || e.key === 'ArrowUp')) { e.preventDefault(); focusRow.current = true; openRow(e.currentTarget, item); } }}
        onContextMenu={e => e.preventDefault()} style={{ fontSize: 28 }}
        className="w-10 h-10 leading-none rounded-lg flex items-center justify-center select-none [-webkit-touch-callout:none] [touch-action:pan-y] hover:bg-[rgb(194_189_184/0.2)] active:scale-95 transition-[background-color,transform] duration-[var(--dur-fast)]">{shown}</button>
    </li>
  );
  const recentItems = recent.slice(0, 22);
  // WhatsApp's search: by the emoji's name (Unicode's English names) or its category, across every group.
  const needle = q.trim().toLowerCase();
  const found = needle ? groups.flatMap(x => x.items.filter(i => (i.n ?? EMOJI_NAMES[i.e] ?? '').includes(needle) || (t.emojiCats[x.id] ?? x.id).toLowerCase().includes(needle))).slice(0, 240) : [];
  const head = (label: string) => <h3 className="sticky top-0 z-10 bg-[var(--color-menu,#fff)] px-1.5 pt-3 pb-2 text-body text-muted">{label}</h3>;
  const gridCls = 'grid grid-cols-[repeat(auto-fill,minmax(2.5rem,1fr))] gap-y-1';
  return (
    <div ref={root} className="relative flex flex-col h-full min-h-0">
      {/* As in WhatsApp Web: the categories across the top, the search under them, then the grid. */}
      <div role="tablist" aria-label={t.emojiTab} className="flex px-2">
        {groups.map(x => (
          <button key={x.id} type="button" role="tab" aria-selected={!needle && x.id === g.id} aria-label={t.emojiCats[x.id] ?? x.id} title={t.emojiCats[x.id] ?? x.id}
            onClick={() => { setQ(''); setGroup(x.id); }}
            style={{ fontSize: 19 }} className={`flex-1 h-11 border-b-[3px] transition-[border-color,opacity] duration-[var(--dur-instant)] ${!needle && x.id === g.id ? 'border-green' : 'border-transparent opacity-50 grayscale hover:opacity-90 hover:grayscale-0'}`}>{x.icon}</button>
        ))}
      </div>
      <label className="mx-3 mt-2.5 mb-1 flex items-center gap-2 h-9 px-3 rounded-full bg-[rgb(194_189_184/0.15)] border border-transparent focus-within:border-green focus-within:bg-transparent">
        <Icon name="search" className="w-4 h-4 text-muted shrink-0" />
        <input className="bare-input flex-1 min-w-0 bg-transparent text-body" value={q} placeholder={t.searchEmoji} aria-label={t.searchEmoji} onChange={e => setQ(e.target.value)} />
      </label>
      <div className="flex-1 min-h-0 overflow-y-auto px-2 pb-2">
        {needle ? (
          found.length ? <ul className={`${gridCls} pt-2`}>{found.map(i => cell(i, applyTone(i, tone), `f-${i.e}`))}</ul>
            : <p className="text-body text-muted text-center py-8">{t.noResults}</p>
        ) : <>
          {recentItems.length > 0 && <>{head(t.recentlyUsed)}<ul className={gridCls}>{recentItems.map(e => cell({ e }, e, `r-${e}`))}</ul></>}
          {head(t.emojiCats[g.id] ?? g.id)}
          <ul className={gridCls}>{g.items.map(i => cell(i, applyTone(i, tone), i.e))}</ul>
        </>}
      </div>
      {open && (
        <div data-tonerow role="group" aria-label={t.skinTone}
          onKeyDown={e => {
            if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
            const bs = [...e.currentTarget.querySelectorAll<HTMLElement>('[data-tone]')], i = bs.indexOf(document.activeElement as HTMLElement);
            const rtl = getComputedStyle(e.currentTarget).direction === 'rtl', step = (e.key === 'ArrowRight') !== rtl ? 1 : -1;
            e.preventDefault(); bs[(i + step + bs.length) % bs.length]?.focus();
          }} style={{ left: open.left, top: open.top }}
          className="absolute z-20 -translate-x-1/2 flex items-center gap-0.5 p-1 rounded-2xl bg-card border border-line elevated-3 animate-scale-in">
          {TONES.map((_, k) => (
            <span key={k} className="flex items-center">
              {k === 1 && <span aria-hidden className="w-px h-6 bg-line mx-0.5" />}
              <button type="button" data-tone={k} aria-label={k === 0 ? open.item.e : withTone(open.item.e, k)} onClick={() => { const it = open.item; choose(it, k); opener.current?.focus(); }}
                className={`w-9 h-9 text-[1.45rem] leading-none rounded-xl flex items-center justify-center ${hot === k || (hot < 0 && k === tone) ? 'bg-green-soft' : ''}`}>{withTone(open.item.e, k)}</button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
