import { useId, type ReactNode } from 'react';

// The nine stickers of the "tamtim" pack, drawn in code: the Tamtim bubble face, a small prop above it and the words below, with one
// indigo outline round everything (like a die-cut sticker) so they read on any chat wallpaper. Transparent, nothing is fetched.
// The words use the page's own font. For a look that never depends on the device font, turn the letters into paths once the wording is final.

const AMBER = '#FFB86B', CREAM = '#FFF4E4', INDIGO = '#2B2A5C', ROSE = '#E8556D', PINK = '#F5A3B5';
const BUBBLE = 'M512 212 C700 212 812 320 812 450 C812 580 700 690 512 690 C468 690 428 683 392 669 L288 764 Q262 786 266 750 L278 650 C230 600 212 530 212 450 C212 320 324 212 512 212 Z';

const Heart = ({ x, y, s, fill }: { x: number; y: number; s: number; fill: string }) =>
  <path transform={`translate(${x} ${y}) scale(${s})`} d="M0 14 C-22 -2 -26 -16 -18 -25 C-11 -32 -2 -28 0 -21 C2 -28 11 -32 18 -25 C26 -16 22 -2 0 14Z" fill={fill} />;
const Star = ({ x, y, r, fill }: { x: number; y: number; r: number; fill: string }) =>
  <path d={`M${x} ${y - r} L${x + r * .28} ${y - r * .28} L${x + r} ${y} L${x + r * .28} ${y + r * .28} L${x} ${y + r} L${x - r * .28} ${y + r * .28} L${x - r} ${y} L${x - r * .28} ${y - r * .28}Z`} fill={fill} />;

const EyesOpen = () => <><circle cx="420" cy="420" r="42" fill={AMBER} /><circle cx="604" cy="420" r="42" fill={AMBER} /></>;
const EyesSleep = () => <path d="M378 420 Q420 465 462 420 M562 420 Q604 465 646 420" fill="none" stroke={INDIGO} strokeWidth="30" strokeLinecap="round" />;
const Face = ({ sleepy }: { sleepy?: boolean }) => (
  <>
    <path d={BUBBLE} fill={CREAM} />
    {sleepy ? <EyesSleep /> : <EyesOpen />}
    <circle cx="352" cy="515" r="36" fill={PINK} opacity=".9" /><circle cx="672" cy="515" r="36" fill={PINK} opacity=".9" />
    <path d="M410 525 Q512 620 614 525" fill="none" stroke={INDIGO} strokeWidth="38" strokeLinecap="round" />
  </>
);

const Hand = () => (
  <g transform="translate(142 108) rotate(-20) scale(1.15)" fill={CREAM}>
    <rect x="-17" y="-6" width="34" height="34" rx="14" />
    <rect x="-17" y="-34" width="8" height="34" rx="4" transform="rotate(-10 -13 0)" />
    <rect x="-8" y="-42" width="8" height="42" rx="4" transform="rotate(-3 -4 0)" />
    <rect x="1" y="-41" width="8" height="42" rx="4" transform="rotate(4 5 0)" />
    <rect x="10" y="-33" width="8" height="34" rx="4" transform="rotate(12 14 0)" />
    <rect x="-30" y="2" width="9" height="26" rx="4.5" transform="rotate(-55 -24 10)" />
  </g>
);
const Lantern = ({ x }: { x: number }) => (
  <><line x1={x} y1="14" x2={x} y2="42" stroke={CREAM} strokeWidth="4" /><rect x={x - 12} y="42" width="24" height="40" rx="10" fill={AMBER} /><rect x={x - 8} y="38" width="16" height="8" rx="3" fill={CREAM} /></>
);

interface Art { text: string; sleepy?: boolean; tilt?: number; fs?: number; prop: (uid: string) => ReactNode }
const ART: Record<string, Art> = {
  sabah: { text: 'صباح الخير', prop: () => <>
    <circle cx="200" cy="74" r="22" fill={AMBER} />
    {Array.from({ length: 8 }, (_, i) => { const a = i * Math.PI / 4; return <line key={i} x1={200 + Math.cos(a) * 32} y1={74 + Math.sin(a) * 32} x2={200 + Math.cos(a) * 43} y2={74 + Math.sin(a) * 43} stroke={AMBER} strokeWidth="6" strokeLinecap="round" />; })}</> },
  mabrook: { text: 'مبروك', prop: () => <>
    <path d="M168 108 L184 62 L212 90Z" fill={AMBER} />
    <path d="M225 60 L240 44 M238 82 L262 78 M222 40 L224 26 M150 70 L134 62" stroke={ROSE} strokeWidth="6" strokeLinecap="round" fill="none" />
    <circle cx="252" cy="52" r="5" fill={CREAM} /><circle cx="140" cy="92" r="5" fill={AMBER} /><circle cx="262" cy="104" r="5" fill={ROSE} /></> },
  shukran: { text: 'شكراً', prop: () => <><Heart x={200} y={82} s={1.5} fill={AMBER} /><Heart x={150} y={96} s={.8} fill={AMBER} /><Heart x={250} y={96} s={.8} fill={AMBER} /><Star x={236} y={40} r={9} fill={CREAM} /></> },
  wahashtoni: { text: 'وحشتوني', prop: () => <><Heart x={200} y={78} s={1.4} fill={ROSE} /><Heart x={152} y={100} s={.8} fill={ROSE} /><Heart x={250} y={94} s={.9} fill={ROSE} /></> },
  yalla: { text: 'يلا', tilt: -8, prop: () => <path d="M44 190 H112 M30 226 H104 M44 262 H112" stroke={AMBER} strokeWidth="9" strokeLinecap="round" /> },
  tosbah: { text: 'تصبحون على خير', sleepy: true, fs: 42, prop: uid => <>
    <mask id={`moon-${uid}`}><rect width="400" height="400" fill="#fff" /><circle cx="218" cy="66" r="27" fill="#000" /></mask>
    <circle cx="200" cy="78" r="30" fill={AMBER} mask={`url(#moon-${uid})`} /><Star x={262} y={52} r={10} fill={AMBER} /><Star x={150} y={70} r={7} fill={CREAM} /><Star x={268} y={96} r={6} fill={CREAM} /></> },
  hamdulillah: { text: 'الحمد لله', prop: () => <>
    <Hand /><g transform="translate(400 0) scale(-1 1)"><Hand /></g>
    <Star x={200} y={46} r={17} fill={AMBER} /><Star x={200} y={86} r={5} fill={CREAM} /><Star x={176} y={24} r={6} fill={CREAM} /><Star x={224} y={24} r={6} fill={CREAM} /></> },
  jumaa: { text: 'جمعة مباركة', fs: 48, prop: () => <>
    <path d="M160 112 H240 V100 Q240 64 200 64 Q160 64 160 100Z" fill={AMBER} /><line x1="200" y1="64" x2="200" y2="40" stroke={AMBER} strokeWidth="5" strokeLinecap="round" /><circle cx="200" cy="34" r="6" fill={CREAM} />
    <rect x="142" y="72" width="11" height="40" rx="5" fill={AMBER} /><rect x="247" y="72" width="11" height="40" rx="5" fill={AMBER} /><circle cx="147" cy="66" r="6" fill={CREAM} /><circle cx="253" cy="66" r="6" fill={CREAM} /></> },
  eid: { text: 'عيد مبارك', prop: () => <><Lantern x={140} /><Lantern x={260} /><Star x={200} y={62} r={16} fill={AMBER} /><Star x={184} y={100} r={6} fill={CREAM} /><Star x={218} y={100} r={6} fill={CREAM} /></> },
};

export const hasArt = (id: string) => id in ART;

/** One sticker of the Tamtim pack. Same `{ pack, id }` as every sticker; the picture is drawn here. */
export function StickerArt({ id, className }: { id: string; className?: string }) {
  const uid = useId().replace(/:/g, '');
  const a = ART[id];
  if (!a) return null;
  const fid = `o-${uid}`;
  return (
    <svg viewBox="0 0 400 400" role="img" aria-label={a.text} data-sticker={`tamtim/${id}`} className={className}>
      <defs>
        <filter id={fid} filterUnits="userSpaceOnUse" x="0" y="0" width="400" height="400">
          <feMorphology in="SourceAlpha" operator="dilate" radius="5" result="d" />
          <feFlood floodColor={INDIGO} />
          <feComposite in2="d" operator="in" result="o" />
          <feMerge><feMergeNode in="o" /><feMergeNode in="SourceGraphic" /></feMerge>
        </filter>
      </defs>
      <g filter={`url(#${fid})`}>
        {a.prop(uid)}
        <g transform={`translate(104 126) scale(.32) translate(-212 -212)${a.tilt ? ` rotate(${a.tilt} 200 215)` : ''}`}><Face sleepy={a.sleepy} /></g>
        <text x="200" y="372" textAnchor="middle" fontFamily="inherit" fontSize={a.fs ?? 50} fontWeight="700" fill={CREAM}>{a.text}</text>
      </g>
    </svg>
  );
}
