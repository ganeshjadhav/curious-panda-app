/* CuriousPanda unlock helpers, shared by the unlock page and the service worker.
   Plain script (no modules) so the service worker can load it with importScripts. */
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

  // Keys are stored as non-extractable CryptoKey objects: usable on this device, not readable.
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

  function openDb() {
    return new Promise(function (resolve, reject) {
      var req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = function () { req.result.createObjectStore(STORE); };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
  }

  async function tx(mode, fn) {
    var db = await openDb();
    return new Promise(function (resolve, reject) {
      var t = db.transaction(STORE, mode);
      var req = fn(t.objectStore(STORE));
      t.oncomplete = function () { db.close(); resolve(req ? req.result : undefined); };
      t.onerror = function () { db.close(); reject(t.error); };
      t.onabort = function () { db.close(); reject(t.error); };
    });
  }

  function getSession() { return tx('readonly', function (s) { return s.get(SESSION); }); }
  function saveSession(v) { return tx('readwrite', function (s) { return s.put(v, SESSION); }); }
  function lock() { return tx('readwrite', function (s) { return s.delete(SESSION); }); }

  function codedError(code) { var e = new Error(code); e.code = code; return e; }

  async function fetchKeyFile(base, keyFile) {
    var res;
    try { res = await fetch(base + 'keys/' + keyFile + '.json', { cache: 'no-store' }); }
    catch (e) { throw codedError('offline'); }
    if (res.status === 404) throw codedError('no-access');
    if (!res.ok) throw codedError('offline');
    return res.json();
  }

  // Password -> personal key -> master key. Stores both keys on this device.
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
    var personal = await importAes(personalRaw);
    var master = await importAes(await decrypt(personal, unb64(sealed.wrappedMasterKey)));
    await saveSession({ playerId: id, keyFile: keyFile, personal: personal, master: master, unlocked: new Date().toISOString() });
    return id;
  }

  // After a new release with a new master key: fetch the player's key file again and
  // open the new master key with the stored personal key. No password needed.
  async function refreshMaster(session, base) {
    var sealed = await fetchKeyFile(base, session.keyFile);
    var master = await importAes(await decrypt(session.personal, unb64(sealed.wrappedMasterKey)));
    session.master = master;
    await saveSession(session);
    return session;
  }

  g.CP = {
    decrypt: decrypt, unlock: unlock, refreshMaster: refreshMaster,
    getSession: getSession, saveSession: saveSession, lock: lock,
  };
})(self);
