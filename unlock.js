/* Unlock page: check the password, store the keys on this device, then open the app. */
(function () {
  'use strict';
  var BASE = new URL('./', location.href).href;
  var form = document.getElementById('unlock');
  var player = document.getElementById('player');
  var password = document.getElementById('password');
  var show = document.getElementById('show');
  var go = document.getElementById('go');
  var msg = document.getElementById('msg');
  var pandaImg = document.getElementById('panda');

  var REASONS = {
    'no-session': 'Unlock to play.',
    'password-changed': 'Your password was changed. Unlock again with your new password.',
    'no-access': 'This player can no longer open the game. Ask your admin.',
    'wrong-key': 'The game was updated in a way this device can’t open. Unlock again.',
    'missing-files': 'Some game files are missing on the server. Ask your admin to publish again.',
    'offline': 'Couldn’t reach the game files. Connect to the internet and try again.',
    'storage': 'This browser isn’t letting the game save on this device (private browsing?). Open it in a normal window.',
    'error': 'Something went wrong opening the game. Unlock again.',
  };

  function say(text, ok) {
    msg.textContent = text;
    msg.classList.toggle('ok', !!ok);
  }

  function busy(on) {
    go.disabled = on;
    go.textContent = on ? 'Unlocking…' : 'Unlock';
    pandaImg.classList.toggle('busy', on);
  }

  function supported() {
    return 'serviceWorker' in navigator && window.crypto && crypto.subtle && 'indexedDB' in window;
  }

  async function serviceWorkerReady() {
    await navigator.serviceWorker.register('sw.js', { scope: './', updateViaCache: 'none' });
    await navigator.serviceWorker.ready;
    if (navigator.serviceWorker.controller) return true;
    // First visit: wait until the worker takes control of this page.
    return new Promise(function (resolve) {
      var done = false;
      navigator.serviceWorker.addEventListener('controllerchange', function () { if (!done) { done = true; resolve(true); } });
      setTimeout(function () { if (!done) { done = true; resolve(!!navigator.serviceWorker.controller); } }, 5000);
    });
  }

  // Sends a message to the service worker and waits (briefly) for its answer.
  function tellWorker(data) {
    var worker = navigator.serviceWorker.controller;
    if (!worker) return Promise.resolve(null);
    return new Promise(function (resolve) {
      var channel = new MessageChannel();
      var timer = setTimeout(function () { resolve(null); }, 4000);
      channel.port1.onmessage = function (e) { clearTimeout(timer); resolve(e.data); };
      worker.postMessage(data, [channel.port2]);
    });
  }

  // Hands the keys straight to the service worker. iPhone Safari doesn't always let the
  // worker see what this page just saved, so we don't rely on storage alone.
  async function handOver(session) {
    return tellWorker({ type: 'session', session: CP.toStored(session) });
  }

  async function openApp(session) {
    var controlled = await serviceWorkerReady();
    if (!controlled) {
      // Reload once so the worker takes over; if that already happened, say so instead of looping.
      var last = 0;
      try { last = Number(sessionStorage.getItem('cp-reloaded') || 0); sessionStorage.setItem('cp-reloaded', String(Date.now())); } catch (e) { /* private mode */ }
      if (Date.now() - last < 15000) { say(REASONS.storage); busy(false); return; }
      location.replace(BASE + '?open=1');
      return;
    }
    session = session || await CP.getSession();
    if (session) await handOver(session);
    try { sessionStorage.setItem('cp-opening', String(Date.now())); } catch (e) { /* private mode */ }
    location.replace(BASE + 'app/');
  }

  // True if we already tried to open the game in the last few seconds (stops a loop).
  function triedJustNow() {
    try { return Date.now() - Number(sessionStorage.getItem('cp-opening') || 0) < 8000; } catch (e) { return false; }
  }

  // Keep the game's storage from being cleared by the browser, and save the password with the
  // phone's password manager, so the game doesn't ask for it again.
  async function rememberLogin(id, pw) {
    try { if (navigator.storage && navigator.storage.persist) await navigator.storage.persist(); } catch (e) { /* not supported */ }
    try { localStorage.setItem('cp-player', id); } catch (e) { /* private mode */ }
    try {
      if (window.PasswordCredential && navigator.credentials) {
        await Promise.race([navigator.credentials.store(new PasswordCredential({ id: id, password: pw, name: id })),
          new Promise(function (r) { setTimeout(r, 3000); })]);
      }
    } catch (e) { /* the browser said no */ }
  }

  // If the keys are gone but the phone saved the password, unlock without asking.
  async function savedLogin() {
    try {
      if (!window.PasswordCredential || !navigator.credentials) return null;
      var cred = await Promise.race([navigator.credentials.get({ password: true, mediation: 'optional' }),
        new Promise(function (r) { setTimeout(function () { r(null); }, 4000); })]);
      return cred && cred.password ? cred : null;
    } catch (e) { return null; }
  }

  async function autoUnlock() {
    var cred = await savedLogin();
    if (!cred) return false;
    player.value = cred.id;
    busy(true);
    say('Signing you in…', true);
    try {
      await CP.unlock(cred.id, cred.password, BASE);
      say('Unlocked! Opening your game…', true);
      await openApp(await CP.getSession().catch(function () { return null; }) || CP.lastSession);
      return true;
    } catch (e) {
      busy(false);
      say(e && e.code === 'bad-login' ? 'Your saved password no longer works. Enter your new one.' : '');
      return false;
    }
  }

  show.addEventListener('click', function () {
    var visible = password.type === 'text';
    password.type = visible ? 'password' : 'text';
    show.textContent = visible ? 'Show' : 'Hide';
    show.setAttribute('aria-pressed', String(!visible));
  });

  form.addEventListener('submit', async function (event) {
    event.preventDefault();
    if (!player.value.trim() || !password.value) { say('Enter your player name and password.'); return; }
    busy(true);
    say('');
    try {
      await CP.unlock(player.value, password.value, BASE);
      await rememberLogin(player.value.trim(), password.value);
      password.value = '';
      say('Unlocked! Opening your game…', true);
      await openApp(await CP.getSession().catch(function () { return null; }) || CP.lastSession);
    } catch (err) {
      var code = err && err.code;
      if (code === 'bad-login') say('That player name and password don’t match.');
      else say(REASONS[code] || 'Something went wrong. Try again.');
      busy(false);
    }
  });

  (async function start() {
    if (!supported()) {
      say('This browser can’t run CuriousPanda. Try a recent Chrome, Safari, Edge or Firefox.');
      go.disabled = true;
      return;
    }
    var params = new URLSearchParams(location.search);
    var locked = params.get('locked');
    try {
      await serviceWorkerReady();
      var session = await CP.getSession();
      if (locked === 'no-session' && session && !triedJustNow()) {
        // The keys are on this device but the worker didn't find them: hand them over and try again.
        say('Opening your game…', true);
        await openApp(session);
        return;
      }
      if (locked === 'no-session' && !session && await autoUnlock()) return;
      if (locked) {
        if (locked === 'no-session' && session) {
          say('This browser isn’t letting the game read its saved keys. Unlock again; if it keeps happening, close the tab and open the game fresh. (code: keys-not-seen)');
          if (!player.value) player.value = session.playerId;
          (player.value ? password : player).focus();
          return;
        }
        if (locked === 'password-changed' || locked === 'no-access' || locked === 'wrong-key' || locked === 'error') await CP.lock();
        if (navigator.serviceWorker.controller) navigator.serviceWorker.controller.postMessage('locked');
        say(REASONS[locked] || REASONS.error);
        if (session && session.playerId && !player.value) player.value = session.playerId;
      } else if (session) {
        say('Opening your game…', true);
        await openApp(session);
        return;
      } else if (params.has('signedout')) {
        say('Locked. Unlock again to play.', true);
      } else if (await autoUnlock()) {
        return;
      }
      if (!player.value) { try { player.value = localStorage.getItem('cp-player') || ''; } catch (e) { /* private mode */ } }
    } catch (e) {
      if (e && e.code === 'storage') say(REASONS.storage);
    }
    (player.value ? password : player).focus();
  })();
})();
