// The pieces WhatsApp Web builds every left pane from, taken from the chat list so Status, Calls and Reminders look
// exactly like Chats: a 60px header with a 22px title and 40px icon buttons, the round search box, the outlined
// filter chips, muted section titles, 72px rows with a 49px avatar and no lines between them, a hover ⌄ for the
// row's menu, and the quiet centred panel in the big pane.

import { useRef, type ReactNode } from 'react';
import { Icon, type IconName } from './icons';
import { useI18n, intlLocale } from './i18n';
import { toDate } from './api';

export function PaneHead({ title, onBack, children }: { title: string; onBack?: () => void; children?: ReactNode }) {
  const { t } = useI18n();
  return (
    <div className="flex items-center gap-1 px-4 h-[60px] shrink-0">
      {onBack && <HeadButton icon="arrow-start" label={t.back} onClick={onBack} />}
      <h1 className="flex-1 min-w-0 truncate text-panel font-semibold text-ink">{title}</h1>
      {children}
    </div>
  );
}

export function HeadButton({ icon, label, onClick, expanded, children }: { icon: IconName; label: string; onClick: (e: React.MouseEvent<HTMLButtonElement>) => void; expanded?: boolean; children?: ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick} aria-expanded={expanded}
      className="relative w-10 h-10 shrink-0 rounded-full text-ink hover:bg-[var(--color-selected)] flex items-center justify-center transition-colors duration-[var(--dur-instant)]">
      <Icon name={icon} className="w-6 h-6" />{children}
    </button>
  );
}

export function PaneSearch({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  const { t } = useI18n();
  const ref = useRef<HTMLInputElement>(null);
  return (
    <label className="group/search flex items-center gap-2.5 h-10 px-4 mx-4 shrink-0 rounded-full bg-[var(--color-input)] border border-transparent
      transition-[border-color,box-shadow] duration-[var(--dur-fast)] focus-within:border-green focus-within:shadow-[inset_0_0_0_1px_var(--color-green)]">
      <Icon name="search" className="w-5 h-5 text-muted shrink-0" />
      <input ref={ref} type="search" value={value} placeholder={placeholder} aria-label={placeholder}
        spellCheck={false} autoComplete="off" autoCorrect="off" autoCapitalize="off" onChange={e => onChange(e.target.value)}
        className="bare-input flex-1 min-w-0 bg-transparent text-body text-ink placeholder:text-muted" />
      {value ? (
        <button type="button" aria-label={t.clearSearch} title={t.clearSearch} onClick={() => { onChange(''); ref.current?.focus(); }}
          className="shrink-0 w-6 h-6 rounded-full text-muted hover:text-ink hover:bg-line flex items-center justify-center"><Icon name="x" className="w-3.5 h-3.5" /></button>
      ) : null}
    </label>
  );
}

export function Chips<K extends string>({ items, value, onChange }: { items: Array<[K, string, number?]>; value: K; onChange: (k: K) => void }) {
  return (
    <div className="flex gap-2 overflow-x-auto no-scrollbar px-4 py-2 shrink-0" role="group">
      {items.map(([k, label, n]) => {
        const on = value === k;
        return (
          <button key={k} type="button" onClick={() => onChange(k)} aria-pressed={on}
            className={`shrink-0 h-8 px-3 rounded-full text-[0.8333rem] inline-flex items-center gap-1.5 border border-line
              transition-[background-color,color,border-color] duration-[var(--dur-fast)] ease-[var(--ease-standard)]
              ${on ? 'bg-green-soft text-on-soft font-medium' : 'text-muted hover:text-ink hover:bg-[var(--color-selected)]/60'}`}>
            {label}{n ? <span className="tabular-nums">{n}</span> : null}
          </button>
        );
      })}
    </div>
  );
}

export function SectionTitle({ children, onClick, open }: { children: ReactNode; onClick?: () => void; open?: boolean }) {
  if (onClick) return (
    <button type="button" onClick={onClick} aria-expanded={open} className="w-full flex items-center justify-between px-4 pt-3 pb-1.5 text-preview font-medium text-muted">
      {children}<Icon name="down" className={`w-4 h-4 transition-transform ${open ? 'rotate-180' : ''}`} />
    </button>
  );
  return <h3 className="px-4 pt-3 pb-1.5 text-preview font-medium text-muted">{children}</h3>;
}

/** One row: avatar, a title with its time at the end, a second line, and whatever sits at the very end (a call button). */
export function WaRow({ avatar, title, meta, metaTone, sub, end, onClick, onMenu, menuLabel, selected }: {
  avatar: ReactNode; title: ReactNode; meta?: ReactNode; metaTone?: string; sub?: ReactNode; end?: ReactNode;
  onClick?: () => void; onMenu?: (at: { x: number; y: number }) => void; menuLabel?: string; selected?: boolean;
}) {
  return (
    <li className="group/row relative">
      <button type="button" data-selected={selected || undefined} onClick={onClick}
        onContextMenu={onMenu ? e => { e.preventDefault(); onMenu({ x: e.clientX, y: e.clientY }); } : undefined}
        className="row-interactive wa-row w-full min-w-0 text-start flex items-center">
        <span className="w-[49px] h-[49px] shrink-0 flex items-center justify-center">{avatar}</span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className="truncate flex-1 text-title text-ink">{title}</span>
            {meta != null && <span className={`text-meta shrink-0 tabular-nums ${metaTone ?? 'text-muted'}`}>{meta}</span>}
          </span>
          {sub != null && (
            <span className="flex items-center gap-2 mt-1">
              <span className="flex items-center gap-1 min-w-0 flex-1 text-preview text-muted">{sub}</span>
              {onMenu && <span aria-hidden className="hidden sm:block shrink-0 w-0 group-hover/row:w-6 transition-[width] duration-[var(--dur-fast)]" />}
            </span>
          )}
        </span>
        {end && <span className="shrink-0 w-10" aria-hidden />}
      </button>
      {end && <span className="absolute end-4 top-1/2 -translate-y-1/2">{end}</span>}
      {onMenu && (
        <button type="button" aria-label={menuLabel} aria-haspopup="menu"
          onClick={e => { const r = e.currentTarget.getBoundingClientRect(); onMenu({ x: r.left, y: r.bottom + 4 }); }}
          className={`hidden sm:flex absolute ${end ? 'end-[60px]' : 'end-[15px]'} bottom-3 w-6 h-6 items-center justify-center rounded-full text-muted hover:text-ink
            opacity-0 pointer-events-none group-hover/row:opacity-100 group-hover/row:pointer-events-auto focus-visible:opacity-100 focus-visible:pointer-events-auto transition-opacity duration-[var(--dur-fast)]`}>
          <Icon name="chevron" className="w-5 h-5 shrink-0" />
        </button>
      )}
    </li>
  );
}

/** A round 40px icon button for the end of a row (call back, done). */
export function RowAction({ icon, label, onClick, tone = 'text-muted hover:text-ink' }: { icon: IconName; label: string; onClick: () => void; tone?: string }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick}
      className={`w-10 h-10 rounded-full flex items-center justify-center hover:bg-[var(--color-selected)] transition-colors duration-[var(--dur-instant)] ${tone}`}>
      <Icon name={icon} className="w-[22px] h-[22px]" />
    </button>
  );
}

/** The big pane while nothing is open: a large quiet icon, a light title, a line of text, and a note at the foot. */
export function PaneWelcome({ icon, title, body, foot, footIcon = 'lock', children }: { icon: IconName; title: string; body: string; foot?: string; footIcon?: IconName; children?: ReactNode }) {
  return (
    <div className="h-full flex flex-col bg-paper animate-fade-in">
      <div className="flex-1 flex flex-col items-center justify-center text-center px-10 gap-4">
        <Icon name={icon} className="w-20 h-20 text-muted opacity-70" />
        <h2 className="text-[32px] leading-tight font-light text-ink">{title}</h2>
        <p className="max-w-[460px] text-body text-muted leading-relaxed">{body}</p>
        {children}
      </div>
      {foot && <p className="shrink-0 pb-8 flex items-center justify-center gap-1.5 text-caption text-muted"><Icon name={footIcon} className="w-3.5 h-3.5 shrink-0" />{foot}</p>}
    </div>
  );
}

/** An avatar-sized round icon, for rows that have no person (a reminder). */
export function IconAvatar({ icon, tone }: { icon: IconName; tone: string }) {
  return <span className={`w-[49px] h-[49px] rounded-full flex items-center justify-center ${tone}`}><Icon name={icon} className="w-6 h-6" /></span>;
}

/** A server time, with or without its zone marker (SQLite's UTC has none). */
export const serverDate = (s: string) => (/[zZ]$|[+-]\d\d:?\d\d$/.test(s) ? new Date(s) : toDate(s));

/** The chat list's time column: the time today, "Yesterday", the weekday this week, then the date. */
export function listTime(iso: string, lang: string, t: { yesterday: string }) {
  const d = serverDate(iso), now = new Date();
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(now) - day(d)) / 86_400_000);
  const loc = intlLocale(lang);
  if (diff <= 0) return d.toLocaleTimeString(loc, { hour: '2-digit', minute: '2-digit' });
  if (diff === 1) return t.yesterday;
  if (diff < 7) return d.toLocaleDateString(loc, { weekday: 'long' });
  return d.toLocaleDateString(loc, { day: '2-digit', month: '2-digit', year: 'numeric' });
}
