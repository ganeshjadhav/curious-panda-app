(function () {
'use strict';
(function () {
function stop(e) { e.preventDefault(); }
document.addEventListener('gesturestart', stop, { passive: false });
document.addEventListener('gesturechange', stop, { passive: false });
document.addEventListener('touchmove', function (e) { if (e.touches && e.touches.length > 1) e.preventDefault(); }, { passive: false });
try { if (screen.orientation && screen.orientation.lock) screen.orientation.lock('portrait').catch(function () {}); } catch (e) {  }
function phoneLandscape() {
var mm = window.matchMedia;
var landscape = mm ? mm('(orientation: landscape)').matches : window.innerWidth > window.innerHeight;
var touch = (mm && mm('(pointer: coarse)').matches) || 'ontouchstart' in window || (navigator.maxTouchPoints || 0) > 0;
return landscape && touch && window.innerHeight <= 540 && Math.min(window.innerWidth, window.innerHeight) <= 560;
}
function updateOrientation() { document.documentElement.classList.toggle('cp-landscape', phoneLandscape()); }
window.addEventListener('resize', updateOrientation);
window.addEventListener('orientationchange', function () { setTimeout(updateOrientation, 120); });
try { window.matchMedia('(orientation: landscape)').addEventListener('change', updateOrientation); } catch (e) {  }
updateOrientation();
})();
(function () {
var box = document.getElementById('install');
if (!box) return;
var titleEl = document.getElementById('install-title');
var stepsEl = document.getElementById('install-steps');
var btn = document.getElementById('install-btn');
var mm = window.matchMedia;
var standalone = (mm && mm('(display-mode: standalone)').matches) || window.navigator.standalone === true;
if (standalone) return;
var ua = navigator.userAgent || '';
var isIOS = /iphone|ipad|ipod/i.test(ua) || (/Macintosh/.test(ua) && (navigator.maxTouchPoints || 0) > 1);
var isAndroid = /android/i.test(ua);
if (isIOS) {
titleEl.textContent = 'Add CuriousPanda to your Home Screen';
stepsEl.textContent = 'In Safari, tap the Share button at the bottom, then “Add to Home Screen”. Open the game from its new icon so it stays unlocked and works offline.';
box.hidden = false;
} else if (isAndroid) {
titleEl.textContent = 'Install CuriousPanda';
stepsEl.textContent = 'Tap the ⋮ menu in the top corner, then “Install app” (or “Add to Home screen”). Open it from the icon so it works offline.';
box.hidden = false;
}
var deferred = null;
window.addEventListener('beforeinstallprompt', function (e) {
e.preventDefault();
deferred = e;
titleEl.textContent = 'Install CuriousPanda';
stepsEl.textContent = 'Install the game so it works offline and stays unlocked on this device.';
btn.hidden = false;
box.hidden = false;
});
btn.addEventListener('click', function () {
if (!deferred) return;
deferred.prompt();
var choice = deferred.userChoice;
if (choice && choice.then) choice.then(function () { deferred = null; btn.hidden = true; });
});
window.addEventListener('appinstalled', function () { box.hidden = true; });
})();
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
'devlimit': 'This phone is over the device limit for this player. Ask your admin to remove an old device, then unlock again.',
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
return new Promise(function (resolve) {
var done = false;
navigator.serviceWorker.addEventListener('controllerchange', function () { if (!done) { done = true; resolve(true); } });
setTimeout(function () { if (!done) { done = true; resolve(!!navigator.serviceWorker.controller); } }, 5000);
});
}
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
async function handOver(session) {
return CP.handToWorker(session);
}
async function openApp(session) {
var controlled = await serviceWorkerReady();
if (!controlled) {
var last = 0;
try { last = Number(sessionStorage.getItem('cp-reloaded') || 0); sessionStorage.setItem('cp-reloaded', String(Date.now())); } catch (e) {  }
if (Date.now() - last < 15000) { say(REASONS.storage); busy(false); return; }
location.replace(BASE + '?open=1');
return;
}
session = session || await CP.getSession();
if (session) await handOver(session);
try { sessionStorage.setItem('cp-opening', String(Date.now())); } catch (e) {  }
location.replace(BASE + 'app/');
}
function triedJustNow() {
try { return Date.now() - Number(sessionStorage.getItem('cp-opening') || 0) < 8000; } catch (e) { return false; }
}
function encCred(o) { try { return btoa(unescape(encodeURIComponent(JSON.stringify(o)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); } catch (e) { return ''; } }
function decCred(s) { try { return JSON.parse(decodeURIComponent(escape(atob(String(s).replace(/-/g, '+').replace(/_/g, '/'))))); } catch (e) { return null; } }
function readCreds(s) {
var u = /[?#&]u=([^&]+)/.exec(s), k = /[?#&]k=([^&]+)/.exec(s);
if (u && k) { try { return { u: decodeURIComponent(u[1]), k: decodeURIComponent(k[1]) }; } catch (e) { return null; } }
var m = /[?#&]login=([^&]+)/.exec(s);
return m ? decCred(m[1]) : null;
}
function saveCred(id, pw) { try { localStorage.setItem('cp-cred', encCred({ u: id, k: pw })); } catch (e) {  } }
function readStoredCred() { try { var v = localStorage.getItem('cp-cred'); return v ? decCred(v) : null; } catch (e) { return null; } }
function clearCreds() { try { localStorage.removeItem('cp-cred'); } catch (e) {  } }
async function rememberLogin(id, pw) {
try { if (navigator.storage && navigator.storage.persist) await navigator.storage.persist(); } catch (e) {  }
try { localStorage.setItem('cp-player', id); } catch (e) {  }
saveCred(id, pw);
try {
if (window.PasswordCredential && navigator.credentials) {
await Promise.race([navigator.credentials.store(new PasswordCredential({ id: id, password: pw, name: id })),
new Promise(function (r) { setTimeout(r, 3000); })]);
}
} catch (e) {  }
}
async function savedLogin() {
try {
if (window.PasswordCredential && navigator.credentials) {
var cred = await Promise.race([navigator.credentials.get({ password: true, mediation: 'optional' }),
new Promise(function (r) { setTimeout(function () { r(null); }, 4000); })]);
if (cred && cred.password) return cred;
}
} catch (e) {  }
var s = readStoredCred();
return s && s.u && s.k ? { id: s.u, password: s.k } : null;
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
async function showSaved(exclude) {
var box = document.getElementById('saved');
var list = document.getElementById('saved-list');
var people = [];
try { people = (await CP.listAccounts()).filter(function (a) { return a.playerId !== exclude; }); } catch (e) { people = []; }
list.innerHTML = '';
people.forEach(function (a) {
var b = document.createElement('button');
b.type = 'button'; b.className = 'saved-player';
var av = document.createElement('span'); av.className = 'av'; av.textContent = a.playerId.slice(0, 2).toUpperCase();
var name = document.createElement('span'); name.textContent = 'Play as ' + a.playerId;
b.appendChild(av); b.appendChild(name);
b.addEventListener('click', async function () {
busy(true); say('Opening ' + a.playerId + '’s game…', true);
try { await openApp(await CP.switchAccount(a.playerId)); }
catch (e) { busy(false); say('That player needs to unlock again.'); player.value = a.playerId; password.focus(); }
});
list.appendChild(b);
});
box.hidden = !people.length;
if (people.length) document.getElementById('form-title').textContent = 'Or unlock another player';
}
(async function start() {
if (!supported()) {
say('This browser can’t run CuriousPanda. Try a recent Chrome, Safari, Edge or Firefox.');
go.disabled = true;
return;
}
var params = new URLSearchParams(location.search);
var locked = params.get('locked');
try { var sc = localStorage.getItem('cp-cred'); var ml = document.querySelector('link[rel=manifest]'); if (sc && ml) ml.href = 'manifest.webmanifest?login=' + sc; } catch (e) {  }
var creds = readCreds(location.hash || '') || readCreds(location.search || '');
if (creds) {
try { history.replaceState(null, '', location.pathname); } catch (e) { location.hash = ''; }
if (creds.u && creds.k) {
try { await serviceWorkerReady(); } catch (e) {  }
player.value = creds.u; password.value = creds.k;
say('Signing you in…', true);
if (form.requestSubmit) form.requestSubmit(); else form.dispatchEvent(new Event('submit', { cancelable: true }));
return;
}
}
if (params.has('add')) {
try { await serviceWorkerReady(); } catch (e) {  }
document.getElementById('form-title').textContent = 'Add a player to this phone';
document.getElementById('cancel-add').hidden = false;
say('Enter the new player’s name and password. Everyone stays saved on this phone.', true);
player.focus();
return;
}
try {
await serviceWorkerReady();
var session = await CP.getSession();
if (locked === 'no-session' && session && !triedJustNow()) {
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
if ((locked === 'no-access' || locked === 'devlimit') && session) { try { await CP.forgetAccount(session.playerId); } catch (e) {  } }
if (locked === 'devlimit') { try { if (navigator.credentials && navigator.credentials.preventSilentAccess) await navigator.credentials.preventSilentAccess(); } catch (e) {  } }
clearCreds();
if (locked === 'password-changed' || locked === 'no-access' || locked === 'wrong-key' || locked === 'error') await CP.lock();
if (navigator.serviceWorker.controller) navigator.serviceWorker.controller.postMessage('locked');
say(REASONS[locked] || REASONS.error);
if (session && session.playerId && !player.value) player.value = session.playerId;
} else if (session) {
say('Opening your game…', true);
await openApp(session);
return;
} else if (params.has('signedout')) {
clearCreds();
say('Locked. Unlock again to play.', true);
} else if (await autoUnlock()) {
return;
}
if (!player.value) { try { player.value = localStorage.getItem('cp-player') || ''; } catch (e) {  } }
await showSaved(locked === 'password-changed' && session ? session.playerId : null);
} catch (e) {
if (e && e.code === 'storage') say(REASONS.storage);
}
(player.value ? password : player).focus();
})();
})();
