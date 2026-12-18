// The "You" tab shows your own profile picture, round, as WhatsApp's last tab does; selected, it gets a thin ring.
// The iPhone's tab bar is the system's own and takes only a picture file, so the photo is fetched once (with the
// session), cut into a circle with Skia and kept in the cache, once per picture (avatar_at changes with each new one).
import { useEffect, useState } from 'react';
import { File, Paths } from 'expo-file-system';
import { ClipOp, FilterMode, ImageFormat, MipmapMode, PaintStyle, Skia } from '@shopify/react-native-skia';
import { sessionHeaders } from './api';
import { API_URL } from './config';

const SCALE = 3, PT = 28, PX = PT * SCALE;   // drawn at 3x, shown at 28 points
export interface TabFace { normal: { uri: string; width: number; height: number; scale: number }; selected: { uri: string; width: number; height: number; scale: number } }

async function make(userId: number, at: string, ring: string): Promise<TabFace | null> {
  const tag = `${userId}-${at.replace(/[^0-9A-Za-z]/g, '')}-${ring.replace(/[^0-9A-Za-z]/g, '')}`;   // the ring follows the theme
  const files = { normal: new File(Paths.cache, `tab-face-${tag}.png`), selected: new File(Paths.cache, `tab-face-${tag}-on.png`) };
  const asImage = (f: File) => ({ uri: f.uri, width: PT, height: PT, scale: SCALE });
  if (files.normal.exists && files.selected.exists) return { normal: asImage(files.normal), selected: asImage(files.selected) };
  const res = await fetch(`${API_URL}/api/users/${userId}/avatar?v=${encodeURIComponent(at)}`, { headers: sessionHeaders(), credentials: 'omit' }).catch(() => null);
  if (!res?.ok) return null;
  const img = Skia.Image.MakeImageFromEncoded(Skia.Data.fromBytes(new Uint8Array(await res.arrayBuffer())));
  if (!img) return null;
  const side = Math.min(img.width(), img.height());
  const src = Skia.XYWHRect((img.width() - side) / 2, (img.height() - side) / 2, side, side);
  const draw = (withRing: boolean) => {
    const surface = Skia.Surface.MakeOffscreen(PX, PX);
    if (!surface) return null;
    const canvas = surface.getCanvas();
    // Selected: the photo a little smaller inside a ring, as WhatsApp marks the chosen "You" tab.
    const inset = withRing ? 2.2 * SCALE : 0;
    const r = PX / 2 - inset;
    canvas.save();
    canvas.clipRRect(Skia.RRectXY(Skia.XYWHRect(inset, inset, r * 2, r * 2), r, r), ClipOp.Intersect, true);
    canvas.drawImageRectOptions(img, src, Skia.XYWHRect(inset, inset, PX - inset * 2, PX - inset * 2), FilterMode.Linear, MipmapMode.Linear);
    canvas.restore();
    if (withRing) {
      const paint = Skia.Paint();
      paint.setStyle(PaintStyle.Stroke); paint.setStrokeWidth(1.4 * SCALE); paint.setAntiAlias(true); paint.setColor(Skia.Color(ring));
      canvas.drawCircle(PX / 2, PX / 2, PX / 2 - 0.8 * SCALE, paint);
    }
    surface.flush();
    return surface.makeImageSnapshot().encodeToBytes(ImageFormat.PNG, 100);
  };
  for (const [f, withRing] of [[files.normal, false], [files.selected, true]] as const) {
    const png = draw(withRing);
    if (!png) return null;
    if (f.exists) f.delete();
    f.create(); f.write(png);
  }
  return { normal: asImage(files.normal), selected: asImage(files.selected) };
}

/** Your round photo for the tab bar, or null (no photo, offline, not made yet): the tab then shows the person icon. */
export function useTabFace(userId: number | undefined, at: string | null | undefined, ring: string): TabFace | null {
  const [face, setFace] = useState<TabFace | null>(null);
  useEffect(() => {
    if (!userId || !at) { setFace(null); return; }
    let on = true;
    make(userId, at, ring).then(f => { if (on) setFace(f); }).catch(() => { if (on) setFace(null); });
    return () => { on = false; };
  }, [userId, at, ring]);
  return face;
}
