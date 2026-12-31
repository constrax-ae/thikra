import { StrictMode, Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { ConfirmHost, askConfirm, tellUser } from './confirm';
import { createRoot } from 'react-dom/client';
import './styles.css';
import './theme';
import { api, type Me } from './api';
import { I18nProvider, useI18n } from './i18n';
import { EmptyState, Spinner } from './States';
import { ChatList, ChatWelcome, forgetSavedList } from './ChatList';
import { clearChatCache } from './chatCache';
import { NavRail } from './NavRail';
import { StarredPane } from './Starred';
import { BroadcastLists } from './Broadcast';
import { endSending, startSending } from './sending';
import { forgetDevice, startE2ee, stopE2ee } from './e2ee';
import { deviceLock } from './lock';
import { dropPush, hashFromPath, rebindPush } from './push';

import { CircleView } from './CircleView';
import { ScreenGuard } from './ScreenGuard';
import { Notices } from './Notices';
import { CallProvider } from './CallUi';
import { GroupCallProvider } from './GroupCall';
import { Icon, Wordmark, type IconName } from './icons';
import { ReminderAlarm } from './RemindersUi';
import { startReminders } from './reminderSync';
import { FindContacts } from './FindContacts';
import { Intro } from './Intro';
import { resumeShares, stopWatching } from './livelocation';
// After an update, a browser that still holds the OLD app asks for a screen file the server no longer has ("Failed to fetch dynamically
// imported module") and would show a blank page. Reload once to pick up the new app; the flag stops a loop if the file is really missing.
const staleChunk = (m: string) => /dynamically imported module|Importing a module script failed|error loading dynamically imported/i.test(m);
const reloadOnce = () => { try { if (sessionStorage.getItem('thikra_chunk_reload')) return; sessionStorage.setItem('thikra_chunk_reload', '1'); } catch { /* no storage: reload anyway once per page life */ } location.reload(); };
window.addEventListener('vite:preloadError', () => reloadOnce());
window.addEventListener('unhandledrejection', e => { if (staleChunk(String((e.reason as Error)?.message ?? e.reason))) reloadOnce(); });
setTimeout(() => { try { sessionStorage.removeItem('thikra_chunk_reload'); } catch { /* ok */ } }, 15_000);   // a healthy page forgets the flag; a missing file cannot loop forever

// Rarely used screens load on demand, so the first screen stays small and fast on a cheap phone.
// Split by WHO needs it. The sign-in screen is the only thing that reads the phone-number library (154 kB of country
// metadata), and a family already signed in never renders it, so that weight now belongs to the one visit that signs in
// rather than to every app open. Settings and the memory screen are a tap away, not on the first paint.
const Login = lazy(() => import('./Login').then(m => ({ default: m.Login })));
const You = lazy(() => import('./You').then(m => ({ default: m.You })));
const Memory = lazy(() => import('./Memory').then(m => ({ default: m.Memory })));
const Plans = lazy(() => import('./Plans').then(m => ({ default: m.Plans })));
const Admin = lazy(() => import('./Admin').then(m => ({ default: m.Admin })));
const AdminSignIn = lazy(() => import('./AdminSignIn').then(m => ({ default: m.AdminSignIn })));
const SealedPage = lazy(() => import('./Sealed').then(m => ({ default: m.SealedPage })));
const Updates = lazy(() => import('./Status').then(m => ({ default: m.Updates })));
const StatusWelcome = lazy(() => import('./Status').then(m => ({ default: m.StatusWelcome })));
const CallsPane = lazy(() => import('./CallsPage').then(m => ({ default: m.CallsPane })));
const CallsWelcome = lazy(() => import('./CallsPage').then(m => ({ default: m.CallsWelcome })));
const RemindersPane = lazy(() => import('./RemindersPage').then(m => ({ default: m.RemindersPane })));
const RemindersWelcome = lazy(() => import('./RemindersPage').then(m => ({ default: m.RemindersWelcome })));

type Route = { name: 'circles' } | { name: 'sealed' } | { name: 'memory' } | { name: 'updates' } | { name: 'reminders' } | { name: 'calls' } | { name: 'you'; page?: 'account' } | { name: 'circle'; id: number; tab?: 'archive' | 'settings' } | { name: 'admin' } | { name: 'plans'; id: number } | { name: 'join'; code: string };

function parseHash(): Route {
  const h = location.hash.replace(/^#\/?/, '');
  // Staff go to tamtim.com/admin (or #/admin) to sign in with email: the public sign-in page shows no link to it.
  if (h === 'admin' || (!location.hash && location.pathname.replace(/\/+$/, '') === '/admin')) return { name: 'admin' };
  if (h === 'memory') return { name: 'memory' };
  if (h === 'updates') return { name: 'updates' };
  if (h === 'reminders') return { name: 'reminders' };
  if (h === 'calls') return { name: 'calls' };
  if (h === 'sealed') return { name: 'sealed' };
  if (h === 'you') return { name: 'you' };
  if (h === 'you/account') return { name: 'you', page: 'account' };   // the admin's "turn on your PIN" opens Account straight away
  const j = h.match(/^join\/([A-Za-z0-9]{4,32})$/);
  if (j) return { name: 'join', code: j[1] };
  const pl = h.match(/^plans\/(\d+)$/);
  if (pl) return { name: 'plans', id: Number(pl[1]) };
  const m = h.match(/^circle\/(\d+)(?:\/(archive|settings))?$/);
  return m ? { name: 'circle', id: Number(m[1]), tab: (m[2] as 'archive' | 'settings' | undefined) } : { name: 'circles' };
}

/** An invite link (/#/join/CODE): once signed in, the person joins that circle and lands in it. */
function JoinByLink({ code, onDone }: { code: string; onDone: (id: number | null) => void }) {
  const { t } = useI18n();
  const [failed, setFailed] = useState(false);
  const [waiting, setWaiting] = useState(false);   // the group approves newcomers: the request was sent, nothing more is shown until an admin decides
  useEffect(() => { api<{ id?: number; pending?: boolean }>('/circles/join', { body: { code } }).then(r => (r.pending || !r.id ? setWaiting(true) : onDone(r.id))).catch(() => setFailed(true)); }, [code]);   // eslint-disable-line react-hooks/exhaustive-deps
  // WhatsApp's invite screen: one centred card with a round icon, a title, a line under it and one button.
  const card = (icon: IconName, tone: string, title: string, note: string | null, button: React.ReactNode, role?: 'status' | 'alert') => (
    <div className="min-h-[100dvh] flex items-center justify-center p-6 bg-[var(--color-paper)]">
      <div role={role} className="w-full max-w-sm rounded-3xl bg-card border border-line elevated-2 px-6 py-8 text-center animate-scale-in">
        <span className={`mx-auto w-16 h-16 rounded-full flex items-center justify-center ${tone}`}><Icon name={icon} className="w-7 h-7" /></span>
        <h1 className="mt-4 text-title font-semibold text-ink">{title}</h1>
        {note && <p className="mt-2 text-body text-muted">{note}</p>}
        {button && <div className="mt-6">{button}</div>}
      </div>
    </div>
  );
  if (waiting) return card('clock', 'bg-green-soft text-green', t.requestSent, t.requestSentNote, <button className="btn w-full" onClick={() => onDone(null)}>{t.back}</button>, 'status');
  if (failed) return card('link', 'bg-danger-soft text-danger', t.errors.invalid_invite ?? t.errors.generic, null, <button className="btn w-full" onClick={() => onDone(null)}>{t.back}</button>, 'alert');
  return card('group', 'bg-green-soft text-green', t.loading, null, <Spinner />, 'status');
}

/** True while the window is at least `px` wide; follows resizes. */
function useWide(px = 1024) {
  const q = `(min-width: ${px}px)`;
  const [wide, setWide] = useState(() => typeof matchMedia !== 'undefined' && matchMedia(q).matches);
  useEffect(() => {
    const m = matchMedia(q);
    const on = () => setWide(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, [q]);
  return wide;
}

function App() {
  const { t } = useI18n();
  // How many chats the sidebar found, so the welcome pane can tell a first run from a
  // conversation simply not opened yet.
  const [chatCount, setChatCount] = useState<number | null>(null);
  // The two lists the rail opens that are not routes of their own: they come up over the layout.
  const [panel, setPanel] = useState<null | 'starred' | 'broadcast'>(null);
  const [adminSlot, setAdminSlot] = useState<HTMLDivElement | null>(null);   // the list pane the admin page lists its sections in
  useEffect(() => {
    const on = (e: Event) => setPanel((e as CustomEvent<'starred' | 'broadcast'>).detail);
    const out = () => logout();
    window.addEventListener('thikra:panel', on);
    window.addEventListener('thikra:logout', out);
    return () => { window.removeEventListener('thikra:panel', on); window.removeEventListener('thikra:logout', out); };
  }, []);
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [route, setRoute] = useState<Route>(parseHash);

  const loadMe = useCallback(() => api<Me>('/me').then(setMe).catch(() => setMe(null)), []);
  useEffect(() => { loadMe(); }, [loadMe]);
  // Reminders live on the server now (TAM-03..05): it needs this browser's time zone, and gets the reminders kept here until now.
  useEffect(() => { if (me?.id && !me.staff_only) void startReminders(me.id); }, [me?.id, me?.staff_only]);
  useEffect(() => {
    const on = () => setRoute(parseHash());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);

  const wide = useWide();
  const go = (hash: string) => { location.hash = hash; };
  // A tapped notification asks the open tab to show its chat (sw.js sends this).
  useEffect(() => {
    const sw = navigator.serviceWorker;
    if (!sw) return;
    const on = (e: MessageEvent) => { const h = e.data?.t === 'open' ? hashFromPath(e.data.path) : null; if (h) location.hash = h; };
    sw.addEventListener('message', on);
    return () => sw.removeEventListener('message', on);
  }, []);
  const toCircles = useCallback(() => go('/'), []);
  /** The address for a circle's tab: the chat tab is the bare circle, so the URL stays short. */
  const circleHash = (id: number, tab?: string) => `/circle/${id}${!tab || tab === 'chat' ? '' : `/${tab}`}`;

  // Messages written without a connection are sent from here, whatever screen is open, for as long as this person is signed in.
  const myId = me?.staff_only ? undefined : me?.id;   // an email-only admin has no chats: none of the chat engines start
  useEffect(() => { if (myId) startSending(myId); }, [myId]);
  // End-to-end encryption: starts only when the server has it on; the engine keeps this device's keys and reads encrypted chats.
  const showPreview = useCallback(() => me?.push_preview === 1, [me?.push_preview]);
  useEffect(() => { if (myId) startE2ee(myId, showPreview); }, [myId, showPreview]);
  // After signing in, tie this browser's existing notification subscription to the person now signed in (a shared device may hold the previous person's).
  useEffect(() => { if (myId) rebindPush(); }, [myId]);
  // A live location left running before the page was refreshed carries on (until its own end time) rather than silently freezing.
  useEffect(() => { if (myId) resumeShares(); }, [myId]);
  // A browser cannot read the address book, so it does not open "Find your family" by itself (WhatsApp Web asks nothing
  // either): on the web that sheet only offered an invite link, over every first visit. The phone app asks, where it can help.
  const [findOpen, setFindOpen] = useState(false);

  if (me === undefined) return null;
  // Signed out at #/admin: staff sign in with an email and a password there (no WhatsApp code). Everyone else gets the phone sign-in.
  if (me === null) return <Suspense fallback={null}>{route.name === 'admin' ? <AdminSignIn onDone={loadMe} /> : <Login onDone={loadMe} />}</Suspense>;
  if (route.name === 'join') return <JoinByLink code={route.code} onDone={id => go(id ? `/circle/${id}` : '/')} />;

  // An admin added by email has no chats: every address opens the admin screen.
  if (me.staff_only && route.name !== 'admin') { go('/admin'); return null; }

  async function logout() { forgetSavedList(); clearChatCache(); stopE2ee(); endSending(); stopWatching(); deviceLock.clear(); await dropPush(); await api('/auth/logout', { method: 'POST', body: {} }); setMe(null); go('/'); }
  async function deleteAccount() {
    if (!(await askConfirm(t.confirmDelete, { danger: true }))) return;
    try { await api('/me', { method: 'DELETE' }); await dropPush(); endSending(); stopE2ee(); await forgetDevice(me!.id).catch(() => {}); deviceLock.clear(); setMe(null); } catch (e: any) { tellUser(t.errors[e.code] ?? t.errors.generic); }
  }

  // The bottom tab bar is WhatsApp's: always there on the main screens, out of the way inside a chat.
  const tabs: Array<[Route['name'], string, IconName, string]> = [
    ['circles', t.tabChats, 'chats', '/'], ['updates', t.st.tab, 'status', '/updates'], ['calls', t.cl.title, 'call', '/calls'], ['memory', t.tabMemory, 'memory', '/memory'], ['you', t.tabYou, 'you', '/you'],
  ];
  // The bottom bar is the phone's way back to the chat list. A route that falls outside
  // the desktop shell (admin) used to render it on a 1680px screen, under a page with no
  // sidebar: two navigation patterns at once, neither belonging to that width.
  const showTabs = !wide && !me.staff_only && route.name !== 'circle' && route.name !== 'plans';

  // Wide screens get the messenger layout: the list stays in a sidebar and the open chat
  // (or a welcome) fills the rest, so opening a chat never throws the list away.
  // Memory, You and Sealed open in the same shell, in the right-hand pane, so moving between
  // them never drops you out of the desktop layout.
  if (wide && (['circles', 'circle', 'memory', 'updates', 'reminders', 'calls', 'you', 'sealed', 'plans'].includes(route.name) || (route.name === 'admin' && me.is_admin))) {
    const isAdminRoute = route.name === 'admin';
    const page = (node: React.ReactNode) => (
      <div key={route.name} className="h-full overflow-y-auto animate-fade-in bg-paper">
        <div className="w-full max-w-4xl px-7 py-6">{node}</div>
      </div>
    );
    const openId = route.name === 'circle' ? route.id : undefined;
    // Settings and the sealed archive belong in the list's pane, as WhatsApp puts them:
    // in the wide pane they were either a centred island or a strip of dead space.
    const inPane = route.name === 'you' || route.name === 'sealed';
    return (
      <div className="h-[100dvh] flex bg-paper overflow-clip">
        <ReminderAlarm meId={me.id} onOpen={id => go(`/circle/${id}`)} />
        {findOpen && route.name !== 'admin' && <FindContacts meId={me.id} onClose={() => setFindOpen(false)} />}
      <ConfirmHost />
        <ConfirmHost />
        {/* The sidebar comes first in the source, so without this a keyboard user tabs through
            every chat in the list before reaching the conversation they already opened.
            Centred rather than tucked into the corner: at the start edge it landed on top of
            the wordmark, which read as a rendering fault rather than as a control. */}
        <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:z-50 focus:top-4 focus:left-1/2 focus:-translate-x-1/2
            focus:px-5 focus:py-2.5 focus:rounded-full focus:bg-brand focus:text-white focus:font-bold focus:shadow-e3
            focus:ring-2 focus:ring-white/70 focus:whitespace-nowrap"
          onClick={e => { e.preventDefault(); document.getElementById('main')?.focus(); }}>{t.skipToMain}</a>
        {!me.staff_only && <NavRail at={route.name === 'memory' ? 'memory' : route.name === 'updates' ? 'updates' : route.name === 'reminders' ? 'reminders' : route.name === 'calls' ? 'calls' : route.name === 'admin' ? 'admin' : route.name === 'you' || route.name === 'sealed' ? 'you' : 'chats'}
          go={(to: Parameters<typeof go>[0]) => { setPanel(null); go(to); }} me={me} isAdmin={!!me.is_admin} onAdmin={() => go('/admin')}
          onArchived={() => { setPanel(null); toCircles(); sessionStorage.setItem('thikra:filter', 'archived'); window.dispatchEvent(new CustomEvent('thikra:filter', { detail: 'archived' })); }}
          onStarred={() => setPanel('starred')} onBroadcast={() => setPanel('broadcast')} />}
        <aside aria-label={isAdminRoute ? t.rowAdmin : inPane ? t.tabYou : t.tabChats} className="relative w-[400px] xl:w-[440px] shrink-0 flex flex-col min-h-0 border-e border-line">
          {isAdminRoute && !panel ? (
            // The admin sections are listed here, by the admin page itself (a portal), as Settings rows are.
            <div ref={setAdminSlot} className="flex-1 min-h-0 flex flex-col" />
          ) : panel === 'starred' ? (
            <StarredPane meId={me.id} onBack={() => setPanel(null)} />
          ) : panel === 'broadcast' ? (
            <BroadcastLists pane onClose={() => setPanel(null)} />
          ) : route.name === 'calls' ? (
            <Suspense fallback={null}><CallsPane /></Suspense>
          ) : route.name === 'reminders' ? (
            <Suspense fallback={null}><RemindersPane meId={me.id} /></Suspense>
          ) : route.name === 'updates' ? (
            <Suspense fallback={null}><Updates meId={me.id} meName={me.name} meAvatar={me.avatar_at} /></Suspense>
          ) : inPane ? (
            <div className="flex-1 min-h-0 overflow-y-auto px-4 py-4 animate-slide-in [--slide-from:-0.75rem]">
              <Suspense fallback={null}>
                {/* Sealed messages is a long form: it opens in the big pane, with the settings it came from left here. */}
                <You me={me} start={route.name === 'you' ? route.page : undefined} onLogout={logout} onDeleteAccount={deleteAccount} onAdmin={() => go('/admin')} onSealed={() => go('/sealed')} onChanged={loadMe} onBack={toCircles} />
              </Suspense>
            </div>
          ) : (
            <>
              <div className="px-4 pt-2"><Notices /></div>
              <div className="flex-1 min-h-0 flex flex-col">
                <ChatList onOpen={id => go(`/circle/${id}`)} activeId={openId} onCount={setChatCount} docked />
              </div>
            </>
          )}
        </aside>
        <main id="main" tabIndex={-1} aria-label={t.appName} className="flex-1 min-w-0 bg-[var(--color-wall)] outline-none">
          <Suspense fallback={null}>
            {isAdminRoute ? <div key="admin" className="h-full">{adminSlot ? <Admin navSlot={adminSlot} onBack={me.staff_only ? undefined : () => go('/you')} onHome={me.staff_only ? undefined : toCircles} onSignOut={me.staff_only ? logout : undefined} /> : null}</div>
              : route.name === 'circle' ? <div key={route.id} className="h-full animate-fade-in"><ScreenGuard resetKey={route.id} onBack={toCircles}><CircleView docked id={route.id} me={me} initialTab={route.tab} onBack={toCircles} onLeft={toCircles} onTab={t => go(circleHash((route as { id: number }).id, t))} /></ScreenGuard></div>
              : route.name === 'updates' ? <StatusWelcome />
              : route.name === 'reminders' ? <RemindersWelcome />
              : route.name === 'calls' ? <CallsWelcome />
              : route.name === 'memory' ? <div key="memory" className="h-full overflow-y-auto animate-fade-in bg-paper"><Memory docked onOpenArchive={id => go(`/circle/${id}/archive`)} /></div>
              : route.name === 'sealed' ? (
                <div key="sealed" className="h-full overflow-y-auto animate-fade-in bg-paper">
                  <div className="sticky top-0 z-10 h-[60px] px-4 flex items-center gap-5 bg-[var(--color-rail)] border-b border-line">
                    <button type="button" onClick={() => go('/you')} aria-label={t.back} title={t.back}
                      className="w-9 h-9 shrink-0 rounded-full text-ink hover:bg-[var(--color-selected)] flex items-center justify-center transition-colors duration-[var(--dur-instant)]">
                      <Icon name="arrow-start" className="w-5 h-5" />
                    </button>
                    <h1 className="min-w-0 flex-1 truncate text-title font-medium text-ink">{t.sealedTitle}</h1>
                  </div>
                  <div className="mx-auto w-full max-w-[760px] px-8 pt-6"><SealedPage docked meId={me.id} onBack={() => go('/you')} /></div>
                </div>
              )
              : inPane ? <ChatWelcome empty={chatCount === 0} />
              : route.name === 'plans' ? <div key="plans" className="h-full overflow-y-auto animate-fade-in bg-paper"><Plans docked circleId={route.id} onBack={() => go(circleHash((route as { id: number }).id, 'settings'))} /></div>
              : <ChatWelcome empty={chatCount === 0} />}
          </Suspense>
        </main>
      </div>
    );
  }

  return (
    // The admin area is tables and dense lists: a 5xl column left most of a desktop screen
    // empty while its own rows were cramped.
    <div className={route.name === 'admin' ? 'w-full px-5 xl:px-7' : route.name === 'circle' ? 'w-full px-4' /* a chat fills the screen, its wall edge to edge */ : `${route.name === 'plans' ? 'max-w-5xl' : 'max-w-2xl'} mx-auto px-4`}>
      <ReminderAlarm meId={me.id} onOpen={id => go(`/circle/${id}`)} />
        {findOpen && route.name !== 'admin' && <FindContacts meId={me.id} onClose={() => setFindOpen(false)} />}
      <ConfirmHost />
      {route.name !== 'circle' && !(route.name === 'admin' && me.is_admin) && (
        <header className="h-16 pt-1 flex items-center gap-3">
          <button onClick={toCircles} aria-label={t.appName}><Wordmark name={t.appName} /></button>
          <span className="flex-1" />
          {/* !! matters: is_admin is a number, and `0 && <jsx>` renders a literal "0"
              in the header for every non-admin. */}
          {!!me.is_admin && <button className="flex items-center gap-1.5 text-body text-green rounded-full border border-line px-3 py-1.5 transition-colors duration-[var(--dur-instant)] hover:bg-green-soft" onClick={() => go('/admin')} aria-label={t.rowAdmin}><Icon name="tools" className="w-4 h-4" /><span>{t.rowAdmin}</span></button>}
          {/* Same Memory shortcut as the desktop sidebar header, so the two layouts match. */}
          <button onClick={() => go('/memory')} aria-label={t.tabMemory} title={t.tabMemory} aria-current={route.name === 'memory' ? 'page' : undefined}
              className={`w-11 h-11 rounded-xl flex items-center justify-center transition-colors duration-[var(--dur-instant)]
                ${route.name === 'memory' ? 'bg-green-soft text-green' : 'text-muted hover:bg-green-soft hover:text-green'}`}>
            <Icon name="memory" className="w-5 h-5" />
          </button>
        </header>
      )}
      {route.name !== 'circle' && <Notices />}
      <main className={showTabs ? 'pb-24' : ''}>
        <Suspense fallback={null}>
        {route.name === 'circles' && <ChatList onOpen={id => go(`/circle/${id}`)} />}
        {route.name === 'calls' && <div className="-mx-4 h-[calc(100dvh-4rem-6rem)] flex flex-col"><CallsPane /></div>}
        {route.name === 'reminders' && <div className="-mx-4 h-[calc(100dvh-4rem-6rem)] flex flex-col"><RemindersPane meId={me.id} /></div>}
        {route.name === 'updates' && <div className="-mx-4 h-[calc(100dvh-4rem-6rem)] flex flex-col"><Updates meId={me.id} meName={me.name} meAvatar={me.avatar_at} /></div>}
        {route.name === 'memory' && <Memory onOpenArchive={id => go(`/circle/${id}/archive`)} />}
        {route.name === 'sealed' && <SealedPage meId={me.id} onBack={() => go('/you')} />}
        {route.name === 'plans' && <Plans circleId={route.id} onBack={() => go(circleHash(route.id, 'settings'))} />}
        {route.name === 'you' && <You me={me} start={route.name === 'you' ? route.page : undefined} onLogout={logout} onDeleteAccount={deleteAccount} onAdmin={() => go('/admin')} onSealed={() => go('/sealed')} onChanged={loadMe} />}
        {route.name === 'circle' && <ScreenGuard resetKey={route.id} onBack={toCircles}><CircleView key={route.id} id={route.id} me={me} initialTab={route.tab} onBack={toCircles} onLeft={toCircles} onTab={t => go(circleHash(route.id, t))} /></ScreenGuard>}
        {/* Rendering null here left a blank page, which reads as a broken app rather
            than as a door that is closed. */}
        {route.name === 'admin' && (me.is_admin
          ? <Admin onBack={me.staff_only ? undefined : () => go('/you')} onHome={me.staff_only ? undefined : toCircles} onSignOut={me.staff_only ? logout : undefined} />
          : <EmptyState icon="ban" title={t.errors.forbidden} action={<button className="btn btn-primary" onClick={toCircles}>{t.tabChats}</button>} />)}
        </Suspense>
      </main>
      {showTabs && (
        <nav aria-label={t.appName} className="fixed bottom-0 inset-x-0 z-20 bg-paper/95 backdrop-blur border-t border-line pb-[env(safe-area-inset-bottom)]">
          <ul className="max-w-2xl mx-auto grid grid-cols-5">
            {tabs.map(([name, label, icon, hash]) => (
              <li key={name}>
                <button onClick={() => go(hash)} aria-current={route.name === name ? 'page' : undefined}
                  className={`w-full py-2 flex flex-col items-center gap-0.5 text-preview ${route.name === name ? 'text-green font-bold' : 'text-muted'}`}>
                  <span aria-hidden className={`px-4 py-1 rounded-full ${route.name === name ? 'bg-green-soft' : ''}`}><Icon name={icon} className="w-6 h-6" /></span>{label}
                </button>
              </li>
            ))}
          </ul>
        </nav>
      )}
    </div>
  );
}

if ('serviceWorker' in navigator && import.meta.env.PROD) navigator.serviceWorker.register('/sw.js').catch(() => {});

createRoot(document.getElementById('root')!).render(
  <StrictMode><I18nProvider><CallProvider><GroupCallProvider><App /></GroupCallProvider></CallProvider><Intro /></I18nProvider></StrictMode>,
);
