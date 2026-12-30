"""Builds the TamTim opening animation (HTML) from the ORIGINAL logo files: every piece of the logo flies in and settles.

    python3 brand/splash-animation.py <orig-logo-en.svg> <orig-logo-ar.svg> <out.html>

Uses the same bolder weight as brand/bolden-logo.py (outline grown outward, counters kept open).
"""
import importlib.util
import os
import re
import sys

here = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location('bolden', os.path.join(here, 'bolden-logo.py'))
bolden = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bolden)

en_src, ar_src, out = sys.argv[1:4]
en, ar = open(en_src).read(), open(ar_src).read()
G, A = 'var(--g)', '#e8a33d'
masks, pieces, data = '', [], []


def center(xs, ys):
    return [round((min(xs) + max(xs)) / 2), round((min(ys) + max(ys)) / 2)]


def add(d, color, w, grp, cls, uid, extra=''):
    global masks
    m, p = bolden.shape(d, color, w, uid, extra)
    masks += m
    pieces.append(f'<g class="p {cls}" data-grp="{grp}">{p}</g>')
    x0, y0, x1, y1 = bolden.bbox(d)
    data.append({'face': False, 'c': center([x0, x1], [y0, y1]), 'xf': None, 'shapes': [dict(t='path', fill='g', **bolden.shape_data(d, w, uid))]})


def groups(d):
    """Outer subpaths, each with the counters that sit inside it (so a letter and its hole fly together)."""
    subs = bolden.subpaths(d)
    holes = bolden.holes_of(subs)
    polys = [bolden.flatten(s) for s in subs]
    out_groups = []
    for i, s in enumerate(subs):
        if i in holes:
            continue
        mine = [subs[h] for h in holes if bolden.inside(polys[h][0], polys[i])]
        out_groups.append((i, s + ''.join(mine)))
    return out_groups


# Arabic: bubble first, then the two long strokes, then the small marks, the dots, and the face last
ar_d = re.search(r'<path fill="#1f4d3f"[^>]* d="([^"]*)"', ar).group(1)
ag = dict(groups(ar_d))
for n, idx in enumerate([3, 1, 0, 5, 2, 4]):
    if idx in ag:
        add(ag[idx], G, 40, 'ar', 'g', f'a{n}')
circles = re.findall(r'<circle cx="([\d.]+)" cy="([\d.]+)" r="([\d.]+)"', ar)
for cx, cy, r in circles[2:]:
    pieces.append(f'<g class="p a" data-grp="ar"><circle cx="{cx}" cy="{cy}" r="{float(r) + 9:.1f}" fill="{A}"/></g>')
    data.append({'face': False, 'c': [round(float(cx)), round(float(cy))], 'xf': None, 'shapes': [{'t': 'circle', 'cx': float(cx), 'cy': float(cy), 'r': round(float(r) + 9, 1)}]})
smile = re.search(r'<path d="(M609[^"]*)"[^>]*stroke-width="([\d.]+)"', ar)
face = ''.join(f'<circle cx="{cx}" cy="{cy}" r="{float(r) + 9:.1f}" fill="{A}"/>' for cx, cy, r in circles[:2])
face += f'<path d="{smile.group(1)}" fill="none" stroke="{A}" stroke-width="{float(smile.group(2)) + 16:.1f}" stroke-linecap="round"/>'
pieces.append(f'<g class="p a" data-grp="face">{face}</g>')
fx = [float(c[0]) for c in circles[:2]]
fy = [float(c[1]) for c in circles[:2]]
data.append({'face': True, 'c': center(fx + [609, 937], fy + [846, 1028]), 'xf': None,
             'shapes': [{'t': 'circle', 'cx': float(cx), 'cy': float(cy), 'r': round(float(r) + 9, 1)} for cx, cy, r in circles[:2]]
             + [{'t': 'smile', 'd': smile.group(1), 'w': round(float(smile.group(2)) + 16, 1)}]})

# English wordmark: letters left to right, then the i-dot; drawn small under the Arabic
ds = re.findall(r' d="([^"]*)"', en)
S, TX, TY = 0.632, -29, 1323
letters = sorted(groups(ds[2]), key=lambda g: bolden.bbox(g[1])[0])
for n, (_, d) in enumerate(letters):
    m, p = bolden.shape(d, G, 52, f'e{n}')
    masks += m
    pieces.append(f'<g class="p g" data-grp="en"><g transform="translate({TX} {TY}) scale({S})">{p}</g></g>')
    x0, y0, x1, y1 = bolden.bbox(d)
    data.append({'face': False, 'c': center([x0 * S + TX, x1 * S + TX], [y0 * S + TY, y1 * S + TY]), 'xf': f'translate({TX} {TY}) scale({S})',
                 'shapes': [dict(t='path', fill='g', **bolden.shape_data(d, 52, f'e{n}'))]})
pieces.append(f'<g class="p a" data-grp="en"><g transform="translate({TX} {TY}) scale({S})"><path d="{ds[3]}" fill="{A}" stroke="{A}" stroke-width="52" stroke-linejoin="round"/></g></g>')
x0, y0, x1, y1 = bolden.bbox(ds[3])
data.append({'face': False, 'c': center([x0 * S + TX, x1 * S + TX], [y0 * S + TY, y1 * S + TY]), 'xf': f'translate({TX} {TY}) scale({S})',
             'shapes': [{'t': 'path', 'fill': 'a', 'd': ds[3], 'w': 52, 'mask': None}]})

svg = f'<svg viewBox="70 10 4290 2900"><defs>{masks}</defs>{"".join(pieces)}</svg>'
tag = '<div class="tag"><b>مراسلة عائلية بذاكرة لا تنسى</b><i>Family messaging with a memory that lasts</i></div>'
html = ('<!doctype html><meta charset="utf-8"><title>TamTim splash animation</title>\n<style>\n'
        "body{margin:0;padding:24px;background:#e9e6df;font-family:-apple-system,Helvetica,Arial,sans-serif;display:flex;gap:36px;flex-wrap:wrap;justify-content:center;align-items:flex-start}\n"
        'h3{text-align:center;font-size:15px;color:#1f4d3f;margin:0 0 10px}\n'
        '.ph{position:relative;width:270px;height:560px;border-radius:44px;border:9px solid #111;overflow:hidden}\n'
        '.notch{position:absolute;top:10px;left:50%;transform:translateX(-50%);width:84px;height:22px;border-radius:14px;background:#111;z-index:2}\n'
        '.c{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px}\n'
        '.light{--g:#1f4d3f;--a:#e8a33d;background:#f5f1e8;--t:#6b756f}.dark{--g:#f4f1e8;--a:#e8a33d;background:#0d1411;--t:#a9b3ad}\n'
        'svg{width:228px;height:auto;overflow:visible}.g{fill:none}\n'
        '.tag{text-align:center;color:var(--t);opacity:0}.tag b{display:block;font-weight:500;font-size:15px;direction:rtl}.tag i{display:block;font-style:normal;font-size:11px;margin-top:5px;letter-spacing:.2px}\n'
        'button{display:block;margin:14px auto 0;padding:9px 22px;border:0;border-radius:20px;background:#1f4d3f;color:#fff;font-size:14px;cursor:pointer}\n'
        '</style>\n'
        f'<div><h3>Light</h3><div class="ph light"><div class="notch"></div><div class="c">{svg}{tag}</div></div><button onclick="play()">Replay ↻</button></div>\n'
        f'<div><h3>Dark</h3><div class="ph dark"><div class="notch"></div><div class="c">{svg}{tag}</div></div></div>\n'
        '''<script>
function rng(a){return function(){a|=0;a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}}
function play(){
  document.querySelectorAll('.ph').forEach(ph=>{
    const r=rng(7), els=[...ph.querySelectorAll('.p')];
    els.forEach((el,i)=>{
      el.getAnimations().forEach(a=>a.cancel());
      const face=el.dataset.grp==='face', ang=r()*Math.PI*2, dist=1500+r()*1800, rot=(r()-.5)*420, sc=face?0:.25+r()*1.6;
      const dx=Math.cos(ang)*dist, dy=Math.sin(ang)*dist, delay=i*120+r()*180, dur=1700+r()*500;
      el.style.transformBox='fill-box'; el.style.transformOrigin='center';
      el.animate([{transform:`translate(${dx}px,${dy}px) rotate(${rot}deg) scale(${sc})`,opacity:0},{opacity:1,offset:.25},{transform:'none',opacity:1}],
        {duration:dur,delay,easing:'cubic-bezier(.2,1.15,.35,1)',fill:'both'});
    });
    const tag=ph.querySelector('.tag'); tag.getAnimations().forEach(a=>a.cancel());
    tag.animate([{opacity:0,transform:'translateY(10px)'},{opacity:1,transform:'none'}],{duration:700,delay:els.length*120+1500,easing:'ease-out',fill:'both'});
  });
}
play();
</script>''')
open(out, 'w', encoding='utf8').write(html)
if len(sys.argv) > 4:   # optional 4th argument: write the same pieces as a TypeScript data file for the web and phone apps
    import json
    ts = ('// Generated by brand/splash-animation.py from the Tamtim logo. Do not edit by hand: change the logo and run the script again.\n'
          '// Coordinates are in the logo\'s own units (see INTRO_VIEW). `fill` g = the logo\'s main colour, a = the amber.\n'
          'export const INTRO_VIEW = { x: 70, y: 10, w: 4290, h: 2900 } as const;\n'
          'export type IntroMask = { id: string; x: number; y: number; w: number; h: number; hd: string };\n'
          "export type IntroShape = { t: 'path'; fill: 'g' | 'a'; d: string; w: number; mask: IntroMask | null } | { t: 'circle'; cx: number; cy: number; r: number } | { t: 'smile'; d: string; w: number };\n"
          'export type IntroPiece = { face: boolean; c: [number, number]; xf: string | null; shapes: IntroShape[] };\n'
          'export const INTRO_PIECES: IntroPiece[] = ' + json.dumps(data, ensure_ascii=False, separators=(',', ':')) + ';\n')
    open(sys.argv[4], 'w', encoding='utf8').write(ts)
    print('data ->', sys.argv[4])
print(len(pieces), 'pieces ->', out)
