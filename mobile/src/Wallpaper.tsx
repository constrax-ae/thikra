// Chat wallpapers, the web's own (web/src/styles.css .wall-*): the same tiles and colour washes, drawn with SVG so a
// chat looks the same on the phone and the web. A wallpaper is this person's choice per chat and only they see it.
import { Image, StyleSheet, View } from 'react-native';
import { SvgAst, parse } from 'react-native-svg';
import { useIsDark, usePalette } from './theme';
import { mediaSource } from './api';

export const WALL_NAMES = ['none', 'dots', 'dusk', 'dunes', 'forest', 'rose'] as const;
export const WALL_COLOURS = ['#f6efe4', '#e3efe8', '#e4ebf5', '#f4e6ee', '#ece6f5', '#fbf1c7', '#d9e3dc', '#e9e9e9'];

type Tile = { w: number; h: number; inner: string; grad: [number, string, string] | null };
const TILES: Record<string, Tile> = {
  "dots": {
    "w": 24,
    "h": 24,
    "inner": "<circle cx='3' cy='3' r='1.6' fill='#9a9a9a' fill-opacity='.45'/>",
    "grad": null
  },
  "dusk": {
    "w": 140,
    "h": 140,
    "inner": "<g fill='none' stroke='#b9a8ff' stroke-opacity='.5' stroke-width='1.4' stroke-linecap='round'><path d='M20 20v8M16 24h8M100 50v6M97 53h6M60 105v10M55 110h10M120 118v6M117 121h6'/><circle cx='70' cy='30' r='1.5' fill='#b9a8ff'/><circle cx='30' cy='80' r='1.2' fill='#b9a8ff'/><circle cx='110' cy='95' r='1.5' fill='#b9a8ff'/></g>",
    "grad": [
      180,
      "rgba(110,80,190,0.34)",
      "rgba(30,50,120,0.26)"
    ]
  },
  "dunes": {
    "w": 160,
    "h": 60,
    "inner": "<g fill='none' stroke='#d9a441' stroke-opacity='.55' stroke-width='1.6'><path d='M0 40c20-18 40-18 60 0s40 18 60 0 30-14 40-8'/><path d='M0 56c20-18 40-18 60 0s40 18 60 0 30-14 40-8' stroke-opacity='.3'/></g>",
    "grad": [
      160,
      "rgba(217,164,65,0.34)",
      "rgba(150,90,40,0.2)"
    ]
  },
  "forest": {
    "w": 56,
    "h": 56,
    "inner": "<g fill='none' stroke='#4fae7e' stroke-opacity='.55' stroke-width='1.5' stroke-linejoin='round'><path d='M14 30l7-12 7 12zM14 38l7-12 7 12zM21 38v7'/><path d='M40 18l5-8 5 8zM40 24l5-8 5 8zM45 24v5' stroke-opacity='.35'/></g>",
    "grad": [
      160,
      "rgba(50,150,100,0.34)",
      "rgba(20,80,60,0.2)"
    ]
  },
  "rose": {
    "w": 72,
    "h": 72,
    "inner": "<g fill='none' stroke='#e77fa0' stroke-opacity='.55' stroke-width='1.5'><circle cx='20' cy='20' r='4'/><circle cx='20' cy='11' r='4'/><circle cx='29' cy='20' r='4'/><circle cx='20' cy='29' r='4'/><circle cx='11' cy='20' r='4'/><circle cx='54' cy='52' r='3' stroke-opacity='.35'/><circle cx='54' cy='46' r='3' stroke-opacity='.35'/><circle cx='60' cy='52' r='3' stroke-opacity='.35'/><circle cx='54' cy='58' r='3' stroke-opacity='.35'/><circle cx='48' cy='52' r='3' stroke-opacity='.35'/></g>",
    "grad": [
      160,
      "rgba(220,100,140,0.32)",
      "rgba(130,50,90,0.2)"
    ]
  }
};

/** Each wallpaper's drawing, read from its SVG text once and kept: reading it on every chat opening cost the slow phones a
 *  noticeable part of the opening. */
const parsed = new Map<string, ReturnType<typeof parse>>();
function ast(src: string) {
  let a = parsed.get(src);
  if (a === undefined) { a = parse(src); parsed.set(src, a); }
  return a;
}

/** A gradient stop from a CSS rgba(): react-native-svg wants the colour and its opacity apart. */
function stop(offset: number, rgba: string): string {
  const m = /rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)/.exec(rgba);
  return m ? `<stop offset="${offset}" stop-color="rgb(${m[1]},${m[2]},${m[3]})" stop-opacity="${m[4]}"/>` : `<stop offset="${offset}" stop-color="${rgba}"/>`;
}

/** The whole wallpaper as one SVG: the wash, then the tile repeated (an SVG pattern, as CSS repeats a background). */
function xml(t: Tile): string {
  const g = t.grad
    ? `<defs><linearGradient id="g" gradientTransform="rotate(${t.grad[0] - 90} .5 .5)">${stop(0, t.grad[1])}${stop(1, t.grad[2])}</linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/>`
    : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="100%">${g}<defs><pattern id="p" width="${t.w}" height="${t.h}" patternUnits="userSpaceOnUse">${t.inner}</pattern></defs><rect width="100%" height="100%" fill="url(#p)"/></svg>`;
}

/** The app's own wall when nothing is chosen: the logo's world. Little speech bubbles, smiles and the dots of the
 *  wordmark, scattered on a large tile so the repeat is not noticed, in the theme's quiet wall colour. */
const brandTile = (ink: string): Tile => ({ w: 180, h: 180, grad: null, inner:
  `<g fill='none' stroke='${ink}' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'>` +
  "<path d='M30 22a14 14 0 1 1 6 22l-9 3 3-8a14 14 0 0 1 0-17z'/><path d='M27 33q6 6 12 0'/>" +
  "<path d='M128 104a11 11 0 1 1 5 17l-7 2 2-6a11 11 0 0 1 0-13z'/>" +
  "<path d='M70 140c10-8 20-8 30 0s20 8 30 0'/><path d='M110 30c8 6 16 6 24 0'/></g>" +
  `<g fill='${ink}'><circle cx='26' cy='30' r='1.6'/><circle cx='34' cy='30' r='1.6'/>` +
  "<circle cx='92' cy='70' r='2.2'/><circle cx='100' cy='70' r='2.2'/><circle cx='160' cy='150' r='1.8'/><circle cx='150' cy='60' r='1.4'/>" +
  "<circle cx='20' cy='120' r='1.4'/><circle cx='60' cy='96' r='1.2'/></g>" });

/**
 * Behind the conversation: this chat's own wallpaper, or — when it has chosen none — the person's wallpaper for
 * all chats (plan §22). A pattern, a plain colour, or a picture of their own. 'none' is a chat asking for nothing.
 */
export function Wallpaper({ value, mine }: { value: string | null | undefined; mine?: string | null }) {
  const p = usePalette();
  const dark = useIsDark();
  const chosen = value ?? mine ?? null;
  const photo = /^photo:(\d+)$/.exec(chosen ?? '');
  if (photo) {
    return (
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: p.wall }]}>
        <Image source={mediaSource(`/api/wallpapers/${photo[1]}`)} style={StyleSheet.absoluteFill} resizeMode="cover" accessibilityIgnoresInvertColors />
      </View>
    );
  }
  const value2 = chosen;
  const colour = value2 && value2.startsWith('#') ? value2 : null;
  const tile = value2 && value2 !== 'none' ? TILES[value2] : !colour ? brandTile(p.wallInk) : undefined;
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: colour && !dark ? colour : p.wall }]}>
      {/* Dark mode: the pale colour as a faint tint over the dark wall, so choosing it visibly does something (#23) without
          lighting the screen up. */}
      {!!colour && dark && <View style={[StyleSheet.absoluteFill, { backgroundColor: colour, opacity: 0.16 }]} />}
      {!!tile && <View style={[StyleSheet.absoluteFill, { opacity: dark && TILES[value2 ?? ''] ? 0.55 : 1 }]}><SvgAst ast={ast(xml(tile))} override={{ width: '100%', height: '100%' }} /></View>}
    </View>
  );
}

/** Behind a call (TAM-08): the app's doodles, faint on black, as WhatsApp's call screen has its own on black. */
export function CallDoodle() {
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: '#0b0b0b' }]}>
      <SvgAst ast={ast(xml(brandTile('#ffffff14')))} override={{ width: '100%', height: '100%' }} />
    </View>
  );
}
