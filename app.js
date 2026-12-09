(function () {
'use strict';

const CFG = window.APP_CONFIG || {};
const app = document.getElementById('app');

const ESTADOS = { PENDIENTE: 'Por hacer', BORRADOR: 'Borrador', ENVIADO: 'En revisión', DEVUELTO: 'Devuelto', APROBADO: 'Aprobado', SIN_DUAL: 'Sin dual' };

const S = {
  rut: '', user: null, view: 'login', periodo: '',
  cuad: null,                 // cuaderno abierto (editor / informe / revisión)
  filas: [], filtro: 'ENVIADO', q: '',
  dirty: false, timer: null, thumbs: {}, ocupado: false
};

/* ---------------- utilidades ---------------- */

const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = id => document.getElementById(id);

function fechaCorta(iso) {
  if (!iso || iso.length < 16) return '';
  return iso.slice(8, 10) + '/' + iso.slice(5, 7) + ' ' + iso.slice(11, 16);
}

function hash(s) { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36); }

let toastTimer;
function toast(msg, mal) {
  const t = $('toast');
  t.textContent = msg;
  t.className = 'on' + (mal ? ' mal' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = ''; }, mal ? 5000 : 2500);
}

// Una sola operación al servidor a la vez, en orden (guardar, subir fotos, enviar…)
let cola = Promise.resolve();
function enCola(fn) { const r = cola.then(fn); cola = r.catch(() => {}); return r; }

async function api(accion, extra) {
  if (!CFG.API_URL || CFG.API_URL.indexOf('PEGA_AQUI') >= 0) throw new Error('La app aún no está conectada: falta la URL en config.js.');
  let res;
  try {
    res = await fetch(CFG.API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' }, // evita la verificación previa (CORS)
      body: JSON.stringify(Object.assign({ action: accion, rut: S.rut }, extra || {}))
    });
  } catch (e) { throw new Error('Sin conexión. Revisa tu internet e inténtalo de nuevo.'); }
  try { return await res.json(); }
  catch (e) { throw new Error('No se pudo leer la respuesta del servidor. Revisa que la implementación permita acceso a "Cualquier persona".'); }
}

function setView(v, push) {
  S.view = v;
  if (push) history.pushState({ v: v }, '');
  render();
  window.scrollTo(0, 0);
}

/* ---------------- sesión ---------------- */

async function entrar(rut, recordar) {
  S.rut = rut;
  const r = await api('login', { periodo: S.periodo });
  if (!r.ok) { S.rut = ''; throw new Error(r.error); }
  S.user = r;
  S.periodo = r.periodo || '';
  try { if (recordar) localStorage.setItem('dual:rut', rut); } catch (e) {}
  if (r.rol === 'SUPER') { await cargarBandeja(); setView('bandeja'); } else { setView('home'); }
  if (window.Push) Push.sincronizar(api);
}

function salir() {
  S.rut = ''; S.user = null; S.cuad = null; S.periodo = ''; S.dirty = false; S.filas = [];
  try { localStorage.removeItem('dual:rut'); } catch (e) {}
  setView('login');
}

async function recargarHome() {
  const r = await api('login', { periodo: S.periodo });
  if (!r.ok) throw new Error(r.error);
  S.user = r;
  S.periodo = r.periodo || '';
}

async function cargarBandeja() {
  const r = await api('bandeja');
  if (!r.ok) throw new Error(r.error);
  S.filas = r.filas;
}

/* ---------------- plantillas de pantalla ---------------- */

function topbar(titulo, atras, sinSalir) {
  return '<div class="top">' + (atras ? '<button data-a="atras" aria-label="Volver">←</button>' : '') +
    '<h1>' + esc(titulo) + '</h1>' + (!atras && !sinSalir ? '<button data-a="salir">Salir</button>' : '') + '</div>';
}

function chip(estado) { return '<span class="chip e-' + esc(estado) + '">' + esc(ESTADOS[estado] || estado) + '</span>'; }

function vistaLogin() {
  let guardado = '';
  try { guardado = localStorage.getItem('dual:rut') || ''; } catch (e) {}
  return '<div class="wrap login"><img src="logo_liceo.png" alt="">' +
    '<h1>Cuadernos Duales</h1><p class="mut">Ingresa con tu RUT</p>' +
    '<div class="card"><input id="rut" class="solo" type="text" placeholder="12345678-9" autocomplete="off" autocapitalize="off" value="' + esc(guardado) + '">' +
    '<label class="check"><input id="recordar" type="checkbox"' + (guardado ? ' checked' : '') + '> Mantener sesión en este dispositivo</label>' +
    '<button class="btn block" data-a="entrar" id="btnEntrar">Entrar</button><p class="err" id="loginErr"></p></div></div>';
}

function pendientesDe(sems) { return sems.filter(s => ['PENDIENTE', 'BORRADOR', 'DEVUELTO'].indexOf(s.estado) >= 0); }

function itemSemana(s) {
  const titulo = (s.numero ? '<b>Semana ' + esc(s.numero) + '</b> · ' : '') + esc(s.etiqueta);
  const sub = s.dias ? '<small>Días ' + esc(s.dias) + '</small>' : '';
  if (s.estado === 'SIN_DUAL') {
    return '<div class="item off"><div>' + titulo + '<small>Sin dual: ' + esc(s.motivo) + '</small></div>' + chip('SIN_DUAL') + '</div>';
  }
  if (s.soloHoja) {
    return '<div class="item off"><div>' + titulo + sub + '<small>Registrado por tu profesor</small></div>' + chip('APROBADO') + '</div>';
  }
  const rojo = s.estado === 'DEVUELTO' && s.comentario ? '<div class="rojo">Profesor: ' + esc(s.comentario) + '</div>' : '';
  const vb = s.visto ? '<small>✔ Visto bueno del maestro guía</small>' : (s.estado === 'ENVIADO' ? '<small>Falta el visto bueno del maestro guía (opcional)</small>' : '');
  return '<button class="item" data-a="abrirSemana" data-key="' + esc(s.key) + '" data-estado="' + esc(s.estado) + '"><div>' + titulo + sub + vb + rojo + '</div>' + chip(s.estado) + '</button>';
}

function vistaHome() {
  const u = S.user;
  const pend = pendientesDe(u.semanas);
  const hechas = u.semanas.filter(s => pend.indexOf(s) < 0);
  let h = topbar('Mis cuadernos') + '<div class="wrap"><div id="pushCard"></div>';
  h += '<div class="card"><b>' + esc(u.nombre) + '</b><div class="mut">' + esc(u.curso) + '</div>' +
    '<div class="peq" style="margin-top:6px">Empresa: <b>' + esc(u.empresa || '—') + '</b><br>Maestro guía: <b>' + esc(u.maestro || '—') + '</b></div>' +
    (!u.empresa || !u.maestro ? '<div class="peq mut" style="margin-top:6px">Si falta algún dato, avísale a tu profesor para que lo complete.</div>' : '') + '</div>';
  if (u.aviso && pend.length) {
    const d = u.aviso.dias, sem = Math.ceil(d / 7);
    const cuando = d === 0 ? 'Hoy es el último día del periodo'
      : 'Quedan ' + d + (d === 1 ? ' día' : ' días') + ' (' + sem + (sem === 1 ? ' semana' : ' semanas') + ') para el cierre del periodo (' + esc(u.aviso.fecha) + ')';
    h += '<div class="aviso" role="alert">⚠ ' + cuando + '. Tienes ' + pend.length + (pend.length === 1 ? ' cuaderno pendiente' : ' cuadernos pendientes') + '.</div>';
  }
  if (u.periodos.length > 1) {
    h += '<label class="campo">Periodo<select id="selPeriodo">' + u.periodos.map(p => '<option' + (p === u.periodo ? ' selected' : '') + '>' + esc(p) + '</option>').join('') + '</select></label>';
  }
  h += '<h2>Por completar (' + pend.length + ')</h2>' + (pend.length ? pend.map(itemSemana).join('') : '<p class="mut">¡No tienes cuadernos pendientes!</p>');
  if (hechas.length) h += '<h2>Enviados y aprobados</h2>' + hechas.map(itemSemana).join('');
  return h + '</div>';
}

/* --- editor --- */

function fotosHtml(dia, editable) {
  return (S.cuad.datos.dias[dia].imgs || []).map(im =>
    '<figure class="foto"><img data-id="' + esc(im.id) + '" alt="Evidencia" data-a="verFoto">' +
    (editable ? '<button data-a="quitarFoto" data-dia="' + dia + '" data-id="' + esc(im.id) + '" aria-label="Quitar foto">×</button>' : '') + '</figure>').join('');
}

function diasEditorHtml() {
  const c = S.cuad;
  return c.datos.dias.map((d, i) =>
    '<div class="dia"><h4>DÍA ' + (i + 1) + '</h4>' +
    '<textarea class="solo" data-dia="' + i + '" rows="5" maxlength="3000" placeholder="¿Qué actividades realizaste este día?">' + esc(d.texto) + '</textarea>' +
    '<div class="fotos" id="fotos-' + i + '">' + fotosHtml(i, true) + '</div>' +
    '<div class="btnfila"><label class="btn sec">📷 Tomar foto<input class="oculto" type="file" accept="image/*" capture="environment" data-foto="' + i + '" data-camara="1"></label>' +
    '<label class="btn sec">🖼 Elegir de la galería<input class="oculto" type="file" accept="image/*" multiple data-foto="' + i + '"></label></div></div>').join('');
}

function camposEditorHtml(c, campos) {
  const d = c.datos;
  return campos.map(f => {
    if (f.tipo === 'maestro') return '<label class="campo">' + esc(f.label) + '<input disabled value="' + esc(c.maestro) + '"></label>';
    const et = f.label ? esc(f.label) : '<span class="oculto-et">' + esc(c.formato.cierre.titulo) + '</span>';
    return f.tipo === 'caja'
      ? '<label class="campo">' + et + '<textarea data-f="' + f.k + '" rows="' + (f.label ? 4 : 6) + '" maxlength="3000">' + esc(d[f.k]) + '</textarea></label>'
      : '<label class="campo">' + et + '<input data-f="' + f.k + '" maxlength="200" value="' + esc(d[f.k]) + '"></label>';
  }).join('');
}

function vistaEditor() {
  const c = S.cuad, d = c.datos;
  let h = topbar('Semana ' + c.numero + ' · ' + c.etiqueta, true) + '<div class="wrap">';
  if (c.estado === 'DEVUELTO' && c.comentario) h += '<div class="devuelto"><b>Tu profesor devolvió este cuaderno:</b><br>' + esc(c.comentario) + '</div>';
  h += '<div class="card"><div class="mut peq">' + esc(c.alumno) + ' · ' + esc(c.curso) + (d.diasTexto ? ' · Días ' + esc(d.diasTexto) : '') + '</div>' +
    '<div class="dos"><label class="campo">Desde el día<input data-f="desde" maxlength="40" value="' + esc(d.desde) + '"></label>' +
    '<label class="campo">Hasta el día<input data-f="hasta" maxlength="40" value="' + esc(d.hasta) + '"></label></div>' +
    camposEditorHtml(c, c.formato.campos) + '</div>';
  h += '<h3>Descripción de actividades realizadas cada día</h3><p class="mut peq">Puedes completar un día cada vez: todo se junta en el informe final. Se guarda solo.</p>' +
    '<div id="dias">' + diasEditorHtml() + '</div>' +
    (d.dias.length < c.limites.maxDias ? '<button class="btn sec block" data-a="addDia">+ Agregar otro día</button>' : '');
  h += '<h3>' + esc(c.formato.cierre.titulo) + '</h3><div class="card">' + camposEditorHtml(c, c.formato.cierre.campos) + '</div></div>';
  h += '<div class="barra"><div class="in"><span class="estado" id="gstate">' + (S.dirty ? 'Cambios sin guardar' : '') + '</span>' +
    '<button class="btn sec" data-a="guardar">Guardar</button><button class="btn" data-a="enviar" id="btnEnviar">Enviar</button></div></div>';
  return h;
}

/* --- informe (solo lectura, como el papel) --- */

function vistoHtml(c) {
  const v = c.visto;
  if (!v) return '';
  return '<table><tr><th class="g">Observaciones y visto bueno del maestro guía</th></tr>' +
    '<tr><td><b>Comentario del maestro guía:</b> ' + esc(v.comentario || 'Sin comentarios.') + '</td></tr>' +
    '<tr><td><b>Firma:</b> ' + (v.tipo === 'firma' && v.firma ? '<br><img class="firma" data-id="firma" alt="Firma del maestro guía">' : 'Visto bueno otorgado digitalmente.') +
    '<br><span style="font-size:12px">' + esc(v.nombre) + ' · ' + esc(fechaCorta(v.fecha)) + '</span></td></tr></table>';
}

function informeHtml(c) {
  const d = c.datos;
  const enc = (CFG.ENCABEZADO || []).map(esc).join('<br>');
  const dias = d.dias.map((x, i) =>
    '<tr><th class="dlbl">DÍA<br>' + (i + 1) + '</th><td>' + esc(x.texto) + (x.imgs.length ? '<div class="fotos" id="fotos-' + i + '">' + fotosHtml(i, false) + '</div>' : '') + '</td></tr>').join('');
  return '<div class="hoja"><div class="cab"><img src="logo_liceo.png" alt=""><div>' + enc + '</div><img src="logo_bicentenario.png" alt=""></div>' +
    '<h2 class="tit">Pauta del estudiante en alternancia en empresa (Cuaderno Dual)</h2>' +
    '<table><tr><th class="g lbl">Estudiante:</th><td>' + esc(c.alumno) + '</td></tr>' +
    '<tr><th class="g lbl">Especialidad:</th><td>' + esc(c.especialidad) + '</td></tr><tr><th class="g lbl">Empresa:</th><td>' + esc(c.empresa) + '</td></tr></table>' +
    '<table><tr><td><b>Semana N°:</b> ' + esc(('0' + c.numero).slice(-2)) + '</td><td><b>Desde el día:</b> ' + esc(d.desde) + '</td><td><b>Hasta el día:</b> ' + esc(d.hasta) + '</td></tr>' +
    c.formato.campos.map(f => '<tr><td colspan="3"' + (f.tipo === 'caja' ? ' class="caja"' : '') + '><b>' + esc(f.label) + (/[?:]$/.test(f.label) ? '' : ':') + '</b> ' + esc(f.tipo === 'maestro' ? c.maestro : d[f.k]) + '</td></tr>').join('') + '</table>' +
    '<table><tr><th class="g" colspan="2">Descripción de actividades realizadas cada día</th></tr>' + dias + '</table>' +
    '<table><tr><th class="g">' + esc(c.formato.cierre.titulo) + '</th></tr>' +
    c.formato.cierre.campos.map(f => '<tr><td class="caja">' + (f.label ? '<b>' + esc(f.label) + (/[?:]$/.test(f.label) ? '' : ':') + '</b> ' : '') + esc(d[f.k]) + '</td></tr>').join('') + '</table>' + vistoHtml(c) + '</div>';
}

function vistaInforme() {
  const c = S.cuad;
  let h = topbar('Semana ' + c.numero + ' · ' + c.etiqueta, true) + '<div class="wrap">' +
    '<p>' + chip(c.estado) + (c.enviado ? ' <span class="mut peq">Enviado el ' + esc(fechaCorta(c.enviado)) + '</span>' : '') + '</p>';
  if (c.comentario && c.estado === 'APROBADO') h += '<div class="card peq"><b>Comentario del profesor:</b> ' + esc(c.comentario) + '</div>';
  if (c.estado === 'ENVIADO') h += '<div class="card peq">Tu cuaderno está en revisión. Cuando el profesor lo apruebe podrás descargar el PDF.</div>';
  if (c.estado === 'APROBADO') h += '<button class="btn ok block" data-a="pdf">Descargar PDF</button><div style="height:10px"></div>';
  h += cajaMaestroHtml(c);
  return h + informeHtml(c) + '</div>';
}

// Tarjeta del alumno: visto bueno recibido, o botones para mandar el enlace al maestro guía
function cajaMaestroHtml(c) {
  if (c.visto) {
    return '<div class="card peq">✔ <b>' + esc(c.visto.nombre) + '</b> (maestro guía) dio su visto bueno el ' + esc(fechaCorta(c.visto.fecha)) + '.' +
      (c.visto.comentario ? '<br>Comentario: ' + esc(c.visto.comentario) : '') + '</div>';
  }
  return '<div class="card"><b>Visto bueno del maestro guía</b> <span class="mut peq">(opcional)</span>' +
    '<p class="peq">Envíale este enlace a tu maestro guía: desde su celular puede revisar tu cuaderno, dejar un comentario y firmar con el dedo o dar su visto bueno. No necesita cuenta.</p>' +
    '<div id="enlaceBtns" class="mut peq">Preparando enlace…</div></div>';
}

async function cargarEnlace() {
  const cuad = S.cuad;
  if (!cuad || cuad.visto || !$('enlaceBtns')) return;
  try {
    const r = await api('enlaceMaestro', { key: cuad.key });
    if (!r.ok) throw new Error(r.error);
    if (S.cuad !== cuad || S.view !== 'informe' || !$('enlaceBtns')) return;
    const base = location.origin + location.pathname.replace(/[^/]*$/, '');
    S.enlace = base + '#/maestro/' + r.token;
    S.msgEnlace = 'Hola, soy ' + cuad.alumno + '. Te envío mi cuaderno dual de la semana ' + cuad.numero +
      ' para que lo revises y des tu visto bueno (puedes firmar con el dedo desde el celular): ' + S.enlace;
    const box = $('enlaceBtns');
    box.className = '';
    box.innerHTML = '<a class="btn ok block" target="_blank" rel="noopener" href="https://wa.me/?text=' + encodeURIComponent(S.msgEnlace) + '">Enviar por WhatsApp</a>' +
      '<div class="dos" style="margin-top:8px">' + (navigator.share ? '<button class="btn sec" data-a="compartirEnlace">Compartir…</button>' : '') +
      '<button class="btn sec" data-a="copiarEnlace">Copiar enlace</button></div>';
  } catch (e) { const b = $('enlaceBtns'); if (b) b.textContent = e.message; }
}

async function compartirEnlace() {
  try { await navigator.share({ title: 'Cuaderno dual', text: S.msgEnlace }); }
  catch (e) { if (e && e.name !== 'AbortError') toast('No se pudo compartir. Prueba con "Copiar enlace".', true); }
}

async function copiarEnlace() {
  try { await navigator.clipboard.writeText(S.enlace); toast('Enlace copiado ✓'); return; } catch (e) {}
  try {
    const t = document.createElement('textarea');
    t.value = S.enlace; t.className = 'oculto'; document.body.appendChild(t); t.select();
    const ok = document.execCommand('copy'); t.remove();
    toast(ok ? 'Enlace copiado ✓' : 'No se pudo copiar.', !ok);
  } catch (e) { toast('No se pudo copiar.', true); }
}

/* --- profesor --- */

function vistaBandeja() {
  const f = S.filas;
  const cuenta = e => f.filter(x => x.estado === e).length;
  const tabs = [['ENVIADO', 'Por revisar (' + cuenta('ENVIADO') + ')'], ['DEVUELTO', 'Devueltos (' + cuenta('DEVUELTO') + ')'], ['APROBADO', 'Aprobados (' + cuenta('APROBADO') + ')'], ['TODOS', 'Todos']];
  return topbar('Revisión de cuadernos') + '<div class="wrap">' +
    '<div id="pushCard"></div><div class="seg" id="seg">' + tabs.map(t => '<button data-a="filtro" data-f="' + t[0] + '" aria-pressed="' + (S.filtro === t[0]) + '">' + esc(t[1]) + '</button>').join('') + '</div>' +
    '<input id="q" class="solo" type="search" placeholder="Buscar alumno o curso" value="' + esc(S.q) + '" autocomplete="off">' +
    '<div id="lista"></div>' +
    (CFG.CONSULTA_URL ? '<p class="peq" style="margin-top:20px"><a href="' + esc(CFG.CONSULTA_URL) + '" target="_blank" rel="noopener">Ver porcentajes y notas (página web)</a></p>' : '') + '</div>';
}

function listaBandejaHtml() {
  const norm = s => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  let rows = S.filas.filter(x => (S.filtro === 'TODOS' || x.estado === S.filtro) && (!S.q || norm(x.alumno + ' ' + x.curso).indexOf(norm(S.q)) >= 0));
  rows.sort((a, b) => S.filtro === 'ENVIADO' ? String(a.enviado).localeCompare(String(b.enviado)) : String(b.enviado).localeCompare(String(a.enviado)));
  if (!rows.length) return '<p class="mut">No hay cuadernos en esta lista.</p>';
  return rows.map(x => '<button class="item" data-a="abrirRevision" data-clave="' + esc(x.clave) + '"><div><b>' + esc(x.alumno) + '</b>' +
    '<small>' + esc(x.curso) + ' · Semana ' + esc(x.numero) + ' · ' + esc(x.etiqueta) + (x.enviado ? ' · ' + esc(fechaCorta(x.enviado)) : '') + (x.visto ? ' · ✔ maestro' : '') + '</small></div>' + chip(x.estado) + '</button>').join('');
}

function vistaRevision() {
  const c = S.cuad;
  let h = topbar(c.alumno, true) + '<div class="wrap"><p>' + chip(c.estado) + ' <span class="mut peq">' + esc(c.curso) + ' · Semana ' + esc(c.numero) + ' · ' + esc(c.etiqueta) + '</span></p>';
  if (c.estado === 'APROBADO') h += '<button class="btn ok block" data-a="pdf">Descargar PDF</button><div style="height:10px"></div>';
  h += informeHtml(c);
  if (c.estado === 'ENVIADO') {
    if (!c.visto) h += '<p class="peq mut">El maestro guía aún no da su visto bueno (es opcional).</p>';
    h += '<div class="card"><label class="campo">Comentario (obligatorio para devolver)<textarea id="comentario" rows="3" maxlength="500" placeholder="Ej: Falta detallar las actividades del día 2"></textarea></label>' +
      '<div class="dos" style="margin-top:12px"><button class="btn mal" data-a="devolver">Devolver</button><button class="btn ok" data-a="aprobar">Aprobar</button></div></div>';
  } else if (c.comentario) {
    h += '<div class="card peq"><b>Comentario:</b> ' + esc(c.comentario) + '</div>';
  }
  return h + '</div>';
}

/* --- maestro guía (enlace sin cuenta) --- */

const M = { token: '', modo: 'firma', largo: 0, error: '' };

function tokenDeUrl() {
  const m = /^#\/?maestro\/([a-f0-9]{32,80})$/i.exec(location.hash);
  return m ? m[1].toLowerCase() : '';
}

function vistaMaestro() {
  const top = '<div class="top"><h1>Cuaderno Dual · Maestro guía</h1></div>';
  if (M.error) return top + '<div class="wrap"><div class="card err">' + esc(M.error) + '</div></div>';
  const c = S.cuad;
  if (!c) return top + '<div class="cargando">Cargando cuaderno…</div>';
  let h = top + '<div class="wrap"><div class="card"><b>' + esc(c.alumno) + '</b> (' + esc(c.curso) + ') te pide revisar su cuaderno de la <b>semana ' +
    esc(c.numero) + '</b> (' + esc(c.etiqueta) + '). Léelo y, al final, puedes dejar un comentario (opcional) y firmar con el dedo o dar tu visto bueno.</div>';
  h += informeHtml(c);
  if (c.visto) {
    h += '<div class="card ok-box"><b>Ya quedó registrado tu visto bueno. ¡Gracias!</b></div>';
  } else if (c.estado === 'DEVUELTO') {
    h += '<div class="devuelto">El alumno está corrigiendo este cuaderno. Podrás dar tu visto bueno con este mismo enlace cuando lo vuelva a enviar.</div>';
  } else if (c.puedeFirmar) {
    h += '<div class="card"><h3 style="margin-top:0">Tu visto bueno</h3>' +
      '<label class="campo">Tu nombre completo<input id="mNombre" maxlength="80" autocomplete="name" value="' + esc(c.maestro) + '"></label>' +
      '<label class="campo">Comentario (opcional)<textarea id="mCom" rows="3" maxlength="500" placeholder="Ej: Buen trabajo esta semana"></textarea></label>' +
      '<div class="seg" id="mModo" style="margin-top:12px"><button data-a="mModo" data-m="firma" aria-pressed="true">Firmar con el dedo</button>' +
      '<button data-a="mModo" data-m="visto" aria-pressed="false">Solo visto bueno</button></div>' +
      '<div id="mFirmaBox"><canvas id="firmaCv" aria-label="Recuadro para firmar"></canvas>' +
      '<button class="btn sec" data-a="mBorrar" style="margin-top:6px">Borrar firma</button></div>' +
      '<label class="check" id="mVistoBox" hidden style="justify-content:flex-start"><input type="checkbox" id="mAcepto"> Doy mi visto bueno a este cuaderno</label>' +
      '<button class="btn ok block" data-a="mEnviar" id="btnM" style="margin-top:14px">Enviar mi visto bueno</button>' +
      '<p class="peq mut">Una vez enviado no se puede modificar. Es un registro interno del liceo.</p></div>';
  }
  return h + '</div>';
}

function initFirma() {
  const cv = $('firmaCv');
  if (!cv) return;
  const r = cv.getBoundingClientRect(), ratio = window.devicePixelRatio || 1;
  cv.width = Math.max(1, Math.round(r.width * ratio));
  cv.height = Math.max(1, Math.round(r.height * ratio));
  const cx = cv.getContext('2d');
  cx.scale(ratio, ratio);
  cx.lineWidth = 2.4; cx.lineCap = 'round'; cx.lineJoin = 'round'; cx.strokeStyle = '#111';
  let dib = false, ult = null;
  const pos = e => { const b = cv.getBoundingClientRect(); return { x: e.clientX - b.left, y: e.clientY - b.top }; };
  cv.addEventListener('pointerdown', e => {
    e.preventDefault();
    try { cv.setPointerCapture(e.pointerId); } catch (x) {}
    dib = true; ult = pos(e);
    cx.beginPath(); cx.moveTo(ult.x, ult.y); cx.lineTo(ult.x + 0.1, ult.y); cx.stroke();
  });
  cv.addEventListener('pointermove', e => {
    if (!dib) return;
    e.preventDefault();
    const p = pos(e);
    cx.beginPath(); cx.moveTo(ult.x, ult.y); cx.lineTo(p.x, p.y); cx.stroke();
    M.largo += Math.hypot(p.x - ult.x, p.y - ult.y);
    ult = p;
  });
  const fin = () => { dib = false; };
  cv.addEventListener('pointerup', fin);
  cv.addEventListener('pointercancel', fin);
  M.limpiar = () => { cx.clearRect(0, 0, r.width, r.height); M.largo = 0; };
}

function firmaPng() {
  const cv = $('firmaCv'), w = 600, h = Math.round(w * cv.height / cv.width);
  const t = document.createElement('canvas');
  t.width = w; t.height = h;
  t.getContext('2d').drawImage(cv, 0, 0, w, h);
  return t.toDataURL('image/png').split(',')[1];
}

async function maestroCargar() {
  try {
    const r = await api('maestroVer', { token: M.token });
    if (!r.ok) throw new Error(r.error);
    S.cuad = r.cuaderno;
    M.error = '';
  } catch (e) { M.error = e.message; }
  render();
}

async function maestroEnviar() {
  const nombre = $('mNombre').value.trim();
  if (nombre.length < 3) { toast('Escribe tu nombre completo.', true); return; }
  const req = { token: M.token, nombre: nombre, comentario: $('mCom').value.trim() };
  if (M.modo === 'firma') {
    if (M.largo < 40) { toast('Dibuja tu firma en el recuadro.', true); return; }
    req.tipo = 'firma'; req.firma = firmaPng();
  } else {
    if (!$('mAcepto').checked) { toast('Marca la casilla "Doy mi visto bueno".', true); return; }
    req.tipo = 'visto'; req.acepto = true;
  }
  if (!window.confirm('¿Enviar tu visto bueno? No podrás modificarlo después.')) return;
  const btn = $('btnM');
  btn.disabled = true;
  try {
    const r = await api('maestroFirmar', req);
    if (!r.ok) throw new Error(r.error);
    toast('¡Gracias! Tu visto bueno quedó registrado ✓');
    await maestroCargar();
    window.scrollTo(0, document.body.scrollHeight);
  } catch (e) { toast(e.message, true); btn.disabled = false; }
}

function render() {
  let h;
  switch (S.view) {
    case 'maestro': h = vistaMaestro(); break;
    case 'home': h = vistaHome(); break;
    case 'editor': h = vistaEditor(); break;
    case 'informe': h = vistaInforme(); break;
    case 'bandeja': h = vistaBandeja(); break;
    case 'revision': h = vistaRevision(); break;
    default: h = vistaLogin();
  }
  app.innerHTML = h;
  if (S.view === 'bandeja') $('lista').innerHTML = listaBandejaHtml();
  if (['editor', 'informe', 'revision', 'maestro'].indexOf(S.view) >= 0) cargarMiniaturas();
  if (S.view === 'maestro') initFirma();
  if (S.view === 'informe') cargarEnlace();
  if (S.view === 'home' || S.view === 'bandeja') pintarPush();
}

/* ---------------- avisos (push) ---------------- */

function pintarPush() {
  const el = $('pushCard');
  if (!el || !window.Push) return;
  const e = Push.estado();
  if (e === 'oculto') { el.innerHTML = ''; return; }
  const quien = S.user && S.user.rol === 'SUPER' ? 'cuando llegue un cuaderno para revisar' : 'cuando tu profesor apruebe o devuelva un cuaderno';
  let h = '<div class="card push">';
  if (e === 'activo') h += '<div>🔔 Avisos activados en este teléfono.</div><button class="btn sec" data-a="pushOff">Desactivar</button>';
  else if (e === 'bloqueado') h += '<div>🔕 Los avisos están bloqueados. Actívalos en los ajustes del navegador o de la app para este sitio.</div>';
  else if (e === 'instalar') h += '<div>🔔 Para recibir avisos en iPhone, primero instala la app: Compartir → "Agregar a pantalla de inicio".</div>';
  else h += '<div>🔔 Recibe un aviso ' + quien + '.</div><button class="btn" data-a="pushOn">Activar avisos</button>';
  el.innerHTML = h + '</div>';
}

/* ---------------- fotos ---------------- */

function idCuaderno() {
  if (S.view === 'maestro') return { token: M.token };
  return S.view === 'revision' ? { clave: S.cuad.clave } : { key: S.cuad.key };
}

let cargandoFotos = false;
async function cargarMiniaturas() {
  if (cargandoFotos) return;
  cargandoFotos = true;
  try {
    const imgs = Array.from(app.querySelectorAll('img[data-id]'));
    for (const img of imgs) {
      const id = img.dataset.id;
      // la firma se llama siempre "firma": la clave de caché incluye de quién es
      const ck = id === 'firma' ? 'firma:' + S.cuad.alumno + S.cuad.key + (S.cuad.visto ? S.cuad.visto.fecha : '') : id;
      if (!S.thumbs[ck]) {
        try {
          const r = await api(S.view === 'maestro' ? 'maestroImagen' : 'imagen', Object.assign({ id: id }, idCuaderno()));
          if (r.ok && /^image\/(jpeg|png)$/.test(r.mime)) S.thumbs[ck] = 'data:' + r.mime + ';base64,' + r.b64;
        } catch (e) { break; }
      }
      if (S.thumbs[ck]) img.src = S.thumbs[ck];
    }
  } finally { cargandoFotos = false; }
}

function pintarFotos(dia) {
  const el = $('fotos-' + dia);
  if (el) { el.innerHTML = fotosHtml(dia, true); cargarMiniaturas(); }
}

function comprimir(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const max = 1280, f = Math.min(1, max / Math.max(img.width, img.height));
      const w = Math.round(img.width * f), h = Math.round(img.height * f);
      const cv = document.createElement('canvas');
      cv.width = w; cv.height = h;
      const cx = cv.getContext('2d');
      cx.fillStyle = '#fff'; cx.fillRect(0, 0, w, h);
      cx.drawImage(img, 0, 0, w, h);
      URL.revokeObjectURL(url);
      cv.toBlob(b => b ? resolve(b) : reject(new Error('No se pudo procesar la imagen.')), 'image/jpeg', 0.75);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('No se pudo leer la imagen. Prueba con otra foto (JPG o PNG).')); };
    img.src = url;
  });
}

function aBase64(blob) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result).split(',')[1]);
    fr.onerror = () => reject(new Error('No se pudo leer la imagen.'));
    fr.readAsDataURL(blob);
  });
}

function agregarFotos(dia, archivos) {
  const c = S.cuad;
  let hechas = 0;
  return enCola(async () => {
    await guardarInterno().catch(() => {});
    for (const f of archivos) {
      const imgs = c.datos.dias[dia].imgs;
      const total = c.datos.dias.reduce((s, x) => s + x.imgs.length, 0);
      if (imgs.length >= c.limites.maxImgPorDia) { toast('Máximo ' + c.limites.maxImgPorDia + ' fotos por día.', true); break; }
      if (total >= c.limites.maxImgSemana) { toast('Máximo ' + c.limites.maxImgSemana + ' fotos por semana.', true); break; }
      try {
        toast('Subiendo foto…');
        const b64 = await aBase64(await comprimir(f));
        const r = await api('subirImagen', { key: c.key, dia: dia, mime: 'image/jpeg', b64: b64 });
        if (!r.ok) throw new Error(r.error);
        imgs.push({ id: r.id, nombre: r.nombre });
        S.thumbs[r.id] = 'data:image/jpeg;base64,' + b64;
        pintarFotos(dia);
        hechas++;
      } catch (e) { toast(e.message, true); break; }
    }
    if (hechas) toast(hechas === 1 ? 'Foto subida ✓' : hechas + ' fotos subidas ✓');
  });
}

/* ---------------- guardado ---------------- */

function camposFormato() {
  const f = S.cuad.formato;
  return f.campos.concat(f.cierre.campos).filter(x => x.k).map(x => x.k);
}

function datosEnvio() {
  const d = S.cuad.datos;
  const o = { desde: d.desde, hasta: d.hasta, dias: d.dias.map(x => ({ texto: x.texto })) };
  camposFormato().forEach(k => { o[k] = d[k]; });
  return o;
}

function claveLocal() { return 'dual:b:' + hash(S.rut) + ':' + S.cuad.key; }
function guardarLocal() { try { localStorage.setItem(claveLocal(), JSON.stringify({ base: S.cuad.actualizado, datos: datosEnvio() })); } catch (e) {} }
function borrarLocal() { try { localStorage.removeItem(claveLocal()); } catch (e) {} }

// Si quedó algo escrito sin guardar (por ejemplo sin internet) y el servidor no cambió, se recupera
function recuperarLocal() {
  try {
    const raw = localStorage.getItem(claveLocal());
    if (!raw) return;
    const l = JSON.parse(raw);
    if (l.base !== S.cuad.actualizado) { borrarLocal(); return; }
    const d = S.cuad.datos;
    ['desde', 'hasta'].concat(camposFormato()).forEach(k => { if (typeof l.datos[k] === 'string') d[k] = l.datos[k]; });
    l.datos.dias.forEach((x, i) => {
      if (!d.dias[i] && d.dias.length < S.cuad.limites.maxDias) d.dias.push({ texto: '', imgs: [] });
      if (d.dias[i]) d.dias[i].texto = x.texto;
    });
    S.dirty = true;
  } catch (e) {}
}

function estadoGuardado(t) { const el = $('gstate'); if (el) el.textContent = t; }

function marcarSucio() {
  S.dirty = true;
  guardarLocal();
  estadoGuardado('Cambios sin guardar…');
  clearTimeout(S.timer);
  S.timer = setTimeout(() => { guardarAhora(); }, 2500);
}

async function guardarInterno() {
  clearTimeout(S.timer);
  if (!S.cuad || !S.cuad.editable || !S.dirty) return true;
  const envio = datosEnvio(), instantanea = JSON.stringify(envio);
  estadoGuardado('Guardando…');
  try {
    const r = await api('guardar', { key: S.cuad.key, datos: envio });
    if (!r.ok) throw new Error(r.error);
    S.cuad.actualizado = r.actualizado;
    if (JSON.stringify(datosEnvio()) === instantanea) { S.dirty = false; borrarLocal(); estadoGuardado('Guardado ✓ ' + fechaCorta(r.actualizado).slice(-5)); }
    else { guardarLocal(); S.timer = setTimeout(() => { guardarAhora(); }, 800); }
    return true;
  } catch (e) {
    estadoGuardado('Sin guardar en el servidor (queda en tu teléfono)');
    throw e;
  }
}
function guardarAhora() { return enCola(guardarInterno).catch(() => false); }

async function enviar() {
  const c = S.cuad;
  if (!window.confirm('¿Enviar este cuaderno a revisión?\nNo podrás editarlo hasta que tu profesor lo revise.')) return;
  const btn = $('btnEnviar');
  if (btn) btn.disabled = true;
  try {
    const r = await enCola(async () => {
      try { await guardarInterno(); } catch (e) {}
      return api('enviar', { key: c.key, datos: datosEnvio() });
    });
    if (!r.ok) { if (r.guardado) { S.dirty = false; borrarLocal(); } toast(r.error, true); return; }
    S.dirty = false; borrarLocal();
    toast('Cuaderno enviado ✓');
    Object.assign(c, { estado: 'ENVIADO', editable: false, enviado: new Date().toISOString().slice(0, 19), comentario: '', visto: null });
    setView('informe'); // mismo nivel de historial: "atrás" vuelve a la lista
  } catch (e) { toast(e.message, true); }
  finally { if (btn) btn.disabled = false; }
}

/* ---------------- abrir cuadernos ---------------- */

async function abrirSemana(key, estado) {
  try {
    toast('Abriendo…');
    const r = await api('semana', { key: key });
    if (!r.ok) throw new Error(r.error);
    S.cuad = r.cuaderno;
    S.dirty = false;
    if (S.cuad.editable) recuperarLocal();
    setView(S.cuad.editable ? 'editor' : 'informe', true);
  } catch (e) { toast(e.message, true); }
}

async function abrirRevision(clave) {
  try {
    toast('Abriendo…');
    const r = await api('ver', { clave: clave });
    if (!r.ok) throw new Error(r.error);
    S.cuad = r.cuaderno;
    setView('revision', true);
  } catch (e) { toast(e.message, true); }
}

async function revisar(accion) {
  const c = S.cuad;
  const com = $('comentario') ? $('comentario').value.trim() : '';
  if (accion === 'devolver' && !com) { toast('Escribe un comentario para devolver el cuaderno.', true); return; }
  if (!window.confirm(accion === 'aprobar' ? '¿Aprobar este cuaderno? Se marcará como entregado en la hoja y se creará el PDF en Drive.' : '¿Devolver este cuaderno al alumno?')) return;
  S.ocupado = true;
  try {
    toast(accion === 'aprobar' ? 'Aprobando y creando PDF…' : 'Devolviendo…');
    const r = await api('revisar', { clave: c.clave, accion: accion, comentario: com });
    if (!r.ok) throw new Error(r.error);
    toast(r.aviso || (accion === 'aprobar' ? 'Aprobado ✓ PDF guardado en Drive' : 'Devuelto al alumno ✓'), !!r.aviso);
    await cargarBandeja();
    history.back();
  } catch (e) { toast(e.message, true); }
  finally { S.ocupado = false; }
}

function descargarBlob(blob, nombre) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = nombre;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

async function descargarPdf() {
  try {
    toast('Preparando PDF…');
    const r = await api('pdf', idCuaderno());
    if (!r.ok) throw new Error(r.error);
    const bin = atob(r.b64), bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const blob = new Blob([bytes], { type: 'application/pdf' });
    try {
      const file = new File([blob], r.nombre, { type: 'application/pdf' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: r.nombre }); return; }
    } catch (e) { if (e && e.name === 'AbortError') return; }
    descargarBlob(blob, r.nombre);
  } catch (e) { toast(e.message, true); }
}

/* ---------------- eventos ---------------- */

async function onClick(e) {
  const t = e.target.closest('[data-a]');
  if (!t) return;
  const a = t.dataset.a;
  switch (a) {
    case 'entrar': return hacerLogin();
    case 'salir': if (S.view === 'editor') await guardarAhora(); return salir();
    case 'atras': return history.back();
    case 'abrirSemana': return abrirSemana(t.dataset.key, t.dataset.estado);
    case 'abrirRevision': return abrirRevision(t.dataset.clave);
    case 'guardar': {
      const ok = await guardarAhora();
      toast(ok ? 'Borrador guardado ✓' : 'No se pudo guardar. Revisa tu conexión.', !ok);
      return;
    }
    case 'pushOn':
      t.disabled = true;
      try { await Push.activar(api); toast('Avisos activados ✓'); } catch (err) { toast(err.message, true); }
      return pintarPush();
    case 'pushOff':
      await Push.desactivar(api); toast('Avisos desactivados.'); return pintarPush();
    case 'enviar': return enviar();
    case 'addDia':
      S.cuad.datos.dias.push({ texto: '', imgs: [] });
      marcarSucio();
      $('dias').innerHTML = diasEditorHtml(); cargarMiniaturas();
      if (S.cuad.datos.dias.length >= S.cuad.limites.maxDias) t.remove();
      return;
    case 'quitarFoto': {
      if (!window.confirm('¿Quitar esta foto?')) return;
      const dia = +t.dataset.dia, id = t.dataset.id;
      enCola(async () => {
        try {
          const r = await api('quitarImagen', { key: S.cuad.key, id: id });
          if (!r.ok) throw new Error(r.error);
          const imgs = S.cuad.datos.dias[dia].imgs;
          imgs.splice(imgs.findIndex(x => x.id === id), 1);
          pintarFotos(dia);
        } catch (err) { toast(err.message, true); }
      });
      return;
    }
    case 'verFoto': {
      const src = t.getAttribute('src');
      if (src) { const v = $('visor'), im = new Image(); im.alt = 'Evidencia'; im.src = src; v.innerHTML = ''; v.appendChild(im); v.hidden = false; }
      return;
    }
    case 'filtro':
      S.filtro = t.dataset.f;
      app.querySelectorAll('#seg button').forEach(b => b.setAttribute('aria-pressed', String(b === t)));
      $('lista').innerHTML = listaBandejaHtml();
      return;
    case 'aprobar': return revisar('aprobar');
    case 'devolver': return revisar('devolver');
    case 'pdf': return descargarPdf();
    case 'compartirEnlace': return compartirEnlace();
    case 'copiarEnlace': return copiarEnlace();
    case 'mModo':
      M.modo = t.dataset.m;
      app.querySelectorAll('#mModo button').forEach(b => b.setAttribute('aria-pressed', String(b === t)));
      $('mFirmaBox').hidden = M.modo !== 'firma';
      $('mVistoBox').hidden = M.modo !== 'visto';
      return;
    case 'mBorrar': if (M.limpiar) M.limpiar(); return;
    case 'mEnviar': return maestroEnviar();
  }
}

function onInput(e) {
  const t = e.target;
  if (t.id === 'q') { S.q = t.value; $('lista').innerHTML = listaBandejaHtml(); return; }
  if (S.view !== 'editor' || !S.cuad) return;
  if (t.dataset.f) S.cuad.datos[t.dataset.f] = t.value;
  else if (t.dataset.dia !== undefined) S.cuad.datos.dias[+t.dataset.dia].texto = t.value;
  else return;
  marcarSucio();
}

async function onChange(e) {
  const t = e.target;
  if (t.dataset && t.dataset.foto !== undefined) {
    const archivos = Array.from(t.files || []);
    t.value = '';
    if (archivos.length) agregarFotos(+t.dataset.foto, archivos);
    return;
  }
  if (t.id === 'selPeriodo') {
    S.periodo = t.value;
    try { await recargarHome(); render(); } catch (err) { toast(err.message, true); }
  }
}

async function hacerLogin() {
  const rut = $('rut').value.trim();
  const err = $('loginErr'), btn = $('btnEntrar');
  err.textContent = '';
  if (!rut) { err.textContent = 'Escribe tu RUT.'; return; }
  btn.disabled = true; btn.textContent = 'Entrando…';
  try { await entrar(rut, $('recordar').checked); }
  catch (e) { err.textContent = e.message; btn.disabled = false; btn.textContent = 'Entrar'; }
}

app.addEventListener('click', onClick);
app.addEventListener('input', onInput);
app.addEventListener('change', onChange);
app.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.id === 'rut') hacerLogin(); });
$('visor').addEventListener('click', () => { $('visor').hidden = true; $('visor').innerHTML = ''; });

// Botón "atrás" del teléfono: vuelve a la lista (guardando antes si estabas editando)
window.addEventListener('popstate', async () => {
  if (!S.user) return;
  if (S.view === 'editor') await guardarAhora();
  try {
    if (S.user.rol === 'SUPER') { if (S.view === 'revision') await cargarBandeja(); setView('bandeja'); }
    else { await recargarHome(); setView('home'); }
  } catch (e) { toast(e.message, true); setView(S.user.rol === 'SUPER' ? 'bandeja' : 'home'); }
});

window.addEventListener('online', () => { if (S.view === 'editor' && S.dirty) guardarAhora(); });

/* ---------------- inicio ---------------- */

history.replaceState({ v: 'root' }, '');
// Enlace del maestro guía (…#/maestro/<código>): no pide RUT ni inicia sesión
M.token = tokenDeUrl();
window.addEventListener('hashchange', () => { if (tokenDeUrl() && tokenDeUrl() !== M.token) location.reload(); });
if (M.token) { S.view = 'maestro'; render(); maestroCargar(); }
else { render(); }
let rutGuardado = '';
try { rutGuardado = localStorage.getItem('dual:rut') || ''; } catch (e) {}
if (rutGuardado && !M.token) {
  app.innerHTML = '<div class="cargando">Entrando…</div>';
  entrar(rutGuardado, true).catch(() => { render(); });
}

// Al tocar un aviso con la app abierta, el service worker pide refrescar la lista
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('message', async ev => {
    if (!ev.data || ev.data.tipo !== 'aviso' || !S.user) return;
    try {
      if (S.view === 'bandeja') { await cargarBandeja(); render(); }
      else if (S.view === 'home') { await recargarHome(); render(); }
    } catch (e) {}
  });
}

if ('serviceWorker' in navigator && location.protocol.indexOf('http') === 0) {
  window.addEventListener('load', () => { navigator.serviceWorker.register('sw.js').catch(() => {}); });
}
})();
