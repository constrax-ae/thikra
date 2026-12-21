// A call in the chat, drawn as WhatsApp draws it: a small bubble on the caller's side (not a centre note), a round badge with
// the call's arrow, and the words for each side. The caller reads "Voice call · No answer"; the person called reads
// "Missed voice call · Click to call back", in red. A click calls back in a private chat.
// The server stores the call notices as "sys:{k,a}" with `a.caller` (TAM-08); older notices without it stay centre notes.
import { useI18n } from './i18n';
import { Icon } from './icons';

export interface CallNotice { k: 'callEnded' | 'callDeclined' | 'callMissed'; caller: number; secs: number }

/** The call notice in a "sys:" body, or null (another notice, or an old one without the caller). */
export function callNotice(body: string): CallNotice | null {
  if (!body.startsWith('sys:')) return null;
  try {
    const { k, a } = JSON.parse(body.slice(4)) as { k: string; a?: Record<string, unknown> };
    if (k !== 'callEnded' && k !== 'callDeclined' && k !== 'callMissed') return null;
    if (!a || !Number.isInteger(a.caller)) return null;
    return { k, caller: a.caller as number, secs: Number(a.secs) || 0 };
  } catch { return null; }
}

/** "47 sec" under a minute, else "3:05" (or "1:02:09"), as WhatsApp writes a call's length. */
export function callLength(secs: number, secWord: string): string {
  const s = Math.max(0, Math.round(secs));
  if (s < 60) return secWord.replace('{n}', String(s));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`;
}

export function CallNoteBubble({ n, mine, time, onCall }: { n: CallNotice; mine: boolean; time: string; onCall?: () => void }) {
  const { t } = useI18n();
  const c = t.calls;
  const missed = !mine && n.k !== 'callEnded';   // the person called did not pick up (or declined)
  const title = missed ? c.missedVoice : c.title;
  const sub = n.k === 'callEnded' ? callLength(n.secs, c.secs)
    : missed ? (onCall ? c.clickBack : c.noAnswer)
    : n.k === 'callDeclined' ? c.declinedShort : c.noAnswer;
  const Tag = onCall ? 'button' : 'div';
  return (
    <div className={`flex ${mine ? 'justify-end' : 'justify-start'} mt-3`}>
      <Tag {...(onCall ? { type: 'button' as const, onClick: onCall, title: c.call } : {})} data-testid="call-note"
        className={`${mine ? 'bubble-mine' : 'bubble-other'} text-start ps-2 pe-2.5 pt-2 pb-1.5 min-w-[240px] max-w-[85%] ${onCall ? 'hover:brightness-[0.97] transition-[filter]' : ''}`}>
        <span className="flex items-center gap-3">
          <span aria-hidden className={`w-12 h-12 shrink-0 rounded-full flex items-center justify-center bg-black/[0.07] dark:bg-black/25 ${missed ? 'text-danger' : 'text-green'}`}>
            <span className="relative">
              <Icon name="call" className="w-[22px] h-[22px]" />
              <Icon name="arrow-out" className={`absolute -top-1.5 -end-2 w-3.5 h-3.5 ${mine ? '' : 'rotate-180'}`} />
            </span>
          </span>
          <span className="min-w-0 flex-1">
            <span className={`block text-[15px] leading-tight ${missed ? 'text-danger' : ''}`}>{title}</span>
            <span className="block text-[13px] text-muted mt-0.5">{sub}</span>
          </span>
        </span>
        <span className="block text-end text-[11px] text-muted tabular-nums -mt-0.5">{time}</span>
      </Tag>
    </div>
  );
}
