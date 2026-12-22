import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError, type Card, type LinkPreview } from './api';
import { intlLocale, useI18n } from './i18n';
import { Dialog, SheetHead } from './Dialog';
import { STICKER_PACKS, findSticker } from '../../core/stickers';
import { mapLinks, vcard } from './links';
import { isSharing, onShareChange, stopSharing } from './livelocation';
import { Icon } from './icons';
import { Spinner } from './States';
import { StickerArt, hasArt } from './StickerArt';
import { EmojiTab } from './EmojiTab';

const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? ''));
const OUT = { target: '_blank', rel: 'noopener noreferrer nofollow' } as const;

/** What the chat list, a quoted reply and a pinned line call a message that is a card. */
export function cardWord(type: string | null | undefined, t: Record<string, any>): string {
  return ({ gif: `GIF`, sticker: `${t.stickerWord}`, contact: `${t.contactWord}`, location: `${t.locationWord}`, live: `${t.liveWord}` } as Record<string, string>)[type ?? ''] ?? '';
}

// ---- link preview ------------------------------------------------------------------------------

/** The card of a link, in a bubble (`image` is a media id of the message) or above the message box (`image` is the stored preview's hash). */
export function LinkCard({ url, title, description, site, image, mine, onRemove }: { url: string; title: string; description?: string; site: string; image: string | null; mine?: boolean; onRemove?: () => void }) {
  const { t } = useI18n();
  // The line under the title is the real address the link goes to, never the name the page gives itself (anyone can fake that).
  let host = site; try { host = new URL(url).hostname.replace(/^www\./, ''); } catch { /* keep the page's name */ }
  return (
    <div className={`relative mt-1 flex overflow-hidden rounded-xl border-s-4 text-start ${mine ? 'bg-current/10 border-current/50' : 'bg-green-soft border-green'}`} data-card="link">
      <a href={url} {...OUT} className="flex min-w-0 flex-1 items-stretch">
        {image && <img alt="" loading="lazy" className="w-20 h-20 object-cover shrink-0" src={image} />}
        <span className="min-w-0 flex-1 px-3 py-2">
          <b className="block text-body font-bold line-clamp-2" dir="auto">{title}</b>
          {description && <span className="block text-preview opacity-80 line-clamp-2" dir="auto">{description}</span>}
          <span className="block text-caption opacity-70 truncate" dir="ltr">{host}</span>
        </span>
      </a>
      {onRemove && <button type="button" aria-label={t.removePreview} title={t.removePreview} className="px-3 shrink-0 self-start py-2 opacity-70 hover:opacity-100 transition-colors duration-[var(--dur-instant)]" onClick={onRemove}><Icon name="x" className="w-4 h-4" /></button>}
    </div>
  );
}
/** While a link is being written: ask the server for its preview (after a pause in typing). Nothing is asked when previews are off. */
export function useLinkPreview(link: string | null, on: boolean, circleId: number) {
  const [found, setFound] = useState<(LinkPreview & { asked: string }) | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);
  useEffect(() => {
    setFound(null);
    if (!on || !link || link === dismissed) return;
    let gone = false;
    const timer = setTimeout(() => {
      api<{ preview: LinkPreview | null }>('/link-preview', { body: { url: link, circleId } }).then(r => { if (!gone && r.preview) setFound({ ...r.preview, asked: link }); }).catch(() => {});
    }, 600);
    return () => { gone = true; clearTimeout(timer); };
  }, [link, on, dismissed, circleId]);
  return { found: found && found.asked === link ? found : null, dismiss: () => setDismissed(link) };
}

// ---- stickers ----------------------------------------------------------------------------------

export function StickerView({ pack, id, small }: { pack: string; id: string; small?: boolean }) {
  const s = findSticker(pack, id);
  if (!s) return <span aria-hidden className="inline-flex text-muted"><Icon name="sticker" className="w-6 h-6" /></span>;
  if (pack === 'tamtim' && hasArt(s.id)) return <StickerArt id={s.id} className={small ? 'w-[4.5rem] h-[4.5rem]' : 'w-40 h-40'} />;
  if (!s.text) return <span role="img" aria-label={s.id} className={small ? 'text-[1.7rem] leading-none' : 'text-7xl leading-none block py-1'}>{s.emoji}</span>;
  return (
    // As in WhatsApp: a cut-out on the chat's own background, no card behind it; the words carry a white edge.
    <span role="img" aria-label={s.text} dir="rtl" data-sticker={`${pack}/${id}`}
      className={`inline-flex flex-col items-center justify-center text-center font-extrabold text-[#1f4d3f] ${small ? 'w-[4.5rem] h-[4.5rem] text-caption gap-0.5' : 'w-36 h-36 text-title gap-1'}`}
    >
      <span aria-hidden className={small ? 'text-[2rem] leading-none' : 'text-7xl leading-none'}>{s.emoji}</span>
      <span className="leading-tight" style={{ paintOrder: 'stroke fill', WebkitTextStroke: small ? '3px #fff' : '5px #fff' }}>{s.text}</span>
    </span>
  );
}

interface GifItem { id: string; title: string; w: number; h: number }
const recent = <T,>(key: string): T[] => { try { const v = JSON.parse(localStorage.getItem(key) ?? '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
const remember = <T,>(key: string, item: T, same: (a: T, b: T) => boolean) => { try { localStorage.setItem(key, JSON.stringify([item, ...recent<T>(key).filter(x => !same(x, item))].slice(0, 12))); } catch { /* not remembered */ } };

/** Stickers and GIFs, above the message box. GIF search goes through our own server; without a provider key it says so. */
// Whether this server has a GIF provider: asked once per page load, so the GIF tab is not offered as a dead end.
let gifsOn: boolean | null = null;

export function SharePanel({ onEmoji, onSticker, onGif, onClose, emojiOnly = false }: { emojiOnly?: boolean; onEmoji: (emoji: string) => void; onSticker: (pack: string, id: string) => void; onGif: (id: string, w?: number, h?: number) => void; onClose: () => void }) {
  const { t } = useI18n();
  const [tab, setTab] = useState<'emoji' | 'stickers' | 'gifs'>('emoji');
  const [q, setQ] = useState('');
  const [gifs, setGifs] = useState<{ configured: boolean; items: GifItem[] } | null>(null);
  const recentStickers = recent<{ pack: string; id: string }>('thikra_recent_stickers').filter(s => findSticker(s.pack, s.id));
  const recentGifs = recent<GifItem>('thikra_recent_gifs');
  const [gifTab, setGifTab] = useState(gifsOn !== false);
  useEffect(() => {
    if (gifsOn !== null) return;
    api<{ configured: boolean }>('/gifs').then(r => { gifsOn = r.configured; setGifTab(r.configured); }).catch(() => undefined);
  }, []);
  // GIFs come 24 at a time; scrolling near the end of the list loads the next page (GIPHY allows up to offset 500).
  const [more, setMore] = useState<'idle' | 'busy' | 'end'>('idle');
  const asked = useRef('');
  useEffect(() => {
    if (tab !== 'gifs') return;
    let gone = false;
    setMore('idle');
    const query = q.trim();
    const timer = setTimeout(() => api<{ configured: boolean; items: GifItem[] }>(`/gifs?q=${encodeURIComponent(query)}`).then(r => {
      if (gone) return;
      asked.current = query; setGifs(r); if (r.items.length < 24) setMore('end');
    }).catch(() => { if (!gone) { setGifs({ configured: true, items: [] }); setMore('end'); } }), q ? 350 : 0);
    return () => { gone = true; clearTimeout(timer); };
  }, [tab, q]);
  const loadMore = useCallback(() => {
    if (more !== 'idle' || !gifs?.items.length) return;
    const query = asked.current, offset = gifs.items.length;
    if (offset >= 500) { setMore('end'); return; }
    setMore('busy');
    api<{ configured: boolean; items: GifItem[] }>(`/gifs?q=${encodeURIComponent(query)}&offset=${offset}`).then(r => {
      if (asked.current !== query) return;
      setGifs(g => { if (!g) return g; const seen = new Set(g.items.map(x => x.id)); return { ...g, items: [...g.items, ...r.items.filter(x => !seen.has(x.id))] }; });
      setMore(r.items.length < 24 ? 'end' : 'idle');
    }).catch(() => setMore('idle'));
  }, [more, gifs]);
  const sentinel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = sentinel.current;
    if (!el || tab !== 'gifs') return;
    const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) loadMore(); }, { rootMargin: '0px 0px 240px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [tab, loadMore, gifs]);
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);
  const sticker = (pack: string, id: string) => { remember('thikra_recent_stickers', { pack, id }, (a, b) => a.pack === b.pack && a.id === b.id); onSticker(pack, id); };
  const gif = (g: GifItem) => { remember('thikra_recent_gifs', g, (a, b) => a.id === b.id); onGif(g.id, g.w, g.h); };
  // A masonry of two columns, as WhatsApp: every GIF at its own shape (nothing cropped), each one put in the shorter column.
  const gifGrid = (list: GifItem[]) => {
    const cols: GifItem[][] = [[], []], height = [0, 0];
    for (const g of list) {
      const r = g.w && g.h ? Math.min(3, Math.max(0.33, g.h / g.w)) : 1;
      const c = height[0] <= height[1] ? 0 : 1;
      cols[c].push(g); height[c] += r;
    }
    return (
      <div className="flex gap-1 items-start">
        {cols.map((col, i) => (
          <ul key={i} className="flex-1 min-w-0 flex flex-col gap-1">
            {col.map(g => (
              <li key={g.id}>
                <button type="button" aria-label={g.title || 'GIF'} onClick={() => gif(g)}
                  className="block w-full overflow-hidden rounded-lg bg-line transition-opacity duration-[var(--dur-instant)] hover:opacity-90 focus-visible:outline-2 focus-visible:outline-green"
                  style={{ aspectRatio: g.w && g.h ? `${g.w} / ${g.h}` : '1' }}>
                  <img alt="" loading="lazy" decoding="async" className="w-full h-full object-contain" src={`/api/gifs/${g.id}/preview`} />
                </button>
              </li>
            ))}
          </ul>
        ))}
      </div>
    );
  };
  // A sticker with words is a tile in a 4-across grid; an emoji-only sticker (the "faces" pack) is a small square in a tight grid.
  const grid = (pack: string, items: Array<{ id: string; text?: string }>) => {
    const words = items.some(x => x.text);
    return (
      <ul className={words ? 'grid grid-cols-4 gap-1.5' : 'grid grid-cols-8 gap-0.5'}>
        {items.map(x => (
          <li key={x.id} className="flex justify-center">
            <button type="button" onClick={() => sticker(pack, x.id)} aria-label={x.text || x.id}
              className={`flex items-center justify-center rounded-xl transition-[background-color,transform] duration-[var(--dur-fast)] hover:bg-green-soft active:scale-95 ${words ? 'p-1' : 'w-10 h-10'}`}>
              <StickerView pack={pack} id={x.id} small />
            </button>
          </li>
        ))}
      </ul>
    );
  };
  const head = (label: string) => <h3 className="sticky top-0 z-10 bg-card/95 backdrop-blur-sm px-1 pt-2 pb-1.5 text-preview font-medium text-muted">{label}</h3>;
  return (
    // A popover above the message box, not a block in the page: opening it never pushes the conversation up.
    <section aria-label={t.stickersAndGifs}
      className="wa-panel w-full h-[min(28rem,60vh)] flex flex-col overflow-hidden animate-menu-in origin-bottom-left rtl:origin-bottom-right">
      {tab === 'emoji' ? <div className="flex-1 min-h-0"><EmojiTab onPick={onEmoji} /></div> : <div className="flex-1 min-h-0 overflow-y-auto px-2 pb-3">
        {tab === 'stickers' ? (
          <>
            {recentStickers.length > 0 && <>{head(t.recentlyUsed)}<ul className="flex flex-wrap gap-1.5">{recentStickers.slice(0, 8).map(x => <li key={`${x.pack}/${x.id}`}><button type="button" onClick={() => sticker(x.pack, x.id)} aria-label={findSticker(x.pack, x.id)?.text || x.id} className="p-1 rounded-xl flex items-center justify-center hover:bg-green-soft active:scale-95 transition-[background-color,transform] duration-[var(--dur-fast)]"><StickerView pack={x.pack} id={x.id} small /></button></li>)}</ul></>}
            {STICKER_PACKS.map(p => <div key={p.id}>{head(t.packNames[p.id] ?? p.id)}{grid(p.id, p.items)}</div>)}
          </>
        ) : gifs && !gifs.configured ? (
          <div role="status" className="h-full flex flex-col items-center justify-center gap-3 text-center px-6">
            <span className="w-12 h-12 rounded-2xl bg-green-soft text-green flex items-center justify-center"><Icon name="image" className="w-6 h-6" /></span>
            <p className="text-body text-muted">{t.gifsNotSetUp}</p>
          </div>
        ) : (
          <div className="pt-2">
            <label className="flex items-center gap-2 h-10 px-3 mb-2 rounded-xl bg-paper border border-line focus-within:border-green">
              <Icon name="search" className="w-4 h-4 text-muted" />
              <input className="bare-input flex-1 bg-transparent text-body" value={q} placeholder={t.searchGifs} aria-label={t.searchGifs} onChange={e => setQ(e.target.value)} />
            </label>
            {/* Recently used: one short row that scrolls sideways, each GIF at its own shape and the same height. */}
            {!q && recentGifs.length > 0 && <>{head(t.recentlyUsed)}<ul className="flex gap-1 overflow-x-auto pb-1 mb-2">{recentGifs.slice(0, 20).map(g => (
              <li key={g.id} className="shrink-0">
                <button type="button" aria-label={g.title || 'GIF'} onClick={() => gif(g)} className="block h-24 overflow-hidden rounded-lg bg-line hover:opacity-90 transition-opacity duration-[var(--dur-instant)]"
                  style={{ aspectRatio: g.w && g.h ? `${Math.min(2.5, Math.max(0.4, g.w / g.h))}` : '1' }}>
                  <img alt="" loading="lazy" decoding="async" className="w-full h-full object-contain" src={`/api/gifs/${g.id}/preview`} />
                </button>
              </li>))}</ul>{head(t.gifsTrending ?? 'Trending')}</>}
            {gifs && (gifs.items.length ? gifGrid(gifs.items) : <p className="text-body text-muted p-2">{t.noResults}</p>)}
            {!gifs && <div className="flex gap-1" aria-hidden>{[0, 1].map(i => <div key={i} className="flex-1 flex flex-col gap-1">{[1.2, 0.8, 1].map((h, j) => <div key={j} className="rounded-lg bg-line animate-pulse" style={{ aspectRatio: `1 / ${i ? 1.8 - h : h}` }} />)}</div>)}</div>}
            <div ref={sentinel} className="h-px" />
            {more === 'busy' && <div className="flex justify-center py-3" role="status" aria-label={t.loading ?? '…'}><span className="w-5 h-5 rounded-full border-2 border-line border-t-green animate-spin" /></div>}
            <p className="text-caption text-muted mt-2 text-center" dir="ltr">{t.poweredByGiphy}</p>
          </div>
        )}
      </div>}
      {/* Emoji, GIF and stickers switch at the bottom, as three icons in one pill (WhatsApp Web). */}
      {!emojiOnly && <div className="shrink-0 flex justify-center py-2">
        <div role="tablist" aria-label={t.stickersAndGifs} className="inline-flex gap-1 p-1 rounded-full bg-[rgb(194_189_184/0.15)]">
          {(gifTab ? ['emoji', 'gifs', 'stickers'] as const : ['emoji', 'stickers'] as const).map(k => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} aria-label={k === 'emoji' ? t.emojiTab : k === 'stickers' ? t.stickersTab : t.gifsTab}
              title={k === 'emoji' ? t.emojiTab : k === 'stickers' ? t.stickersTab : t.gifsTab} onClick={() => setTab(k)}
              className={`h-8 w-11 rounded-full flex items-center justify-center text-meta font-bold transition-colors duration-[var(--dur-instant)] ${tab === k ? 'bg-[var(--color-menu,#fff)] text-ink elevated-1' : 'text-muted hover:text-ink'}`}>
              {k === 'emoji' ? <Icon name="smile" className="w-5 h-5" /> : k === 'stickers' ? <Icon name="sticker" className="w-5 h-5" /> : <span dir="ltr">GIF</span>}
            </button>
          ))}
        </div>
      </div>}
    </section>
  );
}

// ---- contact -----------------------------------------------------------------------------------

/** A contact in a bubble. "Message" opens the chat with that number if it is on Tamtim; "Save" hands the phone a contact file. */
export function ContactCard({ card, mine }: { card: Extract<Card, { type: 'contact' }>; mine: boolean }) {
  const { t } = useI18n();
  const [note, setNote] = useState('');
  async function message() {
    setNote('');
    try { const r = await api<{ id: number }>('/direct', { body: { phone: card.phones[0] } }); location.hash = `/circle/${r.id}`; }
    catch (e) { setNote(e instanceof ApiError && e.code === 'user_not_found' ? t.contactNotOnApp : t.errors[e instanceof ApiError ? e.code : 'generic'] ?? t.errors.generic); }
  }
  function save() {
    const url = URL.createObjectURL(new Blob([vcard(card.name, card.phones)], { type: 'text/vcard' }));
    const a = document.createElement('a'); a.href = url; a.download = `${card.name.replace(/[\\/:*?"<>|]/g, ' ').trim() || 'contact'}.vcf`;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000);
  }
  return (
    <div className="min-w-[13rem]" data-card="contact">
      <div className="flex items-center gap-2">
        <span aria-hidden className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${mine ? 'bg-current/15' : 'bg-green-soft text-green'}`}><Icon name="you" className="w-5 h-5" /></span>
        <span className="min-w-0"><b className="block truncate" dir="auto">{card.name}</b>
          {card.phones.map(p => <a key={p} href={`tel:${p.replace(/[^\d+]/g, '')}`} className="block text-body underline underline-offset-2" dir="ltr">{p}</a>)}</span>
      </div>
      <div className="mt-2 flex gap-2">
        {!mine && <button type="button" className="btn btn-ghost !py-1 flex-1 text-body" onClick={message}>{t.messageContact}</button>}
        <button type="button" className="btn btn-ghost !py-1 flex-1 text-body" onClick={save}>{t.saveContact}</button>
      </div>
      {note && <p role="status" className="text-preview mt-1 opacity-80">{note}</p>}
    </div>
  );
}
/** Choosing a contact to send: from the phone's address book where the browser can, or typed in. */
export function ContactSheet({ onClose, onSend }: { onClose: () => void; onSend: (name: string, phones: string[]) => void }) {
  const { t } = useI18n();
  const [name, setName] = useState('');
  const [phones, setPhones] = useState(['']);
  const canPick = typeof navigator !== 'undefined' && 'contacts' in navigator && 'ContactsManager' in window;
  async function pick() {
    try {
      const res: Array<{ name?: string[]; tel?: string[] }> = await (navigator as any).contacts.select(['name', 'tel'], { multiple: false });
      const c = res[0]; if (!c?.tel?.length) return;
      setName(c.name?.[0] ?? c.tel[0]); setPhones(c.tel.slice(0, 5));
    } catch { /* cancelled */ }
  }
  const clean = phones.map(p => p.trim()).filter(Boolean);
  const ok = name.trim().length > 0 && clean.length > 0 && clean.every(p => /^\+?[\d\s().-]{3,30}$/.test(p) && p.replace(/\D/g, '').length >= 3);
  return (
    <Dialog onClose={onClose} label={t.shareContact}>
      <SheetHead title={t.shareContact} onClose={onClose} />
      {canPick && <button type="button" className="btn btn-ghost w-full mt-3 inline-flex items-center justify-center gap-2" onClick={pick}><Icon name="phone" className="w-5 h-5" />{t.pickFromPhone}</button>}
      <form className="mt-3 flex flex-col gap-2" onSubmit={e => { e.preventDefault(); if (ok) onSend(name.trim(), clean); }}>
        <input className="field" value={name} maxLength={100} placeholder={t.contactName} aria-label={t.contactName} onChange={e => setName(e.target.value)} />
        {phones.map((p, i) => <input key={i} className="field" dir="ltr" inputMode="tel" value={p} maxLength={30} placeholder={t.contactPhone} aria-label={t.contactPhone} onChange={e => setPhones(list => list.map((x, j) => (j === i ? e.target.value : x)))} />)}
        {phones.length < 5 && <button type="button" className="text-body font-bold text-green self-start inline-flex items-center gap-1.5 py-1" onClick={() => setPhones(l => [...l, ''])}><Icon name="plus-circle" className="w-5 h-5" />{t.addAnotherPhone}</button>}
        <div className="mt-2 flex gap-2">
          <button className="btn flex-1" disabled={!ok}>{t.sendContact}</button>
          <button type="button" className="btn btn-ghost flex-1" onClick={onClose}>{t.cancel}</button>
        </div>
      </form>
    </Dialog>
  );
}

// ---- location ----------------------------------------------------------------------------------

/** A place in a bubble: a pin, the coordinates, and where to open it. No map picture is fetched from anyone. */
/**
 * A map around a point (WhatsApp shows one on every location): OpenStreetMap squares through our own server
 * (GET /api/map/z/x/y), laid side by side, with the pin in the middle.
 */
export function MapPicture({ lat, lng, width, height, zoom = 16 }: { lat: number; lng: number; width: number; height: number; zoom?: number }) {
  const world = 256 * 2 ** zoom, r = (lat * Math.PI) / 180;
  const cx = ((lng + 180) / 360) * world, cy = ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * world;
  const left = cx - width / 2, top = cy - height / 2, n = 2 ** zoom;
  const squares: Array<{ x: number; y: number; l: number; t: number }> = [];
  for (let ty = Math.floor(top / 256); ty <= Math.floor((top + height) / 256); ty++)
    for (let tx = Math.floor(left / 256); tx <= Math.floor((left + width) / 256); tx++)
      if (ty >= 0 && ty < n) squares.push({ x: ((tx % n) + n) % n, y: ty, l: tx * 256 - left, t: ty * 256 - top });
  return (
    <div className="relative overflow-hidden rounded-xl bg-current/10" style={{ width, height }} aria-hidden>
      {squares.map(q => <img key={`${q.x}-${q.y}`} src={`/api/map/${zoom}/${q.x}/${q.y}.png`} alt="" loading="lazy" draggable={false} className="absolute max-w-none" style={{ left: q.l, top: q.t, width: 256, height: 256 }} />)}
      <svg viewBox="0 0 24 24" className="absolute w-9 h-9" style={{ left: width / 2 - 18, top: height / 2 - 34 }} fill="#e5383b" stroke="#fff" strokeWidth="1.2"><path d="M12 2a7 7 0 0 0-7 7c0 5.2 7 13 7 13s7-7.8 7-13a7 7 0 0 0-7-7Zm0 9.5A2.5 2.5 0 1 1 12 6.5a2.5 2.5 0 0 1 0 5Z" /></svg>
      <span className="absolute right-1 bottom-0.5 text-[9px] leading-tight px-1 rounded bg-white/70 text-[#333]">© OpenStreetMap</span>
    </div>
  );
}

export function LocationCard({ card, mine }: { card: Extract<Card, { type: 'location' }>; mine: boolean }) {
  const { t } = useI18n();
  const links = mapLinks(card.lat, card.lng);
  return (
    <div className="min-w-[13rem]" data-card="location">
      <a href={links.google} {...OUT} className="block mb-2" aria-label={card.label || t.locationWord}><MapPicture lat={card.lat} lng={card.lng} width={256} height={140} /></a>
      <div className={`rounded-xl px-3 py-3 flex items-center gap-3 ${mine ? 'bg-current/10' : 'bg-green-soft'}`}>
        <span aria-hidden className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${mine ? 'bg-current/15' : 'bg-card text-green'}`}><Icon name="location" className="w-5 h-5" /></span>
        <span className="min-w-0">
          <b className="block truncate" dir="auto">{card.label || t.locationWord}</b>
          <span className="block text-preview opacity-80 tabular-nums" dir="ltr">{card.lat.toFixed(5)}, {card.lng.toFixed(5)}</span>
          {card.accuracy !== null && <span className="block text-caption opacity-70">{fill(t.locationAccuracy, { m: card.accuracy })}</span>}
        </span>
      </div>
      <div className="mt-2 flex gap-2">
        <a className="btn btn-ghost !py-1 !px-2 flex-1 text-body text-center whitespace-nowrap min-w-0" href={links.google} {...OUT}>{t.openGoogleMaps}</a>
        <a className="btn btn-ghost !py-1 !px-2 flex-1 text-body text-center whitespace-nowrap min-w-0" href={links.apple} {...OUT}>{t.openAppleMaps}</a>
      </div>
    </div>
  );
}
/**
 * A live location in a bubble: the latest point, when it arrived, and until when it runs. The person sharing it
 * sees a Stop button for as long as this device is the one sharing. There is no trail to draw, by design.
 */
export function LiveCard({ card, mine, mid, onChanged }: { card: Extract<Card, { type: 'live' }>; mine: boolean; mid: number; onChanged?: () => void }) {
  const { t, lang } = useI18n();
  const [stopping, setStopping] = useState(false);
  const [, redraw] = useState(0);
  useEffect(() => onShareChange(() => redraw(n => n + 1)), []);   // the watcher may stop a share on its own
  const links = mapLinks(card.lat, card.lng);
  const until = Date.parse(card.until);
  const over = card.ended || !(until > Date.now());
  const time = (iso: string) => { const d = new Date(iso); return isNaN(+d) ? '' : d.toLocaleTimeString(intlLocale(lang), { hour: '2-digit', minute: '2-digit' }); };
  return (
    <div className="min-w-[13rem]" data-card="live">
      <div className={`rounded-xl px-3 py-3 flex items-center gap-3 ${mine ? 'bg-current/10' : 'bg-green-soft'}`}>
        <span aria-hidden className={`relative w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${mine ? 'bg-current/15' : 'bg-card text-green'}`}>
          <Icon name="location" className="w-5 h-5" />
          {!over && <span className="absolute -top-0.5 -end-0.5 w-2.5 h-2.5 rounded-full bg-danger animate-pulse" />}
        </span>
        <span className="min-w-0">
          <b className="block truncate">{t.liveWord}</b>
          <span className="block text-preview opacity-80">{over ? t.liveEnded : fill(t.liveUntil, { time: time(card.until) })}</span>
          <span className="block text-caption opacity-70 tabular-nums" dir="ltr">{card.lat.toFixed(5)}, {card.lng.toFixed(5)}</span>
          {card.at && <span className="block text-caption opacity-70">{fill(t.liveUpdated, { time: time(card.at) })}</span>}
        </span>
      </div>
      <div className="mt-2 flex gap-2">
        <a className="btn btn-ghost !py-1 !px-2 flex-1 text-body text-center whitespace-nowrap min-w-0" href={links.google} {...OUT}>{t.openGoogleMaps}</a>
        <a className="btn btn-ghost !py-1 !px-2 flex-1 text-body text-center whitespace-nowrap min-w-0" href={links.apple} {...OUT}>{t.openAppleMaps}</a>
      </div>
      {mine && !over && isSharing(mid) && (
        <button type="button" disabled={stopping} className="btn btn-ghost !py-1 w-full mt-2 text-body text-danger"
          onClick={() => { setStopping(true); stopSharing(mid).then(() => onChanged?.()).finally(() => setStopping(false)); }}>{t.liveStop}</button>
      )}
    </div>
  );
}

type Fix = { lat: number; lng: number; accuracy: number };
/**
 * Sending where I am now. The device is asked for its best reading and keeps listening for a better one while the sheet is open;
 * the person sees the accuracy and sends when it is good. If permission is refused, the sheet says exactly what to do.
 */
/** A row of the location sheet: a round icon, a name and a line under it (WhatsApp's list). */
function PlaceRow({ icon, title, line, meta, onClick, green }: { icon: 'location'; title: string; line: string; meta?: string; onClick: () => void; green?: boolean }) {
  return (
    <button type="button" onClick={onClick} className="w-full flex items-center gap-3 px-1 py-2 rounded-xl text-start hover:bg-current/5 focus-visible:bg-current/5">
      <span aria-hidden className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 bg-green-soft ${green ? 'text-green' : 'text-muted'}`}><Icon name={icon} className="w-5 h-5" /></span>
      <span className="min-w-0 flex-1"><b className="block truncate font-medium" dir="auto">{title}</b>{(!!line || !!meta) && <span className="flex gap-1.5 text-preview text-muted">{!!line && <span className="truncate" dir="auto">{line}</span>}{!!meta && <span className="shrink-0 tabular-nums" dir="ltr">{line ? '· ' : ''}{meta}</span>}</span>}</span>
    </button>
  );
}

export function LocationSheet({ onClose, onSend, onSendLive }: { onClose: () => void; onSend: (fix: { lat: number; lng: number; accuracy: number | null }, label: string) => void; onSendLive?: (fix: Fix, minutes: number) => void }) {
  const { t } = useI18n();
  const [fix, setFix] = useState<Fix | null>(null);
  const [problem, setProblem] = useState<'denied' | 'unavailable' | 'unsupported' | null>(null);
  const [label, setLabel] = useState('');
  const [round, setRound] = useState(0);
  const best = useRef<Fix | null>(null);
  // The map is as wide as the sheet.
  const box = useRef<HTMLDivElement | null>(null);
  const [wide, setWide] = useState(0);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWide(Math.round(el.clientWidth)));
    ro.observe(el); setWide(Math.round(el.clientWidth));
    return () => ro.disconnect();
  }, [fix !== null]);   // eslint-disable-line react-hooks/exhaustive-deps
  // The places around, asked once the first reading is in, and again only after a move.
  const [places, setPlaces] = useState<Array<{ name: string; kind: string; address: string; lat: number; lng: number; distance: number }> | null>(null);
  const askedAt = useRef<Fix | null>(null);
  useEffect(() => {
    if (!fix) return;
    const a = askedAt.current;
    if (a && Math.abs(a.lat - fix.lat) < 0.001 && Math.abs(a.lng - fix.lng) < 0.001) return;
    askedAt.current = fix;
    api<{ places: NonNullable<typeof places> }>(`/places?lat=${fix.lat.toFixed(5)}&lng=${fix.lng.toFixed(5)}`)
      .then(r => setPlaces(r.places)).catch(() => setPlaces(cur => cur ?? []));
  }, [fix]);
  useEffect(() => {
    if (!('geolocation' in navigator) || !window.isSecureContext) { setProblem('unsupported'); return; }
    setProblem(null); setFix(null); best.current = null;
    const id = navigator.geolocation.watchPosition(
      p => { const f = { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }; if (!best.current || f.accuracy <= best.current.accuracy) { best.current = f; setFix(f); } },
      e => { if (!best.current) setProblem(e.code === e.PERMISSION_DENIED ? 'denied' : 'unavailable'); },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 20_000 });
    return () => navigator.geolocation.clearWatch(id);
  }, [round]);
  return (
    <Dialog onClose={onClose} label={t.shareLocation}>
      <SheetHead title={t.shareLocation} onClose={onClose} />
      {problem ? (
        <>
          <p role="alert" className="mt-3 text-body text-danger flex items-start gap-2"><Icon name="alert" className="w-5 h-5 shrink-0" /><span>{problem === 'denied' ? t.locationDenied : problem === 'unavailable' ? t.locationUnavailable : t.locationUnsupported}</span></p>
          <div className="mt-4 flex gap-2">
            {problem !== 'unsupported' && <button type="button" className="btn flex-1" onClick={() => setRound(n => n + 1)}>{t.tryAgain}</button>}
            <button type="button" className="btn btn-ghost flex-1" onClick={onClose}>{t.cancel}</button>
          </div>
        </>
      ) : !fix ? (
        <>
          <p role="status" className="mt-3 text-body text-muted flex items-center gap-2"><Spinner />{t.locating}</p>
          <button type="button" className="btn btn-ghost w-full mt-4" onClick={onClose}>{t.cancel}</button>
        </>
      ) : (
        <>
          {/* As in WhatsApp: the map with you on it, then Send your current location, then the places around. */}
          <div ref={box} className="mt-3">{wide > 0 && <MapPicture lat={fix.lat} lng={fix.lng} width={wide} height={180} />}</div>
          <PlaceRow icon="location" green title={t.sendCurrentLocation} line={`${fill(t.locationAccuracy, { m: Math.round(fix.accuracy) })}${fix.accuracy > 50 ? ` · ${t.improvingAccuracy}` : ''}`}
            onClick={() => onSend(fix, label.trim())} />
          {onSendLive && (
            <div className="mt-4 pt-3 border-t border-line">
              <p className="text-body font-bold flex items-center gap-2"><Icon name="location" className="w-4 h-4 text-green" />{t.liveFor}</p>
              <div className="mt-2 flex gap-2">
                {[15, 60, 480].map((m, i) => (
                  <button key={m} type="button" className="btn btn-ghost flex-1 !py-1 text-body" onClick={() => onSendLive(fix, m)}>{t.liveMins[i]}</button>
                ))}
              </div>
              <p className="text-preview text-muted mt-2">{t.liveNote}</p>
            </div>
          )}
          <p className="mt-4 text-preview font-semibold text-muted">{t.nearbyPlaces}</p>
          {places === null ? <p className="mt-2"><Spinner /></p> : places.length === 0 ? <p className="mt-1 text-body text-muted">{t.noNearbyPlaces}</p> : (
            <div className="mt-1 max-h-72 overflow-y-auto -mx-1">
              {places.map(pl => (
                <PlaceRow key={`${pl.name}-${pl.lat}`} icon="location" title={pl.name}
                  line={pl.address || pl.kind} meta={pl.distance < 1000 ? `${pl.distance} m` : `${(pl.distance / 1000).toFixed(1)} km`}
                  onClick={() => onSend({ lat: pl.lat, lng: pl.lng, accuracy: null }, pl.name)} />
              ))}
            </div>
          )}
          <p className="text-preview text-muted mt-3">{t.locationPrivacyNote}</p>
        </>
      )}
    </Dialog>
  );
}
