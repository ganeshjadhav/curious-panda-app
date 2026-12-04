/* CuriousPanda service worker.
   Serves the app from ./app/ by decrypting the files in ./enc/ on this device.
   Encrypted files are cached, so the game keeps working offline. */
'use strict';
importScripts('cp-crypto.js');

var SHELL_CACHE = 'cp-shell-v1';
var ENC_CACHE = 'cp-enc-v1';
var SHELL_FILES = ['./', 'index.html', 'unlock.js', 'unlock.css', 'cp-crypto.js', 'icon.svg', 'manifest.webmanifest'];
var BASE = new URL('./', self.location.href).href;

var current = null; // { version, files, master } for the open manifest

self.addEventListener('install', function (event) {
  event.waitUntil(caches.open(SHELL_CACHE)
    .then(function (c) { return c.addAll(SHELL_FILES); })
    .then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (event) {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('message', function (event) {
  if (event.data === 'locked') current = null;
});

async function latestVersion() {
  try {
    var res = await fetch(BASE + 'version.json', { cache: 'no-store' });
    if (res.ok) return (await res.json()).version;
  } catch (e) { /* offline */ }
  return null;
}

// Encrypted files never change once published (new content gets a new name), so cache-first.
async function fetchEncrypted(name) {
  var url = BASE + 'enc/' + name;
  var cache = await caches.open(ENC_CACHE);
  var res = await cache.match(url);
  if (!res) {
    res = await fetch(url);
    if (!res.ok) throw new Error('missing ' + name);
    await cache.put(url, res.clone());
  }
  return new Uint8Array(await res.arrayBuffer());
}

async function openManifest(session, version) {
  var blob = await fetchEncrypted('manifest-' + version + '.bin');
  var data;
  try {
    data = await CP.decrypt(session.master, blob);
  } catch (e) {
    // New release with a new master key: get it with this device's personal key.
    session = await CP.refreshMaster(session, BASE);
    data = await CP.decrypt(session.master, blob);
  }
  var m = JSON.parse(new TextDecoder().decode(data));
  return { version: m.version, files: m.files, master: session.master };
}

async function cleanOldFiles(files, version) {
  var keep = { };
  Object.keys(files).forEach(function (k) { keep[BASE + 'enc/' + files[k].id + '.bin'] = true; });
  keep[BASE + 'enc/manifest-' + version + '.bin'] = true;
  var cache = await caches.open(ENC_CACHE);
  var reqs = await cache.keys();
  await Promise.all(reqs.map(function (r) { return keep[r.url] ? null : cache.delete(r); }));
}

async function loadManifest(checkForUpdate) {
  var session = await CP.getSession();
  if (!session) return null;
  if (current && !checkForUpdate) return current;
  var latest = checkForUpdate ? await latestVersion() : null;
  var tryVersions = [];
  if (latest) tryVersions.push(latest);
  if (session.version && session.version !== latest) tryVersions.push(session.version);
  for (var i = 0; i < tryVersions.length; i++) {
    try {
      current = await openManifest(session, tryVersions[i]);
      if (session.version !== current.version) {
        var fresh = await CP.getSession();
        if (fresh) { fresh.version = current.version; fresh.master = current.master; await CP.saveSession(fresh); }
        cleanOldFiles(current.files, current.version).catch(function () {});
      }
      return current;
    } catch (e) { /* try the next version, e.g. the last one that worked offline */ }
  }
  return null;
}

async function serveApp(path, request) {
  if (path === '' || path.endsWith('/')) path += 'index.html';
  var m = await loadManifest(request.mode === 'navigate');
  if (!m) return Response.redirect(BASE + '?locked=1', 302);
  var entry = m.files[decodeURIComponent(path)];
  if (!entry) return new Response('Not found', { status: 404 });
  var body = await CP.decrypt(m.master, await fetchEncrypted(entry.id + '.bin'));
  return new Response(body, { headers: { 'Content-Type': entry.type, 'Cache-Control': 'no-store' } });
}

// Shell files: answer from cache at once, refresh in the background.
async function serveShell(request) {
  var cache = await caches.open(SHELL_CACHE);
  var cached = await cache.match(request, { ignoreSearch: true });
  var network = fetch(request).then(function (res) {
    if (res.ok) cache.put(request, res.clone());
    return res;
  }).catch(function () { return null; });
  return cached || (await network) || new Response('Offline', { status: 503 });
}

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET' || !req.url.startsWith(BASE)) return;
  var rel = req.url.slice(BASE.length).split(/[?#]/)[0];
  if (rel === 'app' || rel.indexOf('app/') === 0) {
    if (rel === 'app') { event.respondWith(Response.redirect(BASE + 'app/', 302)); return; }
    event.respondWith(serveApp(rel.slice(4), req).catch(function () {
      return new Response('Could not open the game. Try again when online.', { status: 503 });
    }));
    return;
  }
  if (SHELL_FILES.indexOf(rel === '' ? './' : rel) !== -1) event.respondWith(serveShell(req));
});
