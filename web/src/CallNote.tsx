// A call in the chat, drawn as WhatsApp draws it: a small bubble on the caller's side (not a centre note), a round badge with
// the call's arrow, and the words for each side. The caller reads "Voice call · No answer"; the person called reads
// "Missed voice call · Click to call back", in red. A click calls back in a private chat.
// The server stores the call notices as "sys:{k,a}" with `a.caller` (TAM-08); older notices without it stay centre notes.
import { intlLocale, useI18n } from './i18n';

export interface CallNotice { k: 'callEnded' | 'callDeclined' | 'callMissed' | 'groupCallEnded' | 'groupCallMissed'; caller: number; secs: number; /** A group call (TAM-09), and how many people were in it. */ group?: boolean; n?: number }
const CALL_KEYS = ['callEnded', 'callDeclined', 'callMissed', 'groupCallEnded', 'groupCallMissed'];

/** The call notice in a "sys:" body, or null (another notice, or an old one without the caller). */
export function callNotice(body: string): CallNotice | null {
  if (!body.startsWith('sys:')) return null;
  try {
    const { k, a } = JSON.parse(body.slice(4)) as { k: string; a?: Record<string, unknown> };
    if (!CALL_KEYS.includes(k)) return null;
    if (!a || !Number.isInteger(a.caller)) return null;
    return { k: k as CallNotice['k'], caller: a.caller as number, secs: Number(a.secs) || 0, ...(k.startsWith('group') ? { group: true, n: Number(a.n) || 0 } : {}) };
  } catch { return null; }
}

/** A call's length as WhatsApp writes it under a call: "47 sec" under a minute, then "4 minutes" (or "1 hour 5 minutes"),
 *  pluralised by the browser for each language (Intl unit formatting), so no new words to translate. */
export function callLength(secs: number, secWord: string, locale = 'en'): string {
  const s = Math.max(0, Math.round(secs));
  if (s < 60) return secWord.replace('{n}', String(s));
  const unit = (n: number, u: 'minute' | 'hour') => {
    try { return new Intl.NumberFormat(locale, { style: 'unit', unit: u, unitDisplay: 'long' }).format(n); }
    catch { return `${n} ${u}${n === 1 ? '' : 's'}`; }
  };
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return h ? (m ? `${unit(h, 'hour')} ${unit(m, 'minute')}` : unit(h, 'hour')) : unit(m, 'minute');
}

/** WhatsApp's call glyph: a solid handset with a small arrow in its corner, pointing away (I called) or in (I was called). */
function CallGlyph({ out }: { out: boolean }) {
  return (
    <svg viewBox="0 0 24 24" className="w-[22px] h-[22px]" aria-hidden>
      <path fill="currentColor" d="M6.2 3.2h2.9c.4 0 .8.3.9.7l1.1 3.2c.1.4 0 .8-.3 1.1L9.3 9.5a12 12 0 0 0 5.2 5.2l1.3-1.5c.3-.3.7-.4 1.1-.3l3.2 1.1c.4.1.7.5.7.9v2.9c0 1.1-.9 2-2 2A16.5 16.5 0 0 1 4.2 5.2c0-1.1.9-2 2-2z" />
      <g fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        {out ? <><path d="M14.5 9.5 20.5 3.5" /><path d="M16 3.5h4.5V8" /></> : <><path d="M20.5 3.5 14.5 9.5" /><path d="M14.5 5v4.5H19" /></>}
      </g>
    </svg>
  );
}

export function CallNoteBubble({ n, mine, time, onCall }: { n: CallNotice; mine: boolean; time: string; onCall?: () => void }) {
  const { t, lang } = useI18n();
  const c = t.calls;
  // A group call: "Group voice call · 4 minutes" once someone answered; nobody did: "No answer" for the one who rang,
  // "Missed group voice call" (red) for everyone else.
  const talked = n.k === 'callEnded' || n.k === 'groupCallEnded';
  const missed = !mine && !talked;   // the person called did not pick up (or declined)
  const title = missed ? (n.group ? c.groupMissed : c.missedVoice) : n.group ? c.groupTitle : c.title;
  const sub = talked ? callLength(n.secs, c.secs, intlLocale(lang)) + (n.group && (n.n ?? 0) > 1 ? ` · ${c.joinedN.replace('{n}', String(n.n))}` : '')
    : missed ? (onCall ? c.clickBack : c.noAnswer)
    : n.k === 'callDeclined' ? c.declinedShort : c.noAnswer;
  const Tag = onCall ? 'button' : 'div';
  // As WhatsApp Web: the bubble holds a slightly darker rounded panel (white round badge, the call's glyph, two lines),
  // and the time sits under the panel, at the bubble's end.
  return (
    <div className={`flex ${mine ? 'justify-end' : 'justify-start'} mt-3`}>
      <Tag {...(onCall ? { type: 'button' as const, onClick: onCall, title: c.call } : {})} data-testid="call-note"
        className={`${mine ? 'bubble-mine' : 'bubble-other'} block text-start p-[5px] pb-1 w-[min(330px,85%)]`}>
        <span className="call-panel flex items-center gap-3 rounded-[10px] px-3 py-3 transition-colors">
          <span aria-hidden className={`call-badge ${missed ? 'is-missed' : ''} w-10 h-10 shrink-0 rounded-full flex items-center justify-center`}>
            <CallGlyph out={mine} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[16px] leading-snug truncate">{title}</span>
            <span className="block text-[14px] text-muted leading-snug truncate">{sub}</span>
          </span>
        </span>
        <span className="block text-end text-[11px] text-muted tabular-nums pe-1.5 pt-1">{time}</span>
      </Tag>
    </div>
  );
}
