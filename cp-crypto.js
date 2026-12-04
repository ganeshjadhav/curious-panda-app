/* CuriousPanda unlock helpers, shared by the unlock page and the service worker.
   Plain script (no modules) so the service worker can load it with importScripts.

   Keys are kept on this device as base64 text, in IndexedDB and in Cache Storage, and turned into
   CryptoKeys when used. The unlock page also hands the keys straight to the service worker, because
   iPhone Safari doesn't always let the worker see what the page just saved. */
(function (g) {
  'use strict';
  var subtle = g.crypto.subtle;
  var te = new TextEncoder();
  var DB_NAME = 'curiouspanda';
  var STORE = 'keys';
  var SESSION = 'session';

  function unb64(text) {
    var bin = atob(text);
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  async function decrypt(key, blob) {
    var bytes = blob instanceof Uint8Array ? blob : new Uint8Array(blob);
    var plain = await subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12) }, key, bytes.slice(12));
    return new Uint8Array(plain);
  }

  async function passwordKey(password, salt, iterations) {
    var base = await subtle.importKey('raw', te.encode(password), 'PBKDF2', false, ['deriveKey']);
    return subtle.deriveKey(
      { name: 'PBKDF2', hash: 'SHA-256', salt: salt, iterations: iterations },
      base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  }

  function importAes(raw) {
    return subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']);
  }

  async function sha256Hex(text) {
    var d = new Uint8Array(await subtle.digest('SHA-256', te.encode(text)));
    var s = '';
    for (var i = 0; i < d.length; i++) s += d[i].toString(16).padStart(2, '0');
    return s;
  }

  function normalize(id) { return String(id).trim().toLowerCase(); }

  function codedError(code, detail) { var e = new Error(detail || code); e.code = code; return e; }

  function openDb() {
    return new Promise(function (resolve, reject) {
      var req;
      try { req = indexedDB.open(DB_NAME, 1); } catch (e) { reject(codedError('storage')); return; }
      req.onupgradeneeded = function () { req.result.createObjectStore(STORE); };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(codedError('storage', req.error && req.error.message)); };
    });
  }

  async function tx(mode, fn) {
    var db = await openDb();
    return new Promise(function (resolve, reject) {
      var t = db.transaction(STORE, mode);
      var req = fn(t.objectStore(STORE));
      t.oncomplete = function () { db.close(); resolve(req ? req.result : undefined); };
      t.onerror = function () { db.close(); reject(codedError('storage', t.error && t.error.message)); };
      t.onabort = function () { db.close(); reject(codedError('storage', t.error && t.error.message)); };
    });
  }

  function b64(bytes) {
    var s = '';
    for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s);
  }

  // Key bytes from whatever a browser hands back: base64 text (current format), a typed array,
  // an ArrayBuffer or a plain array. Safari doesn't always give back the same type it was given.
  function toBytes(v) {
    if (typeof v === 'string') { try { return unb64(v); } catch (e) { return null; } }
    if (!v || typeof v !== 'object') return null;
    if (ArrayBuffer.isView(v)) return new Uint8Array(v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength));
    if (Object.prototype.toString.call(v) === '[object ArrayBuffer]') return new Uint8Array(v.slice(0));
    if (Array.isArray(v)) return new Uint8Array(v);
    return null;
  }

  // Stored form: keys as base64 text, which every browser stores and reads back unchanged.
  function toStored(session) {
    return { playerId: session.playerId, keyFile: session.keyFile, version: session.version, unlocked: session.unlocked,
      personalKey: b64(session.personalRaw), masterKey: b64(session.masterRaw) };
  }

  // A usable session has both 32-byte keys. Sessions from versions before 0.3.2 (CryptoKey objects) don't count.
  function fromStored(s) {
    if (!s || typeof s !== 'object') return null;
    var personal = toBytes(s.personalKey !== undefined ? s.personalKey : s.personalRaw);
    var master = toBytes(s.masterKey !== undefined ? s.masterKey : s.masterRaw);
    if (!personal || !master || personal.length !== 32 || master.length !== 32 || !s.keyFile) return null;
    return { playerId: s.playerId, keyFile: s.keyFile, version: s.version, unlocked: s.unlocked, personalRaw: personal, masterRaw: master };
  }

  // The session is kept in two places, IndexedDB and Cache Storage, so either one is enough.
  var SESSION_CACHE = 'cp-session';
  var HERE = (g.document && g.document.currentScript && g.document.currentScript.src) || g.location.href; // this script sits at the site root
  var SESSION_URL = new URL('./__cp-session', HERE).href;

  async function cacheGet() {
    try {
      var hit = await (await caches.open(SESSION_CACHE)).match(SESSION_URL);
      return hit ? await hit.json() : null;
    } catch (e) { return null; }
  }
  async function cachePut(stored) {
    try {
      await (await caches.open(SESSION_CACHE)).put(SESSION_URL, new Response(JSON.stringify(stored), { headers: { 'Content-Type': 'application/json' } }));
      return true;
    } catch (e) { return false; }
  }
  async function cacheDelete() { try { await caches.delete(SESSION_CACHE); } catch (e) { /* nothing stored */ } }

  async function getSession() {
    var fromDb = null, dbError = null;
    try { fromDb = fromStored(await tx('readonly', function (st) { return st.get(SESSION); })); }
    catch (e) { dbError = e; }
    if (fromDb) return fromDb;
    var fromCache = fromStored(await cacheGet());
    if (fromCache) return fromCache;
    if (dbError) throw dbError;
    return null;
  }

  async function saveSession(v) {
    var stored = toStored(v);
    var ok = await cachePut(stored);
    try { await tx('readwrite', function (s) { return s.put(stored, SESSION); }); ok = true; }
    catch (e) { if (!ok) throw e; }
  }

  async function lock() {
    await cacheDelete();
    try { await tx('readwrite', function (s) { return s.delete(SESSION); }); } catch (e) { /* nothing stored */ }
  }

  async function fetchKeyFile(base, keyFile) {
    var res;
    try { res = await fetch(base + 'keys/' + keyFile + '.json', { cache: 'no-store' }); }
    catch (e) { throw codedError('offline'); }
    if (res.status === 404) throw codedError('no-access');
    if (!res.ok) throw codedError('offline');
    return res.json();
  }

  async function latestVersion(base) {
    try {
      var res = await fetch(base + 'version.json', { cache: 'no-store' });
      if (res.ok) return (await res.json()).version;
    } catch (e) { /* offline */ }
    return null;
  }

  // Opens the encrypted list of game files for a version with the given master key bytes.
  async function openManifest(base, version, masterRaw, fetcher) {
    var res = await (fetcher || fetch)(base + 'enc/manifest-' + version + '.bin');
    if (!res.ok) throw codedError('missing-files', 'manifest ' + version + ' ' + res.status);
    var blob = new Uint8Array(await res.arrayBuffer());
    var data;
    try { data = await decrypt(await importAes(masterRaw), blob); }
    catch (e) { throw codedError('wrong-key'); }
    return JSON.parse(new TextDecoder().decode(data));
  }

  // Password -> personal key -> master key. Checks the game files open, then stores the keys.
  async function unlock(playerId, password, base) {
    var id = normalize(playerId);
    var keyFile = await sha256Hex('curiouspanda:' + id);
    var sealed;
    try { sealed = await fetchKeyFile(base, keyFile); }
    catch (e) { throw codedError(e.code === 'no-access' ? 'bad-login' : e.code); }
    var personalRaw;
    try {
      var pk = await passwordKey(password, unb64(sealed.salt), sealed.iterations);
      personalRaw = await decrypt(pk, unb64(sealed.wrappedPersonalKey));
    } catch (e) { throw codedError('bad-login'); }
    var masterRaw = await decrypt(await importAes(personalRaw), unb64(sealed.wrappedMasterKey));
    var version = await latestVersion(base);
    if (!version) throw codedError('offline');
    var manifest = await openManifest(base, version, masterRaw, function (u) { return fetch(u, { cache: 'no-store' }); });
    var session = { playerId: id, keyFile: keyFile, personalRaw: personalRaw, masterRaw: masterRaw, version: manifest.version, unlocked: new Date().toISOString() };
    g.CP.lastSession = session;
    await saveSession(session);
    return { playerId: id, version: manifest.version };
  }

  // After a release with a new master key: fetch this player's key file again and open the
  // new master key with the stored personal key. No password needed.
  async function refreshMaster(session, base) {
    var sealed = await fetchKeyFile(base, session.keyFile);
    var masterRaw;
    try { masterRaw = await decrypt(await importAes(session.personalRaw), unb64(sealed.wrappedMasterKey)); }
    catch (e) { throw codedError('password-changed'); }
    session.masterRaw = masterRaw;
    await saveSession(session);
    return session;
  }

  g.CP = {
    decrypt: decrypt, importAes: importAes, unlock: unlock, refreshMaster: refreshMaster, openManifest: openManifest,
    latestVersion: latestVersion, getSession: getSession, saveSession: saveSession, lock: lock,
    toStored: toStored, fromStored: fromStored,
  };
})(self);
