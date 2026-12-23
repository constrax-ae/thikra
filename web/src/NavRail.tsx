import type { ReactNode } from 'react';
import { useReminderBadge } from './reminderSync';
import { Icon, type IconName } from './icons';
import { PersonAvatar } from './Groups';
import { useI18n } from './i18n';

/**
 * The narrow rail down the start edge of the desktop layout, the way every desktop messenger now does it:
 * the places you can be, as icons, with the account at the far end. It replaces the Memory button that used to
 * sit in the list's header and the profile row that used to sit under the list, so the list pane holds nothing
 * but the list.
 *
 * Only Tamtim's own places are in it. An icon here is a place this app really has.
 */
export interface RailProps {
  /** Which place is open now. */
  at: 'chats' | 'updates' | 'calls' | 'reminders' | 'memory' | 'you' | 'admin';
  go: (hash: string) => void;
  /** The three lists that are not routes of their own: they open over the chat list. */
  onArchived?: () => void;
  onStarred?: () => void;
  onBroadcast?: () => void;
  me: { id: number; name: string; avatar_at?: string | null };
  isAdmin?: boolean;
  onAdmin?: () => void;
}

export function NavRail({ at, go, onArchived, onStarred, onBroadcast, me, isAdmin, onAdmin }: RailProps) {
  const { t } = useI18n();
  /** One rail button: the icon alone, its name on hover and to a screen reader. */
  const remindersDue = useReminderBadge();
  const item = (key: string, icon: IconName, label: string, onClick: () => void, on = false, badge = 0) => (
    <li key={key}>
      <Tip label={label}>
        <button
          onClick={onClick} aria-label={label} aria-current={on ? 'page' : undefined}
          className={`relative w-10 h-10 rounded-full flex items-center justify-center transition-colors duration-[var(--dur-instant)]
            focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-focus)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--color-rail)]
            ${on ? 'bg-[var(--color-selected)] text-ink' : 'text-muted hover:bg-[var(--color-selected)] hover:text-ink'}`}>
          <Icon name={icon} className="w-[22px] h-[22px]" />
          {badge > 0 && <span className="absolute -top-0.5 -end-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-green text-white text-[11px] font-bold leading-[18px] text-center tabular-nums">{badge > 99 ? '99+' : badge}</span>}
        </button>
      </Tip>
    </li>
  );
  return (
    <nav aria-label={t.appName} className="w-16 shrink-0 flex flex-col items-center gap-1 py-3 border-e border-line bg-[var(--color-rail)]">
      <ul className="flex flex-col items-center gap-1">
        {item('chats', 'chats', t.tabChats, () => { go('/'); window.dispatchEvent(new CustomEvent('thikra:filter', { detail: 'all' })); }, at === 'chats')}
        {item('updates', 'status', t.st.tab, () => go('/updates'), at === 'updates')}
        {item('calls', 'call', t.cl.title, () => go('/calls'), at === 'calls')}
        {item('memory', 'memory', t.tabMemory, () => go('/memory'), at === 'memory')}
      </ul>
      {/* The lists people open often, a line below the places (owner, 14 Dec: keep them in the rail as well as the menus). */}
      <span aria-hidden className="my-1.5 w-8 h-px bg-line" />
      <ul className="flex flex-col items-center gap-1">
        {item('reminders', 'bell', t.rm.title, () => go('/reminders'), at === 'reminders', remindersDue)}
        {onArchived && item('archived', 'archive', t.archivedChats, onArchived)}
        {onStarred && item('starred', 'star', t.rowStarred, onStarred)}
        {onBroadcast && item('broadcast', 'megaphone', t.priv.broadcast, onBroadcast)}
      </ul>
      <span className="flex-1" />
      <ul className="flex flex-col items-center gap-1">
        {isAdmin && onAdmin ? item('admin', 'tools', t.rowAdmin, onAdmin, at === 'admin') : null}
      </ul>
      <span aria-hidden className="my-1.5 w-8 h-px bg-line" />
      {/* The account itself, at the far end, where a desktop app keeps it. */}
      <Tip label={t.tabYou}>
        <button onClick={() => go('/you')} aria-label={t.tabYou} aria-current={at === 'you' ? 'page' : undefined}
          className={`mt-1 w-12 h-12 rounded-full flex items-center justify-center transition-colors duration-[var(--dur-instant)]
            hover:bg-[var(--color-selected)] ${at === 'you' ? 'ring-2 ring-green ring-offset-2 ring-offset-[var(--color-rail)]' : ''}
            focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-focus)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--color-rail)]`}>
          <PersonAvatar id={me.id} name={me.name || '?'} avatarAt={me.avatar_at} className="w-10 h-10 text-header" />
        </button>
      </Tip>
    </nav>
  );
}

/**
 * The rail's labels. `title` leaves it to the browser: a half-second wait, the OS's own styling,
 * and nothing we can place. This appears at once, beside the icon, on the side the script runs
 * towards. Light in both themes, which is what it is being matched to.
 */
function Tip({ label, children }: { label: string; children: ReactNode }) {
  return (
    // A click hides the name until the pointer leaves: it has done its job, and it otherwise sat over the pane that just opened.
    <span className="relative group/tip flex items-center justify-center"
      onPointerDown={e => { e.currentTarget.dataset.done = ''; }} onPointerLeave={e => { delete e.currentTarget.dataset.done; }}>
      {children}
      <span role="tooltip" aria-hidden
        className="pointer-events-none absolute start-full ms-2 z-30 whitespace-nowrap rounded-md
          bg-[#ffffff] px-2.5 py-1.5 text-preview font-medium text-[#111b21] shadow-[0_2px_8px_rgb(0_0_0/0.3)]
          opacity-0 scale-95 origin-[left_center] rtl:origin-[right_center]
          transition-[opacity,transform] duration-[var(--dur-fast)] ease-[var(--ease-standard)]
          group-hover/tip:opacity-100 group-hover/tip:scale-100
          group-has-[:focus-visible]/tip:opacity-100 group-has-[:focus-visible]/tip:scale-100
          group-data-[done]/tip:!opacity-0">
        {label}
      </span>
    </span>
  );
}
