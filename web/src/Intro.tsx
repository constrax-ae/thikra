import { useEffect, useRef, useState } from 'react';
import { INTRO_COLORS, INTRO_PIECES, INTRO_TAGLINE, INTRO_VIEW, introMotions, introTiming, type IntroShape } from '../../core/brand-intro';

/**
 * The opening of the app: the pieces of the logo fly in and settle, Arabic name over the English one, then the line under it.
 * It plays once each time the app is opened (not on every reload of the same tab), a tap or a key skips it, and it never plays for
 * someone who asked their device for less motion, or in an automated browser (a test must not wait behind it).
 */

const SEEN = 'tamtim_intro_seen';

function shouldPlay(): boolean {
  try {
    if (navigator.webdriver) return false;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
    if (sessionStorage.getItem(SEEN)) return false;
    sessionStorage.setItem(SEEN, '1');
  } catch { /* storage blocked: just play it */ }
  return true;
}

function isDark(): boolean {
  const t = document.documentElement.getAttribute('data-theme');
  return t === 'dark' || (t !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
}

function Shape({ s, c }: { s: IntroShape; c: { g: string; a: string } }) {
  if (s.t === 'circle') return <circle cx={s.cx} cy={s.cy} r={s.r} fill={c.a} />;
  if (s.t === 'smile') return <path d={s.d} fill="none" stroke={c.a} strokeWidth={s.w} strokeLinecap="round" />;
  const col = c[s.fill];
  return <path d={s.d} fill={col} stroke={col} strokeWidth={s.w} strokeLinejoin="round" fillRule="evenodd" mask={s.mask ? `url(#tti-${s.mask.id})` : undefined} />;
}

export function Intro() {
  const [on] = useState(shouldPlay);
  const [leaving, setLeaving] = useState(false);
  const [gone, setGone] = useState(false);
  const pieces = useRef<(SVGGElement | null)[]>([]);
  const tag = useRef<HTMLDivElement>(null);
  const dark = on && isDark();
  const c = INTRO_COLORS[dark ? 'dark' : 'light'];

  const finish = () => setLeaving(true);
  useEffect(() => {
    if (!on) return;
    const m = introMotions(), t = introTiming();
    pieces.current.forEach((el, i) => {
      if (!el) return;
      const k = m[i];
      el.style.transformBox = 'fill-box';
      el.style.transformOrigin = 'center';
      el.animate([
        { transform: `translate(${k.dx}px, ${k.dy}px) rotate(${k.rot}deg) scale(${k.scale})`, opacity: 0 },
        { opacity: 1, offset: 0.25 },
        { transform: 'none', opacity: 1 },
      ], { duration: k.dur, delay: k.delay, easing: 'cubic-bezier(.2,1.15,.35,1)', fill: 'both' });
    });
    tag.current?.animate([{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], { duration: t.tagMs, delay: t.tagAt, easing: 'ease-out', fill: 'both' });
    const end = window.setTimeout(finish, t.endAt);
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') finish(); };
    window.addEventListener('keydown', key);
    return () => { window.clearTimeout(end); window.removeEventListener('keydown', key); };
  }, [on]);
  useEffect(() => {
    if (!leaving) return;
    const id = window.setTimeout(() => setGone(true), 400);
    return () => window.clearTimeout(id);
  }, [leaving]);

  if (!on || gone) return null;
  const masks = INTRO_PIECES.flatMap(p => p.shapes.flatMap(s => (s.t === 'path' && s.mask ? [s.mask] : [])));
  return (
    <div aria-hidden="true" onClick={finish}
      style={{ position: 'fixed', inset: 0, zIndex: 9999, background: c.paper, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 22,
        opacity: leaving ? 0 : 1, transition: 'opacity .4s ease', cursor: 'pointer' }}>
      <svg viewBox={`${INTRO_VIEW.x} ${INTRO_VIEW.y} ${INTRO_VIEW.w} ${INTRO_VIEW.h}`} style={{ width: 'min(78vw, 340px)', height: 'auto', overflow: 'visible' }}>
        <defs>
          {masks.map(m => (
            <mask key={m.id} id={`tti-${m.id}`} maskUnits="userSpaceOnUse" x={m.x} y={m.y} width={m.w} height={m.h}>
              <rect x={m.x} y={m.y} width={m.w} height={m.h} fill="#fff" />
              <path d={m.hd} fill="#000" fillRule="evenodd" />
            </mask>
          ))}
        </defs>
        {INTRO_PIECES.map((p, i) => (
          <g key={i} ref={el => { pieces.current[i] = el; }} style={{ opacity: 0 }}>
            {p.xf ? <g transform={p.xf}>{p.shapes.map((s, j) => <Shape key={j} s={s} c={c} />)}</g> : p.shapes.map((s, j) => <Shape key={j} s={s} c={c} />)}
          </g>
        ))}
      </svg>
      <div ref={tag} style={{ textAlign: 'center', color: c.tag, opacity: 0 }}>
        <div dir="rtl" style={{ fontSize: 16, fontWeight: 500 }}>{INTRO_TAGLINE.ar}</div>
        <div style={{ fontSize: 12, marginTop: 5 }}>{INTRO_TAGLINE.en}</div>
      </div>
    </div>
  );
}
