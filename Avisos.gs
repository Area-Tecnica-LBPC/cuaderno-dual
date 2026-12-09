/**
 * Avisos (notificaciones push) con Firebase Cloud Messaging.
 *
 * Eventos:
 *  - Llega un cuaderno para revisar      -> aviso al profesor (todos los SUPERUSER)
 *  - El profesor devuelve un cuaderno    -> aviso al alumno
 *  - El profesor aprueba un cuaderno     -> aviso al alumno
 *
 * Configuración (una sola vez, ver LEEME.md): en Apps Script > Configuración del proyecto > Propiedades
 * de script, crea la propiedad FCM_SERVICIO y pega como valor el archivo JSON de la cuenta de servicio de Firebase.
 * Si esa propiedad no existe, los avisos simplemente no se envían y todo lo demás funciona igual.
 *
 * Los teléfonos registrados quedan en la pestaña DISPOSITIVOS (la crea la app sola).
 */

const AVISOS = { hoja: 'DISPOSITIVOS', propiedad: 'FCM_SERVICIO', maxPorUsuario: 5 };
const COLS_DISP = ['rol', 'clave', 'nombre', 'token', 'plataforma', 'actualizado'];
let COLA_AVISOS = [];

function hojaDispositivos(ss) {
  let sh = ss.getSheetByName(AVISOS.hoja);
  if (!sh) {
    sh = ss.insertSheet(AVISOS.hoja);
    sh.getRange(1, 1, sh.getMaxRows(), COLS_DISP.length).setNumberFormat('@');
    sh.getRange(1, 1, 1, COLS_DISP.length).setValues([COLS_DISP.map(c => c.toUpperCase())]).setFontWeight('bold');
    sh.setFrozenRows(1);
    sh.getRange('A1').setNote('Teléfonos que activaron los avisos. La app los agrega y quita sola; no es necesario editarla.');
  }
  return sh;
}

function leerDispositivos(sh) {
  const ult = sh.getLastRow();
  if (ult < 2) return [];
  return sh.getRange(2, 1, ult - 1, COLS_DISP.length).getValues()
    .map(r => ({ rol: String(r[0]), clave: String(r[1]), nombre: String(r[2]), token: String(r[3]), plataforma: String(r[4]), actualizado: String(r[5]) }))
    .filter(d => d.token);
}

// Reescribe la tabla completa (más simple y seguro que borrar filas una por una)
function guardarDispositivos(sh, lista) {
  const ult = Math.max(sh.getLastRow(), 1);
  const filas = lista.map(d => [d.rol, d.clave, d.nombre, d.token, d.plataforma, d.actualizado]);
  while (filas.length < ult - 1) filas.push(['', '', '', '', '', '']); // limpia las filas sobrantes
  if (filas.length) sh.getRange(2, 1, filas.length, COLS_DISP.length).setValues(filas);
}

function claveAvisos(id) {
  if (id.rol === 'SUPER') return 'SUPER';
  if (id.rol === 'ENCARGADO') return claveEncargados(id.especialidad);
  return claveDestino(id.curso, id.nombre);
}

function claveDestino(curso, nombre) { return claveCurso(curso) + '|' + k(nombre); }

function recortar(s, n) { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; }

/* ====================== acciones de la app ====================== */

function apiRegistrarPush(req) {
  const id = identificar(req.rut);
  if (!id) fallo('RUT no encontrado.');
  const token = String(req.token || '').trim();
  if (!/^[A-Za-z0-9_\-:.]{20,4096}$/.test(token)) fallo('No se pudo registrar este teléfono.');
  return conLock(() => {
    const sh = hojaDispositivos(SpreadsheetApp.getActiveSpreadsheet());
    const clave = claveAvisos(id);
    let lista = leerDispositivos(sh).filter(d => d.token !== token); // si el teléfono ya estaba (con otro usuario), se reasigna
    lista.push({ rol: id.rol, clave: clave, nombre: id.nombre, token: token, plataforma: txt(req.plataforma, 20), actualizado: ahora() });
    // máximo de teléfonos por persona: se conservan los más recientes
    const suyos = lista.filter(d => d.clave === clave);
    if (suyos.length > AVISOS.maxPorUsuario) {
      const sobran = suyos.slice(0, suyos.length - AVISOS.maxPorUsuario).map(d => d.token);
      lista = lista.filter(d => sobran.indexOf(d.token) < 0);
    }
    guardarDispositivos(sh, lista);
    return { ok: true, configurado: avisosConfigurados() };
  });
}

function apiQuitarPush(req) {
  const id = identificar(req.rut);
  if (!id) fallo('RUT no encontrado.');
  const token = String(req.token || '').trim();
  return conLock(() => {
    const sh = hojaDispositivos(SpreadsheetApp.getActiveSpreadsheet());
    const clave = claveAvisos(id);
    guardarDispositivos(sh, leerDispositivos(sh).filter(d => !(d.token === token && d.clave === clave)));
    return { ok: true };
  });
}

/* ====================== cola y envío ====================== */

// Se agregan durante la acción y se envían al final (fuera del bloqueo), sin afectar nunca el resultado.
function encolarAviso(rol, clave, titulo, cuerpo) {
  COLA_AVISOS.push({ rol: rol, clave: clave, titulo: titulo, cuerpo: cuerpo });
}

function avisosConfigurados() {
  return !!PropertiesService.getScriptProperties().getProperty(AVISOS.propiedad);
}

function cuentaServicio() {
  const cruda = PropertiesService.getScriptProperties().getProperty(AVISOS.propiedad);
  if (!cruda) return null;
  const c = JSON.parse(cruda);
  if (!c.client_email || !c.private_key || !c.project_id) throw new Error('FCM_SERVICIO no tiene client_email, private_key y project_id.');
  return c;
}

function b64url(x) {
  return Utilities.base64EncodeWebSafe(x).replace(/=+$/, '');
}

function tokenAcceso(cuenta) {
  const cache = CacheService.getScriptCache();
  const guardado = cache.get('fcm_token');
  if (guardado) return guardado;
  const t = Math.floor(Date.now() / 1000);
  const entrada = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' })) + '.' +
    b64url(JSON.stringify({ iss: cuenta.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: 'https://oauth2.googleapis.com/token', iat: t, exp: t + 3600 }));
  const firma = b64url(Utilities.computeRsaSha256Signature(entrada, cuenta.private_key));
  const r = UrlFetchApp.fetch('https://oauth2.googleapis.com/token', {
    method: 'post', muteHttpExceptions: true,
    payload: { grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: entrada + '.' + firma }
  });
  const j = JSON.parse(r.getContentText());
  if (!j.access_token) throw new Error('No se obtuvo el permiso de Firebase: ' + String(r.getContentText()).slice(0, 200));
  cache.put('fcm_token', j.access_token, 3000);
  return j.access_token;
}

// Envía a una lista de teléfonos. Devuelve { enviados, invalidos[], errores[] }.
function enviarAFcm(tokens, titulo, cuerpo) {
  const res = { enviados: 0, invalidos: [], errores: [] };
  if (!tokens.length) return res;
  const cuenta = cuentaServicio();
  if (!cuenta) return res;
  const acceso = tokenAcceso(cuenta);
  const url = 'https://fcm.googleapis.com/v1/projects/' + cuenta.project_id + '/messages:send';
  const reqs = tokens.map(t => ({
    url: url, method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + acceso },
    payload: JSON.stringify({ message: {
      token: t,
      data: { title: titulo, body: cuerpo, url: './', tag: 'cuaderno-dual' },
      webpush: { headers: { Urgency: 'high', TTL: '86400' } }
    } })
  }));
  const resps = UrlFetchApp.fetchAll(reqs);
  resps.forEach((r, i) => {
    const code = r.getResponseCode(), texto = String(r.getContentText());
    if (code === 200) res.enviados++;
    else if (code === 404 || /UNREGISTERED|NOT_FOUND|INVALID_ARGUMENT/.test(texto)) res.invalidos.push(tokens[i]); // teléfono ya no válido
    else res.errores.push(code + ' ' + texto.slice(0, 160));
  });
  if (res.errores.some(e => /^401/.test(e))) cache_borrar();
  return res;
}

function cache_borrar() { try { CacheService.getScriptCache().remove('fcm_token'); } catch (e) {} }

// Se llama al terminar cada petición. Nunca lanza errores.
function vaciarAvisos() {
  const cola = COLA_AVISOS;
  COLA_AVISOS = [];
  if (!cola.length) return;
  try {
    if (!avisosConfigurados()) return;
    const sh = hojaDispositivos(SpreadsheetApp.getActiveSpreadsheet());
    let lista = leerDispositivos(sh);
    let quitar = [];
    cola.forEach(a => {
      const tokens = lista.filter(d => d.rol === a.rol && (a.rol === 'SUPER' || d.clave === a.clave)).map(d => d.token);
      const r = enviarAFcm(tokens, a.titulo, a.cuerpo);
      quitar = quitar.concat(r.invalidos);
      r.errores.forEach(e => console.error('Aviso: ' + e));
    });
    if (quitar.length) {
      conLock(() => {
        const hoja = hojaDispositivos(SpreadsheetApp.getActiveSpreadsheet());
        guardarDispositivos(hoja, leerDispositivos(hoja).filter(d => quitar.indexOf(d.token) < 0));
      });
    }
  } catch (err) {
    console.error('Avisos: ' + err.message + (err.stack ? '\n' + err.stack : ''));
  }
}

/* ====================== prueba desde el menú ====================== */

// Menú "Cuadernos duales" > "Avisos: enviar prueba al profesor"
function probarAviso() {
  const ui = SpreadsheetApp.getUi();
  try {
    if (!avisosConfigurados()) { ui.alert('Falta la propiedad FCM_SERVICIO. Revisa el paso de Firebase en el LEEME.'); return; }
    const sh = hojaDispositivos(SpreadsheetApp.getActiveSpreadsheet());
    const tokens = leerDispositivos(sh).filter(d => d.rol === 'SUPER').map(d => d.token);
    if (!tokens.length) { ui.alert('Ningún teléfono del profesor tiene los avisos activados. Entra a la app con tu clave y pulsa "Activar avisos".'); return; }
    const r = enviarAFcm(tokens, 'Prueba de avisos', 'Si ves esto, los avisos funcionan.');
    if (r.invalidos.length) guardarDispositivos(sh, leerDispositivos(sh).filter(d => r.invalidos.indexOf(d.token) < 0));
    ui.alert('Enviados: ' + r.enviados + ' de ' + tokens.length + '\nTeléfonos que ya no existen (se quitaron): ' + r.invalidos.length +
      (r.errores.length ? '\nErrores:\n' + r.errores.join('\n') : ''));
  } catch (err) {
    ui.alert('No se pudo enviar: ' + err.message);
  }
}
