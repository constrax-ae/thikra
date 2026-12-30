"""Builds the Tamtim app icons from the real logo (the smiling speech bubble) at the sizes phones and stores ask for.

    python3 brand/app-icon/build.py <web icons folder> <mobile assets folder> <logo-en.svg>

It serves icon.html on 127.0.0.1, which draws every icon in a browser and posts the PNGs back here (Pillow is used only to flatten the
ones that must have no transparency). Open http://127.0.0.1:8797/icon.html in any browser; the script stops when all are saved.
"""
import http.server, io, os, sys, threading
from PIL import Image

web, mobile, logo = sys.argv[1:4]
HERE = os.path.dirname(os.path.abspath(__file__))
DEST = {  # name -> (folder, file name, must be opaque)
    'apple-touch-icon.png': (web, 'apple-touch-icon.png', True), 'favicon-32.png': (web, 'favicon-32.png', False),
    'icon-192.png': (web, 'icon-192.png', True), 'icon-512.png': (web, 'icon-512.png', True),
    'icon-maskable-512.png': (web, 'icon-maskable-512.png', True), 'icon-mono-96.png': (web, 'icon-mono-96.png', False),
    'ios-icon.png': (mobile, 'icon.png', True), 'android-icon-foreground.png': (mobile, 'android-icon-foreground.png', False),
    'android-icon-background.png': (mobile, 'android-icon-background.png', True), 'android-icon-monochrome.png': (mobile, 'android-icon-monochrome.png', False),
    'mobile-favicon.png': (mobile, 'favicon.png', False),
}
saved = set()

class H(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self):
        path = {'/icon.html': os.path.join(HERE, 'icon.html'), '/logo.svg': logo}.get(self.path.split('?')[0])
        if not path: self.send_error(404); return
        data = open(path, 'rb').read()
        self.send_response(200); self.send_header('content-type', 'text/html; charset=utf-8' if path.endswith('html') else 'image/svg+xml')
        self.send_header('content-length', str(len(data))); self.end_headers(); self.wfile.write(data)
    def do_POST(self):
        name = self.path.split('name=')[-1].replace('%2F', '/')
        if name not in DEST: self.send_error(400); return
        folder, fname, opaque = DEST[name]
        im = Image.open(io.BytesIO(self.rfile.read(int(self.headers['content-length']))))
        if opaque: im = im.convert('RGB')   # the App Store rejects an icon with an alpha channel
        im.save(os.path.join(folder, fname), 'PNG', optimize=True)
        saved.add(name); self.send_response(200); self.send_header('content-length', '0'); self.end_headers()
        if saved == set(DEST): threading.Thread(target=srv.shutdown).start()

srv = http.server.HTTPServer(('127.0.0.1', 8797), H)
print('open http://127.0.0.1:8797/icon.html'); srv.serve_forever(); print('saved', len(saved), 'icons')
