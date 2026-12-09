// Hide and Draw, burnt into the photo before it leaves the phone (the web's ImageEdit.tsx blurBox / applyStrokes), with
// Skia. Hidden areas become a coarse mosaic, NOT a soft blur (a blur of a small number can be read back; this cannot), and
// it is painted into the picture itself, so nothing underneath is left in the file. Boxes and lines are fractions of the
// picture (core/edit.ts), so what was marked on the small preview lands in the same place on the full photo.
import { File, Paths } from 'expo-file-system';
import { FilterMode, ImageFormat, MipmapMode, Skia, StrokeCap, StrokeJoin, PaintStyle } from '@shopify/react-native-skia';
import { boxPixels, mosaicStep, type Box, type Stroke } from '../../core/edit';

export interface Edits { hides: Box[]; strokes: Stroke[] }
export const noEdits = (e?: Edits) => !e || (!e.hides.length && !e.strokes.length);

/** The photo at `uri` with the hidden areas and the drawing painted in; a new JPEG file. Unchanged if there are no edits. */
export async function applyEdits(uri: string, edits: Edits | undefined, quality = 0.85): Promise<{ uri: string; w: number; h: number } | null> {
  if (noEdits(edits)) return null;
  const bytes = await new File(uri).bytes();
  const img = Skia.Image.MakeImageFromEncoded(Skia.Data.fromBytes(bytes));
  if (!img) return null;
  const W = img.width(), H = img.height();
  const surface = Skia.Surface.MakeOffscreen(W, H);
  if (!surface) return null;
  const canvas = surface.getCanvas();
  canvas.drawImage(img, 0, 0);
  // Each hidden area: shrink it to a few squares (each the average of what it covered), then draw it back blocky.
  for (const box of edits!.hides) {
    const { x, y, w, h } = boxPixels(box, W, H);
    const step = mosaicStep(w, h);
    const cols = Math.max(1, Math.round(w / step)), rows = Math.max(1, Math.round(h / step));
    const small = Skia.Surface.MakeOffscreen(cols, rows);
    if (!small) continue;
    small.getCanvas().drawImageRectOptions(surface.makeImageSnapshot(), Skia.XYWHRect(x, y, w, h), Skia.XYWHRect(0, 0, cols, rows), FilterMode.Linear, MipmapMode.Linear);
    small.flush();
    canvas.drawImageRectOptions(small.makeImageSnapshot(), Skia.XYWHRect(0, 0, cols, rows), Skia.XYWHRect(x, y, w, h), FilterMode.Nearest, MipmapMode.None);
  }
  // The drawing, the same lines the person saw.
  const unit = Math.min(W, H);
  for (const s of edits!.strokes) {
    if (!s.points.length) continue;
    const paint = Skia.Paint();
    paint.setColor(Skia.Color(s.colour));
    paint.setAntiAlias(true);
    const lw = Math.max(1, s.width * unit);
    if (s.points.length === 1) { paint.setStyle(PaintStyle.Fill); canvas.drawCircle(s.points[0][0] * W, s.points[0][1] * H, lw / 2, paint); continue; }
    paint.setStyle(PaintStyle.Stroke); paint.setStrokeWidth(lw); paint.setStrokeCap(StrokeCap.Round); paint.setStrokeJoin(StrokeJoin.Round);
    const pb = Skia.PathBuilder.Make();
    pb.moveTo(s.points[0][0] * W, s.points[0][1] * H);
    for (const [px, py] of s.points.slice(1)) pb.lineTo(px * W, py * H);
    canvas.drawPath(pb.build(), paint);
  }
  surface.flush();
  const jpeg = surface.makeImageSnapshot().encodeToBytes(ImageFormat.JPEG, Math.round(quality * 100));
  const out = new File(Paths.cache, `edited-${Date.now()}.jpg`);
  out.create();
  out.write(jpeg);
  return { uri: out.uri, w: W, h: H };
}
