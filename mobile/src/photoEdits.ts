// Hide and Draw, burnt into the photo before it leaves the phone (the web's ImageEdit.tsx blurBox / applyStrokes), with
// Skia. Hidden areas become a coarse mosaic, NOT a soft blur (a blur of a small number can be read back; this cannot), and
// it is painted into the picture itself, so nothing underneath is left in the file. Boxes and lines are fractions of the
// picture (core/edit.ts), so what was marked on the small preview lands in the same place on the full photo.
import { File, Paths } from 'expo-file-system';
import { FilterMode, FontWeight, ImageFormat, MipmapMode, Skia, StrokeCap, StrokeJoin, PaintStyle, TextAlign, TileMode, type SkShader } from '@shopify/react-native-skia';
import { boxPixels, mosaicStep, type Box, type Stroke } from '../../core/edit';

export interface Edits { hides: Box[]; strokes: Stroke[] }
/** A stroke in this "colour" is WhatsApp's mosaic brush: what it passes over becomes coarse squares, like a hidden area. */
export const MOSAIC = 'mosaic';
/** The squares' size for the mosaic brush, in the picture's pixels. */
export const mosaicCell = (w: number, h: number) => Math.max(8, Math.round(Math.min(w, h) / 32));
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
  // The mosaic brush paints from a coarse-squared copy of the whole picture (as it is before the drawing).
  let squares: SkShader | null = null;
  if (edits!.strokes.some(s => s.colour === MOSAIC)) {
    const cell = mosaicCell(W, H), cols = Math.ceil(W / cell), rows = Math.ceil(H / cell);
    const small = Skia.Surface.MakeOffscreen(cols, rows), big = Skia.Surface.MakeOffscreen(W, H);
    if (small && big) {
      small.getCanvas().drawImageRectOptions(surface.makeImageSnapshot(), Skia.XYWHRect(0, 0, W, H), Skia.XYWHRect(0, 0, cols, rows), FilterMode.Linear, MipmapMode.Linear);
      small.flush();
      big.getCanvas().drawImageRectOptions(small.makeImageSnapshot(), Skia.XYWHRect(0, 0, cols, rows), Skia.XYWHRect(0, 0, W, H), FilterMode.Nearest, MipmapMode.None);
      big.flush();
      squares = big.makeImageSnapshot().makeShaderOptions(TileMode.Clamp, TileMode.Clamp, FilterMode.Nearest, MipmapMode.None);
    }
  }
  // The drawing, the same lines the person saw.
  const unit = Math.min(W, H);
  for (const s of edits!.strokes) {
    if (!s.points.length) continue;
    if (s.colour === MOSAIC && !squares) continue;
    const paint = Skia.Paint();
    if (s.colour === MOSAIC) paint.setShader(squares); else paint.setColor(Skia.Color(s.colour));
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

/** The widest a line of words on a photo may be, as a fraction of the photo's width (the preview wraps at the same). */
export const TEXT_WIDTH = 0.9;
export interface PhotoWords { text: string; /** The words' middle, as fractions of the photo. */ x: number; y: number; /** Letter height, a fraction of the shorter side. */ size: number; colour: string }

/** The photo at `uri` with these words painted in: the phone's own bold letters (so Arabic joins and reads right to left),
 *  centred on the point given, wrapped at TEXT_WIDTH, with a soft shadow so they read on any photo. A new JPEG file. */
export async function addText(uri: string, words: PhotoWords, quality = 0.92): Promise<{ uri: string; w: number; h: number } | null> {
  if (!words.text.trim()) return null;
  const bytes = await new File(uri).bytes();
  const img = Skia.Image.MakeImageFromEncoded(Skia.Data.fromBytes(bytes));
  if (!img) return null;
  const W = img.width(), H = img.height();
  const surface = Skia.Surface.MakeOffscreen(W, H);
  if (!surface) return null;
  const canvas = surface.getCanvas();
  canvas.drawImage(img, 0, 0);
  const px = words.size * Math.min(W, H);
  const para = Skia.ParagraphBuilder.Make({ textAlign: TextAlign.Center })
    .pushStyle({ color: Skia.Color(words.colour), fontSize: px, heightMultiplier: 1.25, fontStyle: { weight: FontWeight.Bold },
      shadows: [{ color: Skia.Color('rgba(0,0,0,0.55)'), offset: { x: 0, y: px * 0.04 }, blurRadius: px * 0.12 }] })
    .addText(words.text.trim())
    .build();
  const lineW = W * TEXT_WIDTH;
  para.layout(lineW);
  para.paint(canvas, words.x * W - lineW / 2, words.y * H - para.getHeight() / 2);
  surface.flush();
  const out = new File(Paths.cache, `worded-${Date.now()}.jpg`);
  out.create();
  out.write(surface.makeImageSnapshot().encodeToBytes(ImageFormat.JPEG, Math.round(quality * 100)));
  return { uri: out.uri, w: W, h: H };
}

/** The whole photo in the mosaic brush's coarse squares (a smaller JPEG): what the drawing screen shows under the mosaic
 *  brush while the finger moves, before applyEdits() paints the same squares into the full photo. */
export async function mosaicCopy(uri: string, w: number, h: number): Promise<string | null> {
  const bytes = await new File(uri).bytes();
  const img = Skia.Image.MakeImageFromEncoded(Skia.Data.fromBytes(bytes));
  if (!img) return null;
  const W = img.width(), H = img.height();
  const cell = mosaicCell(W, H), cols = Math.ceil(W / cell), rows = Math.ceil(H / cell);
  const small = Skia.Surface.MakeOffscreen(cols, rows);
  // Shown at most at screen size: the squares stay the same number across the picture.
  const k = Math.min(1, 1080 / Math.max(w, h)), OW = Math.round(W * k), OH = Math.round(H * k);
  const big = Skia.Surface.MakeOffscreen(OW, OH);
  if (!small || !big) return null;
  small.getCanvas().drawImageRectOptions(img, Skia.XYWHRect(0, 0, W, H), Skia.XYWHRect(0, 0, cols, rows), FilterMode.Linear, MipmapMode.Linear);
  small.flush();
  big.getCanvas().drawImageRectOptions(small.makeImageSnapshot(), Skia.XYWHRect(0, 0, cols, rows), Skia.XYWHRect(0, 0, OW, OH), FilterMode.Nearest, MipmapMode.None);
  big.flush();
  const out = new File(Paths.cache, `squares-${Date.now()}.jpg`);
  out.create();
  out.write(big.makeImageSnapshot().encodeToBytes(ImageFormat.JPEG, 80));
  return out.uri;
}
