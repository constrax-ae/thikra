import { useEffect, useState } from 'react';
import { Dialog } from './Dialog';
import { Icon } from './icons';
import { useI18n } from './i18n';
import { api, ApiError } from './api';
import { PersonAvatar } from './Groups';
import { openDirect } from './e2ee';
import { shareOrCopy } from './share';

/**
 * The first time someone opens Tamtim in a browser: "Find your family on Tamtim", as every messenger asks for the address
 * book when it first opens. A browser can only go as far as the browser allows:
 *  - Chrome on Android has the Contact Picker: the person picks contacts (the browser shows its own list, never the whole
 *    book to the page), and only those numbers are checked against Tamtim. The server keeps nothing it is asked.
 *  - Every other browser (all computers, iPhone Safari) cannot open the address book at all. The box says so plainly and
 *    offers what does work: an invite link, and the phone app, which reads the address book with the system's permission.
 * Asked once per person on this browser; "Not now" counts as an answer, as the system permission prompt would.
 */
type Looked = { phone: string; e164: string; onTamtim: boolean; id?: number; name?: string; avatarAt?: string | null };
type Picked = { name: string; tel: string };

const askedKey = (uid: number) => `tamtim.findContacts.${uid}`;
export const findContactsAsked = (uid: number) => { try { return localStorage.getItem(askedKey(uid)) === '1'; } catch { return true; } };
const markAsked = (uid: number) => { try { localStorage.setItem(askedKey(uid), '1'); } catch { /* private mode: asked again next time */ } };
export const canPickContacts = () => typeof navigator !== 'undefined' && 'contacts' in navigator && 'ContactsManager' in window;

export function FindContacts({ meId, onClose }: { meId: number; onClose: () => void }) {
  const { t, lang } = useI18n();
  const f = t.findCt;
  const [step, setStep] = useState<'ask' | 'looking' | 'found'>('ask');
  const [here, setHere] = useState<Array<Looked & { contact: string }>>([]);
  const [away, setAway] = useState<Picked[]>([]);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const close = () => { markAsked(meId); onClose(); };
  const picker = canPickContacts();
  // Asked the moment it shows, as the system's own permission prompt is: reloading the page is not a way to be asked again.
  useEffect(() => { markAsked(meId); }, [meId]);

  async function choose() {
    setError('');
    let res: Array<{ name?: string[]; tel?: string[] }> = [];
    try { res = await (navigator as any).contacts.select(['name', 'tel'], { multiple: true }); } catch { return; }   // closed the picker
    const picked: Picked[] = res.flatMap(c => (c.tel ?? []).slice(0, 1).map(tel => ({ name: c.name?.[0]?.trim() || tel, tel })));
    if (!picked.length) return;
    setStep('looking');
    try {
      // The picker gives numbers the way the address book keeps them ("055 789 8998"): read against this device's country.
      const [{ normalizePhone }, { initialCountry }] = await Promise.all([import('../../core/phone'), import('./country')]);
      const country = initialCountry(lang);
      const phones = [...new Set(picked.map(p => normalizePhone(p.tel, country) ?? p.tel))].slice(0, 500);
      const { contacts } = await api<{ contacts: Looked[] }>('/contacts/lookup', { body: { phones } });
      const byNumber = new Map(contacts.map(c => [c.e164, c]));
      const found: Array<Looked & { contact: string }> = [], rest: Picked[] = [], seen = new Set<number>();
      for (const p of picked) {
        const hit = byNumber.get(normalizePhone(p.tel, country) ?? p.tel);
        if (hit?.onTamtim && hit.id && hit.id !== meId) { if (!seen.has(hit.id)) { seen.add(hit.id); found.push({ ...hit, contact: p.name }); } }
        else if (!hit?.onTamtim) rest.push(p);
      }
      setHere(found); setAway(rest); setStep('found');
    } catch (err) {
      setError(t.errors[err instanceof ApiError ? err.code : 'generic'] ?? t.errors.generic);
      setStep('ask');
    }
  }
  async function invite() {
    const r = await shareOrCopy(`${t.inviteText}${location.origin}`);
    setNote(r === 'copied' ? t.inviteCopied : r === 'failed' ? t.errors.generic : '');
  }
  // By number, as "New chat" does: an id only opens a chat with someone you already share one with, and a contact is often not yet.
  async function chat(phone: string) {
    try { const r = await openDirect({ phone }); markAsked(meId); onClose(); location.hash = `/circle/${r.id}`; }
    catch (err) { setError(t.errors[err instanceof ApiError ? err.code : 'generic'] ?? t.errors.generic); }
  }

  return (
    <Dialog label={f.title} onClose={close}>
      {step !== 'found' ? (
        <div className="text-center space-y-4 pt-2">
          <div aria-hidden className="relative w-20 h-20 mx-auto">
            <span className="absolute inset-0 rounded-full bg-[var(--color-selected)]" />
            <span className="absolute inset-0 flex items-center justify-center"><Icon name="group" className="w-10 h-10 text-green" /></span>
          </div>
          <h2 className="text-header font-semibold text-ink">{f.title}</h2>
          <p className="text-body text-muted leading-relaxed">{picker ? f.note : f.noteDesktop}</p>
          {picker && <p className="text-caption text-muted flex items-start gap-1.5 text-start"><Icon name="lock" className="w-3.5 h-3.5 shrink-0 mt-0.5" />{f.privacy}</p>}
          {error && <p role="alert" className="text-body text-danger">{error}</p>}
          {note && <p role="status" className="text-preview text-green">{note}</p>}
          <div className="flex flex-col gap-2 pt-1">
            {picker
              ? <button className="btn w-full" disabled={step === 'looking'} onClick={choose}>{step === 'looking' ? f.looking : f.choose}</button>
              : <button className="btn w-full" onClick={invite}>{f.invite}</button>}
            <button className="btn btn-ghost w-full !border-transparent" onClick={close}>{f.later}</button>
          </div>
        </div>
      ) : (
        <div className="space-y-4 pt-1">
          <h2 className="text-header font-semibold text-ink">{f.title}</h2>
          {here.length > 0 && (
            <section className="space-y-1">
              <h3 className="text-caption font-medium text-green uppercase tracking-wide">{f.onTamtim.replace('{n}', String(here.length))}</h3>
              {here.map(p => (
                <div key={p.id} className="flex items-center gap-3 py-2">
                  <PersonAvatar id={p.id!} name={p.name ?? p.contact} avatarAt={p.avatarAt} className="w-10 h-10 text-title" />
                  <div className="min-w-0 flex-1"><div className="text-title text-ink truncate">{p.contact}</div>{p.name && p.name !== p.contact && <div className="text-preview text-muted truncate">~{p.name}</div>}</div>
                  <button className="btn !min-h-9 !py-1.5 !px-4" onClick={() => chat(p.e164)}>{f.chat}</button>
                </div>
              ))}
            </section>
          )}
          {away.length > 0 && (
            <section className="space-y-1">
              <h3 className="text-caption font-medium text-muted uppercase tracking-wide">{f.notYet}</h3>
              {away.map(p => (
                <div key={p.tel} className="flex items-center gap-3 py-2">
                  <span className="w-10 h-10 rounded-full bg-[var(--color-selected)] flex items-center justify-center shrink-0"><Icon name="you" className="w-5 h-5 text-muted" /></span>
                  <div className="min-w-0 flex-1"><div className="text-title text-ink truncate">{p.name}</div><div className="text-preview text-muted truncate" dir="ltr">{p.tel}</div></div>
                  <button className="btn btn-ghost !min-h-9 !py-1.5 !px-4" onClick={invite}>{f.inviteOne}</button>
                </div>
              ))}
            </section>
          )}
          {!here.length && !away.length && <p className="text-body text-muted">{f.none}</p>}
          {error && <p role="alert" className="text-body text-danger">{error}</p>}
          {note && <p role="status" className="text-preview text-green">{note}</p>}
          <div className="flex gap-2 pt-1">
            <button className="btn btn-ghost flex-1" onClick={choose}>{f.more}</button>
            <button className="btn flex-1" onClick={close}>{f.done}</button>
          </div>
        </div>
      )}
    </Dialog>
  );
}
