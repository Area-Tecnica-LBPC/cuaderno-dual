// Avisos (notificaciones push) con Firebase Cloud Messaging.
// Si config.js no tiene FIREBASE y VAPID_KEY, esta parte se oculta y la app funciona igual.
(function () {
'use strict';
const CFG = window.APP_CONFIG || {};
const KEY = 'dual:pushtoken';
let iniciado = false;

function configurado() {
  const f = CFG.FIREBASE;
  return !!(f && f.apiKey && f.projectId && f.messagingSenderId && f.appId && CFG.VAPID_KEY &&
    String(f.apiKey).indexOf('PEGA') < 0 && String(CFG.VAPID_KEY).indexOf('PEGA') < 0);
}
function esIos() { return /iphone|ipad|ipod/i.test(navigator.userAgent); }
function instalada() { return (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true; }
function guardado() { try { return localStorage.getItem(KEY) || ''; } catch (e) { return ''; } }
function guardar(t) { try { if (t) localStorage.setItem(KEY, t); else localStorage.removeItem(KEY); } catch (e) {} }

// 'oculto' | 'instalar' | 'bloqueado' | 'activo' | 'inactivo'
function estado() {
  if (!configurado()) return 'oculto';
  if (esIos() && !instalada()) return 'instalar';
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return 'oculto';
  if (Notification.permission === 'denied') return 'bloqueado';
  if (Notification.permission === 'granted' && guardado()) return 'activo';
  return 'inactivo';
}

async function obtenerToken() {
  if (!iniciado) {
    if (!window.firebase || !firebase.messaging) throw new Error('No se cargó el servicio de avisos.');
    firebase.initializeApp(CFG.FIREBASE);
    iniciado = true;
  }
  const reg = await navigator.serviceWorker.ready;
  const t = await firebase.messaging().getToken({ vapidKey: CFG.VAPID_KEY, serviceWorkerRegistration: reg });
  if (!t) throw new Error('No se pudo activar los avisos en este teléfono.');
  return t;
}

async function activar(api) {
  if (!configurado()) throw new Error('Los avisos aún no están configurados.');
  const permiso = await Notification.requestPermission();
  if (permiso !== 'granted') throw new Error('No diste permiso para mostrar avisos. Puedes cambiarlo en los ajustes del navegador.');
  const t = await obtenerToken();
  const r = await api('registrarPush', { token: t, plataforma: esIos() ? 'ios' : /android/i.test(navigator.userAgent) ? 'android' : 'web' });
  if (!r.ok) throw new Error(r.error || 'No se pudo registrar este teléfono.');
  guardar(t);
}

async function desactivar(api) {
  const t = guardado();
  guardar('');
  if (t) { try { await api('quitarPush', { token: t }); } catch (e) {} }
}

// Al entrar: si ya había permiso, vuelve a registrar el teléfono con el usuario actual (en silencio).
async function sincronizar(api) {
  try {
    if (estado() !== 'activo') return;
    const t = await obtenerToken();
    const r = await api('registrarPush', { token: t, plataforma: 'web' });
    if (r.ok) guardar(t);
  } catch (e) {}
}

window.Push = { estado: estado, activar: activar, desactivar: desactivar, sincronizar: sincronizar };
})();
