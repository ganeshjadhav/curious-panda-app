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

  function say(text, ok) {
    msg.textContent = text;
    msg.classList.toggle('ok', !!ok);
  }

  function supported() {
    return 'serviceWorker' in navigator && window.crypto && crypto.subtle && 'indexedDB' in window;
  }

  async function serviceWorkerReady() {
    await navigator.serviceWorker.register('sw.js', { scope: './' });
    await navigator.serviceWorker.ready;
    if (navigator.serviceWorker.controller) return;
    // First visit: wait until the worker takes control of this page.
    await new Promise(function (resolve) {
      var done = false;
      navigator.serviceWorker.addEventListener('controllerchange', function () { if (!done) { done = true; resolve(); } });
      setTimeout(function () { if (!done) { done = true; resolve(); } }, 4000);
    });
  }

  function openApp() { location.replace(BASE + 'app/'); }

  show.addEventListener('click', function () {
    var visible = password.type === 'text';
    password.type = visible ? 'password' : 'text';
    show.textContent = visible ? 'Show' : 'Hide';
    show.setAttribute('aria-pressed', String(!visible));
  });

  form.addEventListener('submit', async function (event) {
    event.preventDefault();
    if (!player.value.trim() || !password.value) { say('Enter your player name and password.'); return; }
    go.disabled = true;
    go.textContent = 'Unlocking…';
    say('');
    try {
      await CP.unlock(player.value, password.value, BASE);
      password.value = '';
      say('Unlocked! Opening your game…', true);
      await serviceWorkerReady();
      openApp();
    } catch (err) {
      var code = err && err.code;
      if (code === 'bad-login') say("That player name and password don't match.");
      else if (code === 'offline') say("Couldn't reach the game files. Check your internet and try again.");
      else say('Something went wrong. Try again.');
      go.disabled = false;
      go.textContent = 'Unlock';
    }
  });

  (async function start() {
    if (!supported()) {
      say('This browser can’t run CuriousPanda. Try a recent Chrome, Safari, Edge or Firefox.');
      go.disabled = true;
      return;
    }
    var params = new URLSearchParams(location.search);
    try {
      var session = await CP.getSession();
      await serviceWorkerReady();
      if (session && !params.has('locked')) { openApp(); return; }
      if (session && params.has('locked')) {
        say("Couldn't open the game. If you're offline, connect and reload. If your password changed, unlock again.");
      } else if (params.has('signedout')) {
        say('Locked. Unlock again to play.', true);
      }
    } catch (e) { /* show the form */ }
    if (!player.value) player.focus();
  })();
})();
