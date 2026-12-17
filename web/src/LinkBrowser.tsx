// "Use Tamtim on this browser", as WhatsApp Web: a browser that has just signed in is a new device, so the encrypted chats
// it did not see being written are locked to it. Linked from the phone (Settings, Linked devices, Link a device, then the
// QR code here), the phone hands it the chat history and they open with their messages. Shown where the empty chat pane
// is, only while this browser has not been linked and the account has another device to link from.
import { useEffect, useState } from 'react';
import { useE2ee } from './e2ee';
import { useI18n } from './i18n';
import { QrImage } from './QrUi';
import { Spinner } from './States';

const KEY = (device: number) => `tamtim.linked.${device}`;

export function useNeedsLink(): { needed: boolean; done: () => void } {
  const { e2ee } = useE2ee();
  const [device, setDevice] = useState<number | null>(null);
  const [needed, setNeeded] = useState(false);
  useEffect(() => {
    if (!e2ee) { setNeeded(false); return; }
    let live = true;
    e2ee.devices().then(list => {
      if (!live) return;
      const mine = list.find(d => d.mine);
      if (!mine) return;
      setDevice(mine.deviceId);
      const older = list.some(d => !d.mine && d.deviceId < mine.deviceId);   // a device from before this one: it has the history
      let linked = false; try { linked = localStorage.getItem(KEY(mine.deviceId)) === '1'; } catch { /* ask again */ }
      setNeeded(older && !linked);
    }).catch(() => {});
    return () => { live = false; };
  }, [e2ee]);
  return { needed, done: () => { if (device !== null) { try { localStorage.setItem(KEY(device), '1'); } catch { /* this visit only */ } } setNeeded(false); } };
}

export function LinkBrowser({ onDone, onLinked }: { onDone: () => void; onLinked: () => void }) {
  const { t } = useI18n();
  const { e2ee } = useE2ee();
  const [pair, setPair] = useState<{ code: string; qr: string; expiresAt: number } | null>(null);
  const [fresh, setFresh] = useState(0);   // how many codes were shown: after a few, a click shows the next (as WhatsApp's "Reload QR code")
  const [got, setGot] = useState(false);

  // A pairing left open from before is collected first; otherwise a new one.
  useEffect(() => {
    if (!e2ee) return;
    let live = true;
    (async () => {
      const open = await e2ee.linkPending().catch(() => null);
      if (open && open.expiresAt > Date.now() / 1000) {
        const r = await e2ee.receiveHistory().catch(() => null);
        if (r) { if (live) { setGot(true); void e2ee.syncAll().catch(() => {}); } return; }
      }
      // Two requests at once (a second screen, React's double start in development) meet "already linked" on the server;
      // a moment later the engine hands back the pairing it already made.
      let p = await e2ee.linkRequest().catch(() => null);
      if (!p) { await new Promise(r => setTimeout(r, 900)); p = await e2ee.linkRequest().catch(() => null); }
      if (live) setPair(p);
    })();
    return () => { live = false; };
  }, [e2ee, fresh]);

  // Waiting for the phone: the history arrives as soon as it scans and confirms.
  useEffect(() => {
    if (!e2ee || !pair || got) return;
    let live = true;
    const tick = async () => {
      const r = await e2ee.receiveHistory().catch(() => null);
      if (r && live) { setGot(true); void e2ee.syncAll().catch(() => {}); return; }
      if (live && pair.expiresAt <= Date.now() / 1000) { setPair(null); if (fresh < 4) setFresh(n => n + 1); }
    };
    const id = setInterval(tick, 3000);
    return () => { live = false; clearInterval(id); };
  }, [e2ee, pair, got, fresh]);

  useEffect(() => { if (got) { const tm = setTimeout(onLinked, 2500); return () => clearTimeout(tm); } }, [got, onLinked]);

  const steps = [t.lb.s1, t.lb.s2, t.lb.s3, t.lb.s4];
  return (
    <div className="w-full max-w-3xl rounded-3xl bg-card elevated-1 border border-line p-8 sm:p-10 text-start">
      <h2 className="text-3xl font-bold !text-ink tracking-tight">{t.lb.title}</h2>
      <div className="mt-8 flex flex-col-reverse md:flex-row items-center md:items-start gap-10">
        <ol className="flex-1 space-y-5 text-title text-ink">
          {steps.map((s, i) => (
            <li key={i} className="flex gap-4"><span className="w-8 h-8 shrink-0 rounded-full border border-line flex items-center justify-center text-body font-bold">{i + 1}</span><span className="pt-0.5">{s}</span></li>
          ))}
        </ol>
        <div className="shrink-0 w-56 flex flex-col items-center gap-3">
          {got ? <p role="status" className="h-52 flex items-center text-center text-title font-bold text-green">{t.lb.done}</p>
            : pair ? <><QrImage text={pair.qr} label={t.lb.title} /><p className="text-preview text-muted text-center">{t.lb.orCode}</p><p dir="ltr" className="font-mono text-title tracking-[0.2em] text-ink select-all" data-link-code>{pair.code}</p></>
            : fresh >= 4 ? <button type="button" className="btn h-52 w-52 rounded-2xl" onClick={() => setFresh(0)}>{t.lb.reload}</button>
            : <div className="h-52 flex items-center"><Spinner /></div>}
        </div>
      </div>
      <button type="button" className="mt-8 text-body font-bold text-green hover:underline" onClick={onDone}>{t.lb.later}</button>
    </div>
  );
}
