import { useMemo, useState } from 'react';
import { LANG_INFO, SUPPORTED, intlLocale, useI18n, type Lang } from './i18n';
import { flagEmoji } from '../../core/phone';
import { Dialog } from './Dialog';
import { Icon } from './icons';

/** The language list (each in its own language). Picking one is remembered on this device;
 *  `onPick` lets a signed-in screen also save it on the account.
 *
 *  This used to be a bare <select>, which renders as an unstyled operating-system dropdown:
 *  the one control on the sign-in screen that did not belong to the app. It is now a normal
 *  control that opens the same searchable sheet pattern the country picker uses, so with
 *  21 languages the list is actually navigable. */
/** The flag shown beside each language: the country most of its speakers in the Gulf come from, or its home. */
const LANG_FLAG: Record<Lang, string> = {
  ar: 'SA', en: 'GB', ur: 'PK', hi: 'IN', tl: 'PH', fr: 'FR', ml: 'IN', bn: 'BD', fa: 'IR', tr: 'TR', es: 'ES', ru: 'RU',
  zh: 'CN', de: 'DE', it: 'IT', pt: 'PT', nl: 'NL', pl: 'PL', uk: 'UA', el: 'GR', sv: 'SE',
};
const flagOf = (l: Lang) => flagEmoji(LANG_FLAG[l] ?? 'UN');

export function LangPicker({ onPick, className = '' }: { onPick?: (l: Lang) => void; className?: string }) {
  const { t, lang, setLang } = useI18n();
  const [open, setOpen] = useState(false);

  const choose = (l: Lang) => { setLang(l); onPick?.(l); setOpen(false); };

  return (
    <>
      <button type="button" aria-label={t.languageTitle} aria-haspopup="dialog" onClick={() => setOpen(true)}
        className={`field w-auto! h-10! px-3.5! inline-flex items-center gap-2 cursor-pointer ${className}`}>
        <span aria-hidden className="text-[1.15rem] leading-none">{flagOf(lang)}</span>
        <span className="font-medium">{LANG_INFO[lang].name}</span>
        <span aria-hidden className="text-muted text-preview">▾</span>
      </button>
      {open && <LangSheet current={lang} onPick={choose} onClose={() => setOpen(false)} />}
    </>
  );
}

function LangSheet({ current, onPick, onClose }: { current: Lang; onPick: (l: Lang) => void; onClose: () => void }) {
  const { t, lang } = useI18n();
  const [q, setQ] = useState('');
  // Each language's name in the language the screen is in now, under its own name: "Français / French".
  const local = useMemo(() => { try { return new Intl.DisplayNames([intlLocale(lang)], { type: 'language' }); } catch { return null; } }, [lang]);
  const localName = (l: Lang) => { const n = local?.of(l === 'tl' ? 'fil' : l); return n && n !== LANG_INFO[l].name ? n : ''; };
  // The current language first, then the two originals (Arabic and English), then the rest:
  // the machine-translated packs are the long tail and should not bury the originals.
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = needle ? SUPPORTED.filter(l => LANG_INFO[l].name.toLowerCase().includes(needle) || localName(l).toLowerCase().includes(needle) || l.includes(needle)) : SUPPORTED;
    const rank = (l: Lang) => (l === current ? 0 : LANG_INFO[l].machine ? 2 : 1);
    return [...list].sort((a, b) => rank(a) - rank(b));
  }, [q, current, local]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <Dialog onClose={onClose} label={t.languageTitle}>
      <h2 className="text-title font-bold mb-3">{t.languageTitle}</h2>
      <div className="relative mb-3">
        <Icon name="search" className="w-4 h-4 text-muted absolute start-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input className="w-full h-11 rounded-xl bg-[var(--color-input)] ps-10 pe-3 text-body text-ink border-[1.5px] border-transparent focus:outline-none focus:border-green focus:bg-card"
          autoFocus type="search" placeholder={t.searchLanguage} value={q} onChange={e => setQ(e.target.value)} />
      </div>
      <ul className="max-h-[22rem] overflow-y-auto -mx-2 px-1 space-y-0.5" role="listbox" aria-label={t.languageTitle}>
        {shown.length === 0 && <li className="p-3 text-center text-muted">{t.noResults}</li>}
        {shown.map(l => {
          const on = l === current; const sub = localName(l);
          return (
            <li key={l} role="option" aria-selected={on}>
              {/* <bdi> renders each name in its own script without letting an RTL name right-align its row. */}
              <button className={`w-full flex items-center gap-3 px-2.5 py-2 rounded-xl text-start transition-colors duration-[var(--dur-fast)] ${on ? 'bg-green-soft' : 'hover:bg-paper'}`}
                onClick={() => onPick(l)}>
                <span aria-hidden className="w-10 h-10 shrink-0 rounded-full bg-paper ring-1 ring-line flex items-center justify-center text-[1.4rem] leading-none">{flagOf(l)}</span>
                <span className="flex-1 min-w-0">
                  <span className="block truncate text-body font-medium text-ink"><bdi>{LANG_INFO[l].name}</bdi></span>
                  {sub && <span className="block truncate text-preview text-muted">{sub}</span>}
                </span>
                {on && <span className="w-6 h-6 shrink-0 rounded-full bg-green text-white flex items-center justify-center"><Icon name="check" className="w-3.5 h-3.5" /></span>}
              </button>
            </li>
          );
        })}
      </ul>
    </Dialog>
  );
}

/** For a machine-translated language: the original (Arabic or English) is the legal text and prevails, and the translation is automatic. Nothing for Arabic and English. */
export function MachineNote({ className = '' }: { className?: string }) {
  const { t, machine } = useI18n();
  if (!machine) return null;
  return <p role="note" className={`text-preview text-muted rounded-lg bg-card border border-line p-2 ${className}`}>{t.legalNote}</p>;
}
