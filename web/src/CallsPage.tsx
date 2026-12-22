// Calls (TAM-08): the call history, newest first, as WhatsApp Web's Calls tab: a search, "Recent", and a row per call
// (who, an arrow for in or out, red when missed, the time at the end, a call button). Server: GET /api/calls/history.

import { useEffect, useMemo, useState } from 'react';
import { api, type CircleSummary } from './api';
import { useI18n } from './i18n';
import { Icon } from './icons';
import { Avatar, PersonAvatar } from './Groups';
import { GroupCallButton } from './GroupCall';
import { CallButton, useCalls } from './CallUi';
import { live } from './live';
import { clock } from './calls';
import { Dialog } from './Dialog';
import { PaneHead, HeadButton, PaneSearch, SectionTitle, WaRow, PaneWelcome, listTime } from './WaParts';

export interface CallRow {
  id: number; circleId: number; peer: { id: number; name: string; avatarAt: string | null };
  direction: 'in' | 'out'; outcome: 'answered' | 'missed' | 'declined'; secs: number | null; at: string;
  /** A group call: the group, shown instead of the person who started it. */ group?: { name: string; kind: string; photo: number | null };
}

export function CallsPane() {
  const { t, lang } = useI18n();
  const [rows, setRows] = useState<CallRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [q, setQ] = useState('');
  const [picking, setPicking] = useState(false);
  useEffect(() => {
    const load = () => api<CallRow[]>('/calls/history?limit=200').then(r => { setRows(r); setFailed(false); }).catch(() => setFailed(true));
    void load();
    // A call that just ended leaves a line in its chat: that message is the cue to look again.
    return live.on(f => { if (f.t === 'message' || f.t === 'messages') void load(); });
  }, []);
  const shown = useMemo(() => (rows ?? []).filter(c => !q.trim() || (c.group?.name ?? c.peer.name).toLowerCase().includes(q.trim().toLowerCase())), [rows, q]);
  return (
    <div className="flex flex-col min-h-0 flex-1">
      <PaneHead title={t.cl.title}>
        <HeadButton icon="call" label={t.cl.newCall} onClick={() => setPicking(true)}>
          <Icon name="plus" className="absolute top-1.5 end-1.5 w-3 h-3" />
        </HeadButton>
      </PaneHead>
      <PaneSearch value={q} onChange={setQ} placeholder={t.cl.search} />
      <div className="flex-1 min-h-0 overflow-y-auto pb-4 mt-2">
        {failed ? <p className="px-6 py-10 text-center text-muted">{t.errors.generic}</p>
          : rows === null ? null
          : !rows.length ? (
            <div className="px-10 pt-16 flex flex-col items-center text-center gap-2">
              <Icon name="call" className="w-12 h-12 text-muted opacity-70" />
              <p className="mt-2 text-body text-ink">{t.cl.none}</p>
              <p className="text-preview text-muted">{t.cl.noneNote}</p>
            </div>
          ) : (<>
            <SectionTitle>{t.st.recent}</SectionTitle>
            <ul className="wa-list">
              {shown.map(c => {
                const missed = c.outcome !== 'answered';
                const what = c.outcome === 'answered' ? (c.direction === 'in' ? t.cl.incoming : t.cl.outgoing) : c.outcome === 'declined' ? t.cl.declined : c.direction === 'in' ? t.cl.missed : t.cl.noAnswer;
                return (
                  <WaRow key={c.id}
                    avatar={c.group ? <Avatar name={c.group.name} kind={c.group.kind} photo={c.group.photo} className="w-[49px] h-[49px] text-title" />
                      : <PersonAvatar id={c.peer.id} name={c.peer.name} avatarAt={c.peer.avatarAt} className="w-[49px] h-[49px] text-title" />}
                    title={<span className={missed && c.direction === 'in' ? 'text-danger' : ''}><bdi>{c.group?.name ?? c.peer.name}</bdi></span>}
                    meta={listTime(c.at, lang, t)}
                    sub={<>
                      <Icon name="arrow-out" className={`w-4 h-4 shrink-0 ${c.direction === 'in' ? 'rotate-180' : ''} ${missed ? 'text-danger' : 'text-green'}`} />
                      <span className="truncate">{what}{c.outcome === 'answered' && c.secs ? ` · ${clock(c.secs)}` : ''}</span>
                    </>}
                    onClick={() => { location.hash = `#/circle/${c.circleId}`; }}
                    end={c.group ? <GroupCallButton circle={c.circleId} title={c.group.name} kind={c.group.kind} photo={c.group.photo} watch={false} />
                      : <CallButton circle={c.circleId} name={c.peer.name} peer={{ id: c.peer.id, avatarAt: c.peer.avatarAt }} />}
                  />
                );
              })}
            </ul>
            {!shown.length && <p className="px-6 py-8 text-center text-preview text-muted">{t.noResults}</p>}
          </>)}
      </div>
      {picking && <NewCall onClose={() => setPicking(false)} />}
    </div>
  );
}

/** New call: the people you have a one-to-one chat with; picking one rings them. */
function NewCall({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const { start } = useCalls();
  const [list, setList] = useState<CircleSummary[] | null>(null);
  const [q, setQ] = useState('');
  useEffect(() => { api<CircleSummary[]>('/circles').then(l => { const seen = new Set<number>(); setList(l.filter(c => c.kind === 'direct' && c.peerId).sort((a, b) => (b.lastAt ?? '').localeCompare(a.lastAt ?? '')).filter(c => !seen.has(c.peerId!) && !!seen.add(c.peerId!)).sort((a, b) => a.name.localeCompare(b.name))); }).catch(() => setList([])); }, []);
  const shown = (list ?? []).filter(c => !q.trim() || c.name.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <Dialog label={t.cl.newCall} onClose={onClose}>
      <div className="-mx-5 -mt-1">
        <PaneHead title={t.cl.newCall}><HeadButton icon="x" label={t.close} onClick={onClose} /></PaneHead>
        <PaneSearch value={q} onChange={setQ} placeholder={t.cl.search} />
        <ul className="wa-list mt-2 max-h-[55vh] overflow-y-auto">
          {shown.map(c => (
            <WaRow key={c.id}
              avatar={<PersonAvatar id={c.peerId!} name={c.name} avatarAt={c.peerAvatarAt ?? null} className="w-[49px] h-[49px] text-title" />}
              title={<bdi>{c.name}</bdi>}
              onClick={() => { onClose(); start(c.id, c.name, { id: c.peerId!, avatarAt: c.peerAvatarAt ?? null }); }}
              end={<span className="w-10 h-10 flex items-center justify-center text-muted"><Icon name="call" className="w-5 h-5" /></span>}
            />
          ))}
          {list && !shown.length && <li className="px-6 py-8 text-center text-preview text-muted">{t.st.noPeople}</li>}
        </ul>
      </div>
    </Dialog>
  );
}

export function CallsWelcome() {
  const { t } = useI18n();
  return <PaneWelcome icon="call" title={t.cl.welcome} body={t.cl.welcomeBody} />;
}
