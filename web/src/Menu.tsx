import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Icon, type IconName } from './icons';

/**
 * WhatsApp Web's drop-down menu, measured off the live page (14 Dec 2026):
 * a 16px-radius card with 4px padding, 36px rows with a 12px radius, an 18px icon 11px in,
 * 14px text, a 1px line with 8px side margins between groups. It opens AT what was clicked
 * (a button, or the mouse for a right-click), flips to stay on screen, and closes on Esc,
 * a click outside, a scroll or a resize. Arrow keys move, Enter picks, the inline-end arrow
 * opens a submenu. Rendered into <body> so a transformed parent cannot trap it.
 */
export type MenuItem =
  | { icon?: IconName; label: string; onSelect?: () => void; danger?: boolean; checked?: boolean; sub?: MenuItem[]; hint?: string;
      /** A colour for the icon alone (the attach menu gives every kind its own colour, as WhatsApp does). */ tone?: string }
  | 'sep';

export type Anchor = HTMLElement | { x: number; y: number };

/** Anything that floats at a button or at the mouse: placed, flipped to stay on screen, closed by Esc / outside / scroll. */
export function Popover({ at, onClose, children, align = 'end', place = 'below', gap = 4, className = '', side = false, lead = 0 }: {
  at: Anchor; onClose: () => void; children: ReactNode;
  /** WhatsApp's message menu: beside the anchor (outside it, on the side away from the edge it is aligned to), level with
      its top, so it never covers the message or the ones under it. Falls back to below / above when the side has no room. */
  side?: boolean;
  /** With `side`: how far above the anchor's top the box starts (the reaction pill sits above the menu's first item). */
  lead?: number;
  /** Which edge of the anchor it lines up with (logical: 'end' is the right edge in English). */
  align?: 'start' | 'end' | 'center';
  place?: 'below' | 'above';
  gap?: number; className?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; origin: string } | null>(null);
  const rtl = document.documentElement.dir === 'rtl';

  useLayoutEffect(() => {
    const el = box.current; if (!el) return;
    const place1 = () => {
      const w = el.offsetWidth, h = el.offsetHeight, vw = innerWidth, vh = innerHeight, m = 8;
      let left = 0, topY = 0, ox = 'left', oy: 'top' | 'bottom' = 'top';
      let sided = false;
      if (at instanceof HTMLElement && side && align !== 'center') {
        const r = at.getBoundingClientRect();
        const toRight = (align === 'start') !== rtl;   // a message on the left opens to its right, and the other way round
        const l = toRight ? r.right + 8 : r.left - w - 8;
        if (l >= m && l + w <= vw - m) {
          sided = true; left = l; ox = toRight ? 'left' : 'right';
          topY = r.top - lead; oy = 'top';
          if (topY + h > vh - m) { topY = vh - m - h; oy = 'bottom'; }   // near the bottom it slides up, still beside the message
        }
      }
      if (sided) { /* placed beside */ }
      else if (at instanceof HTMLElement) {
        const r = at.getBoundingClientRect();
        if (align === 'center') { left = r.left + r.width / 2 - w / 2; ox = 'center'; }
        else {
          const endEdge = (align === 'end') !== rtl;   // line up with the anchor's right edge
          left = endEdge ? r.right - w : r.left; ox = endEdge ? 'right' : 'left';
        }
        topY = place === 'above' ? r.top - h - gap : r.bottom + gap; oy = place === 'above' ? 'bottom' : 'top';
        if (place === 'below' && topY + h > vh - m) { topY = r.top - h - gap; oy = 'bottom'; }
        if (place === 'above' && topY < m) { topY = r.bottom + gap; oy = 'top'; }
      } else {
        left = rtl ? at.x - w : at.x; ox = rtl ? 'right' : 'left';
        topY = at.y; oy = 'top';
        if (left + w > vw - m) { left = at.x - w; ox = 'right'; }
        if (left < m) { left = at.x; ox = 'left'; }
        if (topY + h > vh - m) { topY = at.y - h; oy = 'bottom'; }
      }
      left = Math.max(m, Math.min(left, vw - w - m));
      topY = Math.max(m, Math.min(topY, vh - h - m));
      setPos({ left, top: topY, origin: `${oy} ${ox}` });
    };
    place1();
    // The content can grow after it opens (a "+" that shows every emoji): place it again when it does.
    const ro = new ResizeObserver(place1); ro.observe(el);
    return () => ro.disconnect();
  }, [at, align, place, rtl, gap, side, lead]);

  useEffect(() => {
    // A press on the button that opened it is left to that button, so a second click closes instead of reopening.
    const away = (e: Event) => { const n = e.target instanceof Node ? e.target : null; if (n && (box.current?.contains(n) || (at instanceof HTMLElement && at.contains(n)))) return; onClose(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    const scroll = (e: Event) => { if (!(e.target instanceof Node) || !box.current?.contains(e.target)) onClose(); };
    document.addEventListener('mousedown', away, true);
    document.addEventListener('contextmenu', away, true);
    document.addEventListener('keydown', key, true);
    document.addEventListener('scroll', scroll, true);
    window.addEventListener('resize', onClose);
    window.addEventListener('blur', onClose);
    return () => {
      document.removeEventListener('mousedown', away, true);
      document.removeEventListener('contextmenu', away, true);
      document.removeEventListener('keydown', key, true);
      document.removeEventListener('scroll', scroll, true);
      window.removeEventListener('resize', onClose);
      window.removeEventListener('blur', onClose);
    };
  }, [onClose, at]);

  return createPortal(
    <div ref={box} className={`fixed z-[60] ${className}`}
      style={{ left: pos?.left ?? -9999, top: pos?.top ?? -9999, transformOrigin: pos?.origin, visibility: pos ? 'visible' : 'hidden' }}
      onClick={e => e.stopPropagation()} onContextMenu={e => e.preventDefault()}>
      {children}
    </div>,
    document.body,
  );
}

export function Menu({ at, items, onClose, label, top, align = 'end', place = 'below', side = false }: {
  at: Anchor; items: MenuItem[]; onClose: () => void; label: string;
  /** Something above the card that belongs to it, e.g. the reaction pill over the message menu. */
  top?: ReactNode;
  align?: 'start' | 'end';
  place?: 'below' | 'above';
  /** Beside the anchor, as WhatsApp opens a message's menu (see Popover). */
  side?: boolean;
}) {
  const [sub, setSub] = useState<number | null>(null);
  const rtl = document.documentElement.dir === 'rtl';
  const wrap = useRef<HTMLDivElement>(null);
  // The first item takes focus, so the keyboard works at once; a mouse user never sees a ring (focus-visible).
  useEffect(() => { wrap.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus({ preventScroll: true }); }, []);
  return (
    <Popover at={at} onClose={onClose} align={align} place={place} side={side} lead={top ? 50 : 0}>
      <div ref={wrap} className={`flex flex-col gap-2 ${side && align === 'start' ? 'items-start' : 'items-end rtl:items-start'}`}>  {/* beside a message: pill and menu both line up on the message's side */}
        {top}
        <MenuList items={items} label={label} onClose={onClose} sub={sub} setSub={setSub} rtl={rtl} />
      </div>
    </Popover>
  );
}

function MenuList({ items, label, onClose, sub, setSub, rtl }: { items: MenuItem[]; label: string; onClose: () => void; sub: number | null; setSub: (i: number | null) => void; rtl: boolean }) {
  const list = useRef<HTMLDivElement>(null);
  const move = (e: React.KeyboardEvent) => {
    const all = [...(list.current?.querySelectorAll<HTMLElement>(':scope > [role="menuitem"]') ?? [])];
    const i = all.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const n = all.length; if (!n) return;
      all[(i + (e.key === 'ArrowDown' ? 1 : -1) + n) % n]?.focus();
    } else if (e.key === 'Home') { e.preventDefault(); all[0]?.focus(); }
    else if (e.key === 'End') { e.preventDefault(); all[all.length - 1]?.focus(); }
  };
  return (
    <div ref={list} role="menu" aria-label={label} className="wa-menu animate-menu-in" onKeyDown={move}>
      {items.map((it, i) => {
        if (it === 'sep') return <div key={`s${i}`} role="separator" className="wa-menu-sep" />;
        const open = sub === i;
        const enterSub = rtl ? 'ArrowLeft' : 'ArrowRight';
        return (
          <div key={it.label} role="menuitem" tabIndex={-1} aria-haspopup={it.sub ? 'menu' : undefined} aria-expanded={it.sub ? open : undefined}
            aria-checked={it.checked} className={`wa-menu-item relative ${it.danger ? 'text-danger' : ''}`}
            onMouseEnter={() => setSub(it.sub ? i : null)}
            onClick={() => { if (it.sub) { setSub(i); return; } onClose(); it.onSelect?.(); }}
            onKeyDown={e => {
              if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); }
              else if (it.sub && e.key === enterSub) { e.preventDefault(); setSub(i); requestAnimationFrame(() => (e.currentTarget.querySelector('[role="menu"] [role="menuitem"]') as HTMLElement | null)?.focus()); }
            }}>
            {it.icon && <span className="contents" style={it.tone ? { color: it.tone } : undefined}><Icon name={it.icon} className="wa-menu-icon" /></span>}
            <span className="flex-1 min-w-0 truncate">{it.label}</span>
            {it.hint && <span className="text-meta text-muted ms-3 shrink-0">{it.hint}</span>}
            {it.checked && <Icon name="check" className="w-4 h-4 ms-3 shrink-0 text-green" />}
            {it.sub && <Icon name="chevron" className="w-4 h-4 ms-3 shrink-0 -rotate-90 rtl:rotate-90 opacity-70" />}
            {it.sub && open && (
              <div className="absolute top-[-4px] start-full ps-1" onKeyDown={e => {
                if (e.key === (rtl ? 'ArrowRight' : 'ArrowLeft') || e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setSub(null); (e.currentTarget.parentElement as HTMLElement).focus(); }
              }}>
                <SubList items={it.sub} label={it.label} onClose={onClose} rtl={rtl} />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function SubList({ items, label, onClose, rtl }: { items: MenuItem[]; label: string; onClose: () => void; rtl: boolean }) {
  const [sub, setSub] = useState<number | null>(null);
  return <div onClick={e => e.stopPropagation()}><MenuList items={items} label={label} onClose={onClose} sub={sub} setSub={setSub} rtl={rtl} /></div>;
}

/** Open a menu from a button or a right-click: keeps the anchor, and gives a toggle that a second click on the same button closes. */
export function useMenu() {
  const [at, setAt] = useState<Anchor | null>(null);
  return {
    at,
    open: (a: Anchor) => setAt(a),
    fromEvent: (e: React.MouseEvent) => { e.preventDefault(); e.stopPropagation(); setAt({ x: e.clientX, y: e.clientY }); },
    toggle: (e: React.MouseEvent<HTMLElement>) => { e.stopPropagation(); const el = e.currentTarget; setAt(a => (a === el ? null : el)); },
    close: () => setAt(null),
  };
}

/**
 * WhatsApp's reaction pill: six quick emojis and a "+" that opens every emoji under it.
 * The one I already used is marked; picking it again takes it back (the caller decides that).
 */
export function ReactBar({ quick, all, mine, onPick, label, more }: { quick: readonly string[]; all: readonly string[]; mine?: string | null; onPick: (e: string) => void; label: string; more: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-col items-end rtl:items-start gap-2 animate-menu-in">
      <div role="group" aria-label={label} className="wa-react">
        {quick.map(e => <button key={e} type="button" aria-label={e} aria-pressed={mine === e} onClick={() => onPick(e)}>{e}</button>)}
        <button type="button" className="wa-react-more" aria-label={more} title={more} aria-expanded={open} onClick={() => setOpen(v => !v)}>
          <Icon name="plus" className="w-5 h-5" />
        </button>
      </div>
      {open && (
        <div role="group" aria-label={more} className="wa-menu !max-w-none w-[19.5rem] !p-2 grid grid-cols-8 gap-0.5 max-h-64 overflow-y-auto animate-menu-in">
          {all.map((e, i) => (
            <button key={`${e}-${i}`} type="button" aria-label={e} onClick={() => onPick(e)}
              style={{ fontSize: 24 }} className="leading-none w-9 h-9 rounded-lg flex items-center justify-center hover:bg-[rgb(194_189_184/0.2)]">{e}</button>
          ))}
        </div>
      )}
    </div>
  );
}
