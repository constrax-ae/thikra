import { useState } from 'react';
import { useI18n } from './i18n';
import { Icon } from './icons';
import { shareOrCopy } from './share';

/**
 * TAM-02: a number that is not on Tamtim yet gets an invitation, sent by the person themself (WhatsApp, a text message,
 * or the link copied / shared): nothing is sent by Tamtim and nobody is invited in bulk. The link is this site, which
 * offers the app or the web.
 */
export function InviteNumber({ phone }: { phone: string }) {
  const { t } = useI18n();
  const [note, setNote] = useState<'copied' | 'failed' | null>(null);
  const text = `${t.inviteText}${location.origin}`;
  const digits = phone.replace(/\D/g, '');
  const pill = 'inline-flex items-center gap-2 h-9 px-4 rounded-full border border-line text-body text-ink hover:bg-[var(--color-selected)] transition-colors duration-[var(--dur-instant)]';
  const copy = async () => {
    const r = await shareOrCopy(text);
    if (r === 'copied' || r === 'failed') { setNote(r); setTimeout(() => setNote(null), 2500); }
  };
  return (
    <div role="status" className="mx-4 my-3 rounded-xl bg-[var(--color-input)] p-4 space-y-3">
      <p className="text-body text-ink">{t.inv.notOn.replace('{n}', phone)}</p>
      <p className="text-preview text-muted">{t.inv.ask}</p>
      <div className="flex flex-wrap gap-2">
        <a className={pill} href={`https://wa.me/${digits}?text=${encodeURIComponent(text)}`} target="_blank" rel="noopener noreferrer">
          <Icon name="chats" className="w-4 h-4" />{t.inv.whatsapp}
        </a>
        <a className={pill} href={`sms:${phone}?&body=${encodeURIComponent(text)}`}>
          <Icon name="envelope" className="w-4 h-4" />{t.inv.sms}
        </a>
        <button type="button" className={pill} onClick={copy}>
          <Icon name="link" className="w-4 h-4" />{t.inv.copy}
        </button>
      </div>
      {note && <p className={`text-preview ${note === 'copied' ? 'text-green' : 'text-danger'}`}>{note === 'copied' ? t.inviteCopied : t.errors.generic}</p>}
    </div>
  );
}
