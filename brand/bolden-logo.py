"""Makes the Tamtim logo bolder WITHOUT closing its counters (the hole of the "a", the loops of the Arabic mim).

A plain SVG stroke thickens a shape on both sides, so it also eats the holes from the inside until they close.
Here the stroke is kept, but a mask re-cuts the original holes, so the outline grows outward only and every
counter keeps its original size. Only the Python standard library is used.

    python3 brand/bolden-logo.py <orig-logo-en.svg> <orig-logo-ar.svg> <out dir> [level]

The inputs must be the ORIGINAL (not yet thickened) logo files, e.g. `git show <old commit>:web/src/brand/logo-en.svg`.
`level` multiplies every stroke width (1 = the default weight). It writes logo-en.svg, logo-ar.svg and their -dark versions.
"""
import math
import os
import re
import sys

GREEN, CREAM = '#1f4d3f', '#f4f1e8'


def subpaths(d):
    return [x for x in re.split(r'(?=M)', d) if x.strip()]


def flatten(sp, steps=14):
    """Polyline of a subpath written with absolute M / C / Z only."""
    n = re.findall(r'[MCZ]|-?\d+\.?\d*', sp)
    pts, i, cur = [], 0, None
    while i < len(n):
        if n[i] == 'M':
            cur = (float(n[i + 1]), float(n[i + 2])); pts.append(cur); i += 3
        elif n[i] == 'C':
            i += 1
            while i < len(n) and n[i] not in 'MCZ':
                p1, p2, p3 = (float(n[i]), float(n[i + 1])), (float(n[i + 2]), float(n[i + 3])), (float(n[i + 4]), float(n[i + 5]))
                for k in range(1, steps + 1):
                    t = k / steps; u = 1 - t
                    pts.append((u**3 * cur[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t**3 * p3[0],
                                u**3 * cur[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t**3 * p3[1]))
                cur = p3; i += 6
        else:
            i += 1
    return pts


def inside(pt, poly):
    x, y, c = pt[0], pt[1], False
    for (x1, y1), (x2, y2) in zip(poly, poly[1:] + poly[:1]):
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
            c = not c
    return c


def holes_of(subs):
    """Indices of the subpaths that sit inside another one (counters), by an odd-nesting test."""
    polys = [flatten(s) for s in subs]
    out = []
    for i, p in enumerate(polys):
        depth = sum(1 for j, q in enumerate(polys) if j != i and inside(p[0], q))
        if depth % 2 == 1:
            out.append(i)
    return out


def bbox(d):
    n = list(map(float, re.findall(r'-?\d+\.?\d*', d)))
    xs, ys = n[0::2], n[1::2]
    return min(xs), min(ys), max(xs), max(ys)


def shape(d, color, w, uid, extra=''):
    """A filled shape thickened by stroke `w`, with its own counters re-cut by a mask."""
    subs = subpaths(d)
    hs = holes_of(subs)
    mask = ''
    attr = ''
    if hs:
        x0, y0, x1, y1 = bbox(d)
        pad = w * 2
        hd = ''.join(subs[i] for i in hs)
        mask = (f'<mask id="{uid}" maskUnits="userSpaceOnUse" x="{x0 - pad:.0f}" y="{y0 - pad:.0f}" width="{x1 - x0 + 2 * pad:.0f}" height="{y1 - y0 + 2 * pad:.0f}">'
                f'<rect x="{x0 - pad:.0f}" y="{y0 - pad:.0f}" width="{x1 - x0 + 2 * pad:.0f}" height="{y1 - y0 + 2 * pad:.0f}" fill="#fff"/>'
                f'<path d="{hd}" fill="#000" fill-rule="evenodd"/></mask>')
        attr = f' mask="url(#{uid})"'
    return mask, f'<path{attr}{extra} stroke="{color}" stroke-width="{w:g}" stroke-linejoin="round" fill="{color}" fill-rule="evenodd" d="{d}"/>'


def shape_data(d, w, uid):
    """The same thickened shape as `shape`, as plain data (for the apps, which draw it themselves)."""
    subs = subpaths(d)
    hs = holes_of(subs)
    out = {'d': d, 'w': w, 'mask': None}
    if hs:
        x0, y0, x1, y1 = bbox(d)
        pad = w * 2
        out['mask'] = {'id': uid, 'x': round(x0 - pad), 'y': round(y0 - pad), 'w': round(x1 - x0 + 2 * pad), 'h': round(y1 - y0 + 2 * pad), 'hd': ''.join(subs[i] for i in hs)}
    return out


def build_en(src, k):
    head = re.search(r'<svg[^>]*>', src).group(0)
    ds = re.findall(r' d="([^"]*)"', src)           # bubble, face (amber), letters, i-dot
    masks, parts = '', []
    for d, col, w, uid in [(ds[0], GREEN, 26 * k, 'en0'), (ds[1], '#e8a33d', 18 * k, 'en1'), (ds[2], GREEN, 52 * k, 'en2'), (ds[3], '#e8a33d', 52 * k, 'en3')]:
        m, p = shape(d, col, w, uid); masks += m; parts.append(p)
    # the letters and the i-dot sit in a translated group in the original file; keep that placement
    return f'{head}<defs>{masks}</defs>{parts[0]}{parts[1]}<g transform="translate(140 -650)">{parts[2]}{parts[3]}</g></svg>'


def build_ar(src, k):
    head = re.search(r'<svg[^>]*>', src).group(0)
    d0 = re.search(r'<path fill="#1f4d3f"[^>]* d="([^"]*)"', src).group(1)
    m, p = shape(d0, GREEN, 40 * k, 'ar0')
    circles = re.findall(r'<circle cx="([\d.]+)" cy="([\d.]+)" r="([\d.]+)"', src)
    smile = re.search(r'<path d="(M609[^"]*)"[^>]*stroke-width="([\d.]+)"', src)
    cs = ''.join(f'<circle cx="{cx}" cy="{cy}" r="{float(r) + 9 * k:.1f}" fill="#e8a33d"/>' for cx, cy, r in circles)
    sm = f'<path d="{smile.group(1)}" fill="none" stroke="#e8a33d" stroke-width="{float(smile.group(2)) + 16 * k:.1f}" stroke-linecap="round"/>'
    return f'{head}<defs>{m}</defs>{p}{cs}{sm}</svg>'


if __name__ == '__main__':
    en, ar, out = sys.argv[1:4]
    k = float(sys.argv[4]) if len(sys.argv) > 4 else 1.0
    os.makedirs(out, exist_ok=True)
    for name, svg in [('logo-en', build_en(open(en).read(), k)), ('logo-ar', build_ar(open(ar).read(), k))]:
        open(f'{out}/{name}.svg', 'w').write(svg)
        open(f'{out}/{name}-dark.svg', 'w').write(svg.replace(GREEN, CREAM))
    print('wrote', out, 'level', k)
