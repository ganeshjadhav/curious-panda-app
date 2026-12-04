/* CuriousPanda unlock helpers, shared by the unlock page and the service worker.
   Plain script (no modules) so the service worker can load it with importScripts.

   Keys are kept on this device as plain bytes in IndexedDB (every browser, Safari included,
   can store and read those from a service worker) and turned into CryptoKeys when used. */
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

  // A usable session has the key bytes. Sessions saved by older versions (CryptoKey objects) don't count.
  async function getSession() {
    var s = await tx('readonly', function (st) { return st.get(SESSION); });
    return s && s.masterRaw instanceof Uint8Array && s.personalRaw instanceof Uint8Array ? s : null;
  }
  function saveSession(v) { return tx('readwrite', function (s) { return s.put(v, SESSION); }); }
  function lock() { return tx('readwrite', function (s) { return s.delete(SESSION); }); }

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
    await saveSession({ playerId: id, keyFile: keyFile, personalRaw: personalRaw, masterRaw: masterRaw, version: manifest.version, unlocked: new Date().toISOString() });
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
  };
})(self);
