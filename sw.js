/* MapViet - Service Worker: mở app khi mất mạng + nhớ bản đồ đã xem.
   Đặt cùng thư mục với index.html. Ứng dụng luôn lấy bản mới trước (có mạng), mất mạng mới dùng bản đã lưu. */
const SHELL = 'mv-shell', TILES = 'mv-tiles', CFG = 'mv-cfg', MAX_TILES = 2500;
const ROOT = new URL('./', self.location.href).href;
const TILE_HOST = /^(tile\.openstreetmap\.org|[abc]\.tile\.openstreetmap\.org|tiles\.openfreemap\.org|tiles\.goong\.io|server\.arcgisonline\.com|s3\.amazonaws\.com)$/;
const TILE_FILE = /\.(png|jpe?g|webp|pbf|mvt)(\?|$)/i;
let tilesOn = null, puts = 0;

self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil(caches.open(SHELL).then(c => Promise.all(
    [ROOT, 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'maplibre.js', 'voice-data.js']
      .map(u => c.add(new Request(u, { cache: 'reload' })).catch(() => {})))));
});
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

async function cfgTiles() {
  if (tilesOn !== null) return tilesOn;
  try { const r = await (await caches.open(CFG)).match('cfg'); tilesOn = r ? (await r.json()).tiles !== false : true; }
  catch (e) { tilesOn = true; }
  return tilesOn;
}
async function trim(c) {
  const ks = await c.keys();
  for (let i = 0; i < ks.length - MAX_TILES; i++) await c.delete(ks[i]);
}
async function networkFirst(req, ms) {
  const c = await caches.open(SHELL);
  try {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), ms);
    const r = await fetch(req, { signal: ctl.signal, cache: 'no-cache' });
    clearTimeout(t);
    if (r.ok && r.type !== 'opaque') {
      const u = new URL(req.url); u.search = ''; u.hash = '';
      c.put(/\/(index\.html)?$/.test(u.pathname) ? ROOT : u.href, r.clone());
    }
    return r;
  } catch (err) {
    const u = new URL(req.url); u.search = ''; u.hash = '';
    const m = await c.match(/\/(index\.html)?$/.test(u.pathname) ? ROOT : u.href, { ignoreSearch: true });
    if (m) return m;
    throw err;
  }
}
async function tileFirst(req) {
  const c = await caches.open(TILES), m = await c.match(req);
  if (m) return m;
  const r = await fetch(req);
  if (r.ok && r.type !== 'opaque') { c.put(req, r.clone()); if (++puts % 60 === 0) trim(c); }
  return r;
}
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const u = new URL(req.url);
  if (u.origin === self.location.origin) {
    if (/\/(sw\.js|version\.json)$/.test(u.pathname)) return;
    e.respondWith(networkFirst(req, req.mode === 'navigate' ? 5000 : 8000));
    return;
  }
  if (!TILE_HOST.test(u.host) || (u.host === 's3.amazonaws.com' && !/^\/elevation-tiles-prod\//.test(u.pathname))) return;
  e.respondWith((async () => {
    if (!(await cfgTiles())) return fetch(req);
    if (TILE_FILE.test(u.pathname + u.search)) return tileFirst(req);
    const c = await caches.open(TILES);
    try { const r = await fetch(req); if (r.ok && r.type !== 'opaque') c.put(req, r.clone()); return r; }
    catch (err) { const m = await c.match(req); if (m) return m; throw err; }
  })());
});
self.addEventListener('message', e => {
  const d = e.data || {};
  if (d.cmd === 'cfg') {
    tilesOn = d.tiles !== false;
    e.waitUntil(caches.open(CFG).then(c => c.put('cfg', new Response(JSON.stringify({ tiles: tilesOn })))));
  } else if (d.cmd === 'clear') {
    e.waitUntil(caches.delete(TILES));
  }
});
