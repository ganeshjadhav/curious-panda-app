'use strict';
importScripts('cp-crypto.js?v=2026.12.11-1537');
var BUILD = '2026.12.11-1537';
var SHELL_CACHE = 'cp-shell-' + BUILD;
var ENC_CACHE = 'cp-enc-v1';
var SHELL_FILES = ['./', 'index.html', 'unlock.js', 'unlock.css', 'cp-crypto.js', 'icon.svg', 'manifest.webmanifest', 'panda-magnifier.webp', 'panda-calm.webp', 'logo.webp', 'favicon.png', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png'];
var BASE = new URL('./', self.location.href).href;
var current = null;
var handed = null;
self.addEventListener('install', function (event) {
event.waitUntil(caches.open(SHELL_CACHE)
.then(function (c) { return c.addAll(SHELL_FILES.map(function (f) { return new Request(f, { cache: 'reload' }); })); })
.then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (event) {
event.waitUntil(caches.keys().then(function (keys) {
return Promise.all(keys.filter(function (k) { return k.indexOf('cp-shell-') === 0 && k !== SHELL_CACHE; }).map(function (k) { return caches.delete(k); }));
}).then(function () { return self.clients.claim(); }));
});
self.addEventListener('message', function (event) {
var data = event.data;
var reply = function (msg) { if (event.ports && event.ports[0]) event.ports[0].postMessage(msg); };
if (data === 'locked') { current = null; handed = null; reply({ ok: true }); return; }
if (data === 'unlocked') { current = null; reply({ ok: true }); return; }
if (data && data.type === 'session') {
current = null;
handed = CP.fromStored(data.session);
event.waitUntil((handed ? CP.saveSession(handed).then(function () { return true; }, function () { return false; }) : Promise.resolve(false))
.then(function (saved) { reply({ ok: !!handed, saved: saved, build: BUILD }); }));
return;
}
if (data === 'ping') reply({ ok: true, build: BUILD });
});
function cachedFetch(url) {
return caches.open(ENC_CACHE).then(function (cache) {
return cache.match(url).then(function (hit) {
if (hit) return hit;
return fetch(url).then(function (res) {
if (res.ok) cache.put(url, res.clone());
return res;
});
});
});
}
async function cleanOldFiles(files, version) {
var keep = {};
Object.keys(files).forEach(function (k) { keep[BASE + 'enc/' + files[k].id + '.bin'] = true; });
keep[BASE + 'enc/manifest-' + version + '.bin'] = true;
var cache = await caches.open(ENC_CACHE);
var reqs = await cache.keys();
await Promise.all(reqs.map(function (r) { return keep[r.url] ? null : cache.delete(r); }));
}
async function loadManifest(checkForUpdate) {
var session;
try { session = await CP.getSession(); } catch (e) { session = null; if (!handed) return { error: 'storage' }; }
if (!session && handed) session = handed;
if (!session) return { error: 'no-session' };
if (current && !checkForUpdate) return current;
var latest = checkForUpdate ? await CP.latestVersion(BASE) : null;
var versions = [];
if (latest) versions.push(latest);
if (session.version && versions.indexOf(session.version) === -1) versions.push(session.version);
if (!versions.length) return { error: 'offline' };
var reason = 'offline';
for (var i = 0; i < versions.length; i++) {
try {
var m;
try { m = await CP.openManifest(BASE, versions[i], session.masterRaw, cachedFetch); }
catch (e) {
if (e.code !== 'wrong-key') throw e;
session = await CP.refreshMaster(session, BASE);
if (handed) handed = session;
m = await CP.openManifest(BASE, versions[i], session.masterRaw, cachedFetch);
}
current = { version: m.version, files: m.files, key: await CP.importAes(session.masterRaw) };
if (session.version !== m.version) {
session.version = m.version;
if (handed) handed = session;
await CP.saveSession(session).catch(function () {});
cleanOldFiles(m.files, m.version).catch(function () {});
}
return current;
} catch (e) {
reason = e.code || 'error';
if (reason === 'no-access' || reason === 'password-changed') break;
}
}
return { error: reason };
}
async function serveApp(path, request) {
if (path === '' || path.endsWith('/')) path += 'index.html';
var m = await loadManifest(request.mode === 'navigate');
if (m.error) {
if (request.mode === 'navigate') return Response.redirect(BASE + '?locked=' + encodeURIComponent(m.error), 302);
return new Response('Locked: ' + m.error, { status: 403 });
}
var entry = m.files[decodeURIComponent(path)];
if (!entry) return new Response('Not found', { status: 404 });
var res = await cachedFetch(BASE + 'enc/' + entry.id + '.bin');
if (!res.ok) return new Response('Missing file', { status: 502 });
var body = await CP.decrypt(m.key, new Uint8Array(await res.arrayBuffer()));
return new Response(body, { headers: { 'Content-Type': entry.type, 'Cache-Control': 'no-store' } });
}
async function serveShell(request) {
var cache = await caches.open(SHELL_CACHE);
var cached = await cache.match(request, { ignoreSearch: true });
if (cached) return cached;
try {
var res = await fetch(request);
if (res.ok) cache.put(request, res.clone());
return res;
} catch (e) { return new Response('Offline', { status: 503 }); }
}
self.addEventListener('fetch', function (event) {
var req = event.request;
if (req.method !== 'GET' || !req.url.startsWith(BASE)) return;
var rel = req.url.slice(BASE.length).split(/[?#]/)[0];
if (rel === 'app' || rel.indexOf('app/') === 0) {
if (rel === 'app') { event.respondWith(Response.redirect(BASE + 'app/', 302)); return; }
event.respondWith(serveApp(rel.slice(4), req).catch(function () {
if (req.mode === 'navigate') return Response.redirect(BASE + '?locked=error', 302);
return new Response('Could not open the game.', { status: 503 });
}));
return;
}
if (rel === 'manifest.webmanifest' && /[?&]login=/.test(req.url)) { event.respondWith(serveManifestWithLogin(req)); return; }
if (SHELL_FILES.indexOf(rel === '' ? './' : rel) !== -1) event.respondWith(serveShell(req));
});
async function serveManifestWithLogin(request) {
var login = (/[?&]login=([^&]+)/.exec(request.url) || [])[1] || '';
var base = await serveShell(new Request(BASE + 'manifest.webmanifest'));
try {
var m = JSON.parse(await base.text());
m.start_url = './?login=' + login + '&open=1';
return new Response(JSON.stringify(m), { headers: { 'Content-Type': 'application/manifest+json' } });
} catch (e) { return serveShell(new Request(BASE + 'manifest.webmanifest')); }
}
