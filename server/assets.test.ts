import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';

const manifest = JSON.parse(readFileSync('web/public/manifest.webmanifest', 'utf8'));
const pngSize = (path: string) => {
  const b = readFileSync(path);
  assert.equal(b.subarray(1, 4).toString(), 'PNG', `${path} is a PNG`);
  return `${b.readUInt32BE(16)}x${b.readUInt32BE(20)}`; // width and height from the IHDR chunk
};

test('every icon the manifest promises exists, at the size it declares', () => {
  for (const icon of manifest.icons as Array<{ src: string; sizes: string; type: string }>) {
    const file = `web/public${icon.src}`;
    assert.ok(existsSync(file), `${icon.src} exists`);
    assert.equal(pngSize(file), icon.sizes, icon.src);
  }
});

test('the installable app has a normal and a maskable icon, and the page links the favicon and the touch icon', () => {
  const purposes = (manifest.icons as Array<{ purpose: string }>).map(i => i.purpose);
  assert.ok(purposes.includes('any') && purposes.includes('maskable'));
  const html = readFileSync('web/index.html', 'utf8');
  for (const href of ['/app-icons/favicon-32.png', '/app-icons/apple-touch-icon.png']) {
    assert.ok(html.includes(`href="${href}"`), `index.html links ${href}`);
    assert.ok(existsSync(`web/public${href}`), `${href} exists`);
  }
  assert.equal(pngSize('web/public/app-icons/apple-touch-icon.png'), '180x180');
  assert.equal(pngSize('web/public/app-icons/favicon-32.png'), '32x32');
});

/**
 * The icons are built from the owner's own logo and nothing else. It is a VECTOR file now, which is
 * what lets `swift brand/make_icons.swift` render a sharp 1024 for the stores and a clean one-colour
 * notification badge - neither was possible from the old 462 px bitmap. Keep the source in the repo:
 * an icon that cannot be rebuilt is an icon that slowly goes wrong.
 */
test('the icons come from the owner\'s own logo, which is kept in the repository as the source', () => {
  assert.ok(existsSync('brand/source/tamtim-logo.pdf'), 'the owner\'s logo file is kept, as a vector');
  assert.ok(existsSync('brand/make_icons.swift'), 'and the script that builds every icon from it');
  assert.ok(!existsSync('web/public/icon.svg'), 'no substitute logo is shipped');
  assert.equal(pngSize('brand/out/icon-1024.png'), '1024x1024', 'the store icon is built and kept');
});

/**
 * Apache ships `Alias /icons/ "/usr/share/httpd/icons/"` in its stock configuration - the little
 * images it puts beside filenames in a directory listing. On tamtim.com that alias swallowed every
 * request for our own logo: the file was present and world-readable in the deployed build, but the
 * web server answered 404 for /icons/logo-160.png and 403 for /icons/, and the request never
 * reached the app at all. The sign-in page showed a broken image with no error anywhere to explain
 * it. Any path the server reserves for itself is a path we cannot use, so this keeps us off it.
 */
test('no public asset sits under a path the web server reserves for itself', () => {
  const reserved = ['/icons/', '/manual/', '/cgi-bin/', '/error/', '/doc/'];
  const sources: Array<[string, string]> = [
    ['web/index.html', readFileSync('web/index.html', 'utf8')],
    ['web/public/manifest.webmanifest', readFileSync('web/public/manifest.webmanifest', 'utf8')],
    ['web/public/sw.js', readFileSync('web/public/sw.js', 'utf8')],
  ];
  for (const [name, text] of sources)
    for (const path of reserved)
      assert.ok(!text.includes(`"${path}`) && !text.includes(`'${path}`), `${name} must not serve assets from ${path}`);
  assert.ok(!existsSync('web/public/icons'), 'web/public/icons would be shadowed by Apache\'s own alias');
});

/**
 * A panel host hands its web server a document root and lets it answer from there before the app is
 * asked. On tamtim.com that meant / was served straight off disk: every other address carried the
 * Content-Security-Policy from server/app.ts and the one people type did not - and on a single-page
 * app the first document's policy is the policy for the session. Directories with no index file
 * already fall through to the app, so the build renames the page out of the server's way.
 */
test('the built page is named so no web server serves it instead of the app', () => {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
  assert.match(pkg.scripts.build, /seal-html\.mjs/, 'the build seals the page');
  assert.ok(existsSync('scripts/seal-html.mjs'), 'the sealing step exists');
  assert.match(readFileSync('server/index.ts', 'utf8'), /serveStatic\(\{ path: '\.\/dist\/app\.html'/, 'the server serves the sealed page');
  if (existsSync('dist')) {
    assert.ok(!existsSync('dist/index.html'), 'a built dist must not leave an index.html in the document root');
    assert.ok(existsSync('dist/app.html'), 'a built dist has the page under its sealed name');
  }
});

// Found live on 15 Dec: /app.html asked for by name came off disk without the CSP or X-Frame-Options, so any site
// could frame it. The web server refuses the name; the app still reads the file from disk for every route.
test('the web server refuses the page by its file name, so it is never served without its headers', () => {
  const rules = readFileSync('web/public/.htaccess', 'utf8');
  assert.match(rules, /<Files "app\.html">\s*Require all denied\s*<\/Files>/);
});

/**
 * Chrome offers to translate an Arabic page to an English-speaking visitor almost every time. When it
 * accepts, it rewrites the text nodes React is holding, and the next navigation throws
 * "removeChild: the node to be removed is not a child of this node" - a white screen, no recovery.
 * Seen live on tamtim.com. The app already speaks 21 languages and has its own picker, so there is
 * nothing to gain and a whole session to lose.
 */
test('the page opts out of browser translation', () => {
  const html = readFileSync('web/index.html', 'utf8');
  assert.match(html, /<html[^>]*\stranslate="no"/, 'the document declares translate="no"');
  assert.match(html, /<meta\s+name="google"\s+content="notranslate"\s*\/?>/, 'and tells Google not to offer it');
});

/**
 * The panel host's nginx answers for the document root itself, and it sends static files with NO
 * Cache-Control - only Last-Modified. A browser then caches them heuristically, for roughly a tenth
 * of their age, so a file that had sat there a month keeps coming from the cache for days after it
 * changes. The new logo went live on tamtim.com and every browser that had already been there kept
 * drawing the old one, hard reload included. So the tile the app draws for itself is imported, not
 * fetched by name: the bundler gives it a content-hashed filename, and a new logo is a new url.
 * (The icons the BROWSER and the phone fetch - favicon, touch icon, manifest - must keep fixed
 * names; docs/DEPLOY.md has the nginx rule that makes those revalidate.)
 */
test('the logo the app draws is a bundled asset, not a fixed path under the document root', () => {
  // icons.tsx holds the one Wordmark; Login draws that same component.
  assert.match(readFileSync('web/src/icons.tsx', 'utf8'), /^import \w+ from '\.\/brand\/[\w-]+\.svg';$/m, 'icons.tsx imports its logo from web/src/brand');
  for (const file of ['web/src/icons.tsx', 'web/src/Login.tsx']) {
    const src = readFileSync(file, 'utf8');
    assert.ok(!src.includes('/app-icons/'), `${file} must not fetch a logo by name from the document root`);
  }
  // The owner's lockups: English and Arabic, each in a light and a dark ink.
  for (const art of ['logo-en.svg', 'logo-en-dark.svg', 'logo-ar.svg', 'logo-ar-dark.svg'])
    assert.ok(existsSync(`web/src/brand/${art}`), `web/src/brand/${art} is built into the sources`);
  if (existsSync('dist/assets'))
    for (const art of ['logo-en', 'logo-en-dark', 'logo-ar', 'logo-ar-dark'])
      assert.ok(readdirSync('dist/assets').some(f => new RegExp(`^${art}-[\\w-]{8}\\.svg$`).test(f)), `a built dist has ${art} content-hashed`);
});
