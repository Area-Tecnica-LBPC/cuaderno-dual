/**
 * API de la app (PWA) de cuadernos duales.
 * Archivo nuevo del mismo proyecto de Apps Script (junto a Code.gs e Index.html).
 *
 * La app envía peticiones POST (texto JSON) a la URL /exec. Aquí se guardan:
 *  - los cuadernos en la pestaña CUADERNOS (una fila por alumno y semana),
 *  - las fotos de evidencia y los PDF en tu Google Drive (carpeta "Cuadernos Duales <año>").
 *
 * Flujo de estados: BORRADOR -> ENVIADO -> APROBADO (marca VERDADERO en REGISTRO)
 *                                      \-> DEVUELTO (con comentario) -> ENVIADO ...
 *
 * Visto bueno del maestro guía (opcional): al enviar, el alumno obtiene un enlace único (token)
 * que le manda al maestro. El maestro lee el informe y firma con el dedo o marca "doy mi visto
 * bueno" (comentario opcional). Queda en las columnas TOKEN y VISTO y aparece en el PDF.
 */

const DUAL = {
  hojaCuadernos: 'CUADERNOS',
  anio: 2026,
  carpetaRaiz: 'Cuadernos Duales',
  avisarASuper: true,             // los avisos de cuadernos enviados llegan también al profesor principal cuando hay encargado de la especialidad
  especialidad: 'ELECTRICIDAD',   // la que se usa si la columna G (ESPECIALIDAD) de la pestaña ID está vacía
  // Qué formato usa cada especialidad (nombre en MAYÚSCULAS, igual que en la columna G de ID): 'modulo' o 'concepto'
  formatoPorEspecialidad: {
    'ELECTRICIDAD': 'modulo',
    'ADMINISTRACION': 'concepto'
  },
  titulo: 'Pauta del estudiante en alternancia en empresa (Cuaderno Dual)',
  encabezado: [
    'I. MUNICIPALIDAD DE LOS ÁLAMOS',
    'LICEO BICENTENARIO POLITÉCNICO CAUPOLICÁN',
    'LOS ÁLAMOS',
    'FONO 41- 2533255',
    'lpcaupolican@gmail.com'
  ],
  // Archivos de logo que subes a Drive: Cuadernos Duales <año> / _plantilla
  logos: ['logo_liceo.png', 'logo_bicentenario.png'],
  diasPorDefecto: 2,
  maxDias: 5,
  maxImgPorDia: 4,
  maxImgSemana: 12,
  maxImgBytes: 3 * 1024 * 1024,
  maxTexto: 3000
};

// Formatos de cuaderno. Cada especialidad usa uno (ver DUAL.formatoPorEspecialidad).
//  tipo 'linea' = una línea de texto; 'caja' = recuadro grande; 'maestro' = maestro guía (fijo, viene de la pestaña ID)
const FORMATOS = {
  modulo: {
    campos: [
      { k: 'modulo', label: 'Módulo que trabajamos durante la semana', tipo: 'linea', falta: 'Módulo trabajado en la semana' },
      { tipo: 'maestro', label: 'Maestro guía' },
      { k: 'seccion', label: 'Sección de la empresa donde trabajé esta semana', tipo: 'linea', falta: 'Sección de la empresa' }
    ],
    cierre: { titulo: 'Autoevaluación del trabajo realizado', campos: [
      { k: 'destacados', label: 'Aspectos destacados', tipo: 'caja', falta: 'Aspectos destacados' },
      { k: 'aldebe', label: 'Aspectos al debe', tipo: 'caja', falta: 'Aspectos al debe' }
    ] }
  },
  concepto: {
    campos: [
      { tipo: 'maestro', label: 'Maestro guía' },
      { k: 'concepto', label: 'Concepto', tipo: 'linea', falta: 'Concepto' },
      { k: 'quees', label: '¿Qué es?', tipo: 'linea', falta: '¿Qué es?' },
      { k: 'parasirve', label: '¿Para qué sirve?', tipo: 'caja', falta: '¿Para qué sirve?' }
    ],
    cierre: { titulo: 'Conclusión', campos: [
      { k: 'conclusion', label: '', tipo: 'caja', falta: 'Conclusión' }
    ] }
  }
};

function formatoDe(especialidad) {
  const f = DUAL.formatoPorEspecialidad[String(especialidad || '').trim().toUpperCase()] || 'modulo';
  return FORMATOS[f];
}

function camposDe(fmt) {
  return fmt.campos.concat(fmt.cierre.campos).filter(c => c.k);
}

const COLS_CUAD = ['clave', 'curso', 'alumno', 'semanaKey', 'etiqueta', 'numero', 'estado', 'datos', 'actualizado', 'enviado', 'comentario', 'pdf', 'token', 'visto'];
const ESTADOS_EDITABLES = ['BORRADOR', 'DEVUELTO'];

/* ====================== entrada de la API ====================== */

function doPost(e) {
  let out;
  COLA_AVISOS = [];
  try {
    const req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    out = despachar(String(req.action || ''), req);
  } catch (err) {
    const m = String((err && err.message) || err);
    if (m.indexOf('U:') !== 0) console.error(m + (err && err.stack ? '\n' + err.stack : '')); // solo errores inesperados
    out = { ok: false, error: m.indexOf('U:') === 0 ? m.slice(2) : 'Error del servidor. Intenta nuevamente.' };
  }
  vaciarAvisos(); // notificaciones push pendientes (nunca afecta la respuesta)
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function despachar(accion, req) {
  switch (accion) {
    case 'login': return apiLogin(req);
    case 'semana': return apiSemana(req);
    case 'guardar': return apiGuardar(req);
    case 'enviar': return apiEnviar(req);
    case 'subirImagen': return apiSubirImagen(req);
    case 'quitarImagen': return apiQuitarImagen(req);
    case 'imagen': return apiImagen(req);
    case 'pdf': return apiPdf(req);
    case 'bandeja': return apiBandeja(req);
    case 'ver': return apiVer(req);
    case 'revisar': return apiRevisar(req);
    case 'enlaceMaestro': return apiEnlaceMaestro(req);
    case 'registrarPush': return apiRegistrarPush(req);
    case 'quitarPush': return apiQuitarPush(req);
    // acciones del maestro guía: no usan RUT, solo el enlace único (token)
    case 'maestroVer': return apiMaestroVer(req);
    case 'maestroImagen': return apiMaestroImagen(req);
    case 'maestroFirmar': return apiMaestroFirmar(req);
    default: return fallo('Acción no válida.');
  }
}

// Mensaje de error que sí se muestra al usuario
function fallo(msg) { throw new Error('U:' + msg); }

function conLock(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try { return fn(); } finally { lock.releaseLock(); }
}

// Se ejecuta desde el menú para autorizar permisos y crear la carpeta en Drive
function autorizar() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const raiz = carpetaRaiz();
  subcarpeta(raiz, '_plantilla');
  hojaCuadernos(ss);
  ss.toast('Carpeta lista en tu Drive: "' + raiz.getName() + '". Sube ahí, en _plantilla, los logos.', 'Cuadernos duales', 10);
}

/* ====================== identidad ====================== */

function leerIds(ss) {
  const filas = ss.getSheetByName(CONFIG.hojaIds).getDataRange().getValues().slice(1);
  return filas.filter(f => String(f[2]).trim()).map(f => ({
    rutLimpio: limpiarId(f[2]),
    rol: String(f[3]).trim().toUpperCase() === CONFIG.rolSuper ? 'SUPER' : String(f[3]).trim().toUpperCase() === 'ENCARGADO' ? 'ENCARGADO' : 'ALUMNO',
    curso: String(f[0]).trim(),
    nombre: String(f[1]).trim(),
    empresa: String(f[4] || '').trim(),
    maestro: String(f[5] || '').trim(),
    especialidad: String(f[6] || '').trim() || DUAL.especialidad
  }));
}

function identificar(rut) {
  const id = limpiarId(rut);
  if (id.length < 4) return null;
  return leerIds(SpreadsheetApp.getActiveSpreadsheet()).filter(x => x.rutLimpio === id)[0] || null;
}

function identPorNombre(ss, curso, nombre) {
  return leerIds(ss).filter(x => x.rol === 'ALUMNO' && mismoCurso(x.curso, curso) && normNombre(x.nombre) === normNombre(nombre))[0] || null;
}

function alumnoDe(req) {
  const id = identificar(req.rut);
  if (!id) fallo('RUT no encontrado.');
  if (id.rol !== 'ALUMNO') fallo('Esta acción es solo para alumnos.');
  return id;
}

// Quien revisa cuadernos: el profesor principal (todo) o un encargado (solo los de su especialidad)
function superDe(req) {
  const id = identificar(req.rut);
  if (!id || (id.rol !== 'SUPER' && id.rol !== 'ENCARGADO')) fallo('Acceso restringido.');
  return id;
}

function espNorm(e) { return String(e || '').trim().toUpperCase(); }

// Especialidad de cada alumno: clave "curso|nombre" -> ESPECIALIDAD
function mapaEspecialidades(ss) {
  const m = {};
  leerIds(ss).filter(x => x.rol === 'ALUMNO').forEach(x => { m[claveCurso(x.curso) + '|' + k(x.nombre)] = espNorm(x.especialidad); });
  return m;
}

function puedeRevisar(rev, mapa, curso, alumno) {
  if (rev.rol === 'SUPER') return true;
  return mapa[claveCurso(curso) + '|' + k(alumno)] === espNorm(rev.especialidad);
}

function claveEncargados(esp) { return 'ESP|' + espNorm(esp); }

function claveDe(id, key) { return [claveCurso(id.curso), k(id.nombre), key].join('|'); }

/* ====================== hoja CUADERNOS ====================== */

function hojaCuadernos(ss) {
  let sh = ss.getSheetByName(DUAL.hojaCuadernos);
  if (!sh) {
    sh = ss.insertSheet(DUAL.hojaCuadernos);
    sh.setFrozenRows(1);
    sh.getRange('A1').setNote('Hoja que usa la app de cuadernos duales. No edites a mano las columnas CLAVE, DATOS, PDF, TOKEN ni VISTO.');
  }
  const n = COLS_CUAD.length;
  if (sh.getMaxColumns() < n) sh.insertColumnsAfter(sh.getMaxColumns(), n - sh.getMaxColumns());
  // Si faltan encabezados (hoja nueva o creada con una versión anterior) se completan
  if (String(sh.getRange(1, n).getValue()) !== COLS_CUAD[n - 1].toUpperCase()) {
    sh.getRange(1, 1, sh.getMaxRows(), n).setNumberFormat('@'); // todo como texto
    sh.getRange(1, 1, 1, n).setValues([COLS_CUAD.map(c => c.toUpperCase())]).setFontWeight('bold');
  }
  return sh;
}

function parseDatos(s) {
  try {
    const d = JSON.parse(s);
    if (d && Array.isArray(d.dias)) return d;
  } catch (e) {}
  return plantilla({ dias: '', mes: '' });
}

function filaAObj(v, conDatos) {
  const o = {};
  COLS_CUAD.forEach((c, i) => { o[c] = v[i]; });
  o.numero = Number(o.numero) || 0;
  o.datos = conDatos === false ? null : parseDatos(o.datos);
  return o;
}

function objAFila(o) {
  return COLS_CUAD.map(c => c === 'datos' ? JSON.stringify(o.datos) : (o[c] === undefined || o[c] === null ? '' : o[c]));
}

function buscarFila(sh, clave) {
  const ult = sh.getLastRow();
  if (ult < 2) return 0;
  const vals = sh.getRange(2, 1, ult - 1, 1).getValues();
  const i = vals.findIndex(r => r[0] === clave);
  return i < 0 ? 0 : i + 2;
}

function buscarFilaToken(sh, token) {
  const ult = sh.getLastRow();
  if (ult < 2 || !/^[a-f0-9]{32,80}$/.test(token)) return 0;
  const vals = sh.getRange(2, COLS_CUAD.indexOf('token') + 1, ult - 1, 1).getValues();
  const i = vals.findIndex(r => r[0] === token);
  return i < 0 ? 0 : i + 2;
}

function leerPorToken(sh, token) {
  const n = buscarFilaToken(sh, String(token || '').trim().toLowerCase());
  if (!n) return null;
  const c = filaAObj(sh.getRange(n, 1, 1, COLS_CUAD.length).getValues()[0]);
  c.fila = n;
  return c;
}

function nuevoToken() { return (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '').toLowerCase(); }

function parseVisto(s) {
  try {
    const v = JSON.parse(s);
    if (v && (v.tipo === 'firma' || v.tipo === 'visto')) return v;
  } catch (e) {}
  return null;
}

function fechaLarga(iso) {
  iso = String(iso || '');
  return iso.length >= 16 ? iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(0, 4) + ' ' + iso.slice(11, 16) : '';
}

function leerCuaderno(sh, clave) {
  const n = buscarFila(sh, clave);
  if (!n) return null;
  const c = filaAObj(sh.getRange(n, 1, 1, COLS_CUAD.length).getValues()[0]);
  c.fila = n;
  return c;
}

function leerTodas(sh, conDatos) {
  const ult = sh.getLastRow();
  if (ult < 2) return [];
  return sh.getRange(2, 1, ult - 1, COLS_CUAD.length).getValues().map(v => filaAObj(v, conDatos));
}

function guardarCuaderno(sh, c) {
  if (!c.fila) {
    c.fila = Math.max(sh.getLastRow(), 1) + 1;
    if (c.fila > sh.getMaxRows()) {
      sh.insertRowsAfter(sh.getMaxRows(), 500);
      sh.getRange(c.fila, 1, 500, COLS_CUAD.length).setNumberFormat('@');
    }
  }
  sh.getRange(c.fila, 1, 1, COLS_CUAD.length).setValues([objAFila(c)]);
}

function ahora() {
  return Utilities.formatDate(new Date(), SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone(), "yyyy-MM-dd'T'HH:mm:ss");
}

function pad2(n) { return ('0' + n).slice(-2); }

/* ====================== semanas del alumno ====================== */

function filaRegistro(h, nombre) {
  const reg = h.sh;
  const ult = reg.getLastRow();
  if (ult < CONFIG.primeraFilaAlumnos) return 0;
  const v = reg.getRange(CONFIG.primeraFilaAlumnos, 1, ult - CONFIG.primeraFilaAlumnos + 1, CONFIG.colNombre).getValues();
  const i = v.findIndex(r => (!h.filtrar || mismoCurso(r[0], h.curso)) && normNombre(r[1]) === normNombre(nombre));
  return i < 0 ? 0 : i + CONFIG.primeraFilaAlumnos;
}

// Todas las semanas del registro con su estado en la hoja. "aplica" = la celda tiene VERDADERO o FALSO.
// "numero" cuenta las semanas del curso sin contar las marcadas "sin dual".
function semanasAlumno(ss, id) {
  const h = hojaDeCurso(ss, id.curso);
  if (!h) fallo('No se encontró la hoja de tu curso. Avísale a tu profesor.');
  const reg = h.sh;
  const columnas = columnasRegistro(reg);
  const cal = leerCalendario(ss);
  const sin = delCurso(cal.sinDual, id.curso);
  const dias = delCurso(cal.dias, id.curso);
  const fila = filaRegistro(h, id.nombre);
  const ancho = columnas.length ? columnas[columnas.length - 1].col : 0;
  const vals = fila && ancho ? reg.getRange(fila, 1, 1, ancho).getValues()[0] : [];
  let n = 0;
  const semanas = columnas.map((c, i) => {
    const esSin = !!sin[c.key];
    if (!esSin) n++;
    const v = vals[c.col - 1];
    return {
      idx: i, key: c.key, etiqueta: c.etiqueta, mes: c.mes,
      numero: esSin ? null : n, dias: dias[c.key] || '',
      sinDual: esSin, motivo: sin[c.key] || '',
      aplica: !esSin && (v === true || v === false), hoja: v === true
    };
  });
  return { columnas: columnas, semanas: semanas };
}

function marcarEntregado(ss, c) {
  const h = hojaDeCurso(ss, c.curso);
  const reg = h && h.sh;
  const col = reg && columnasRegistro(reg).filter(x => x.key === c.semanaKey)[0];
  const fila = reg && filaRegistro(h, c.alumno);
  if (!col || !fila) fallo('No se encontró la casilla de esta semana en la hoja REGISTRO.');
  reg.getRange(fila, col.col).setValue(true);
}

/* ====================== contenido del cuaderno ====================== */

function plantilla(s, fmt) {
  fmt = fmt || formatoDe(DUAL.especialidad);
  const nums = String(s.dias || '').match(/\d{1,2}/g) || [];
  const mes = String(s.mes || '').toLowerCase();
  const fecha = n => (n ? n + (mes ? ' de ' + mes : '') : '');
  const dias = [];
  for (let i = 0; i < DUAL.diasPorDefecto; i++) dias.push({ texto: '', imgs: [] });
  const p = {
    diasTexto: String(s.dias || ''),
    desde: fecha(nums[0]), hasta: fecha(nums[nums.length - 1]),
    dias: dias
  };
  camposDe(fmt).forEach(c => { p[c.k] = ''; });
  return p;
}

function nuevoCuaderno(id, s) {
  return {
    fila: 0, clave: claveDe(id, s.key), curso: id.curso, alumno: id.nombre, semanaKey: s.key,
    etiqueta: s.etiqueta, numero: s.numero, estado: 'BORRADOR', datos: plantilla(s, formatoDe(id.especialidad)),
    actualizado: '', enviado: '', comentario: '', pdf: ''
  };
}

function txt(v, max) { return String(v == null ? '' : v).replace(/\r/g, '').trim().slice(0, max); }

// Reemplaza los textos con lo que envía la app. Las imágenes solo se cambian con subirImagen / quitarImagen.
function aplicarTextos(datos, d, fmt) {
  d = d || {};
  datos.desde = txt(d.desde, 40);
  datos.hasta = txt(d.hasta, 40);
  camposDe(fmt).forEach(c => { datos[c.k] = txt(d[c.k], c.tipo === 'linea' ? 200 : DUAL.maxTexto); });
  const nuevos = Array.isArray(d.dias) ? d.dias.slice(0, DUAL.maxDias) : [];
  let ultimoImg = -1;
  datos.dias.forEach((x, i) => { if (x.imgs.length) ultimoImg = i; });
  const largo = Math.max(nuevos.length, ultimoImg + 1, 1);
  const dias = [];
  for (let i = 0; i < largo; i++) {
    dias.push({
      texto: txt(nuevos[i] && nuevos[i].texto, DUAL.maxTexto),
      imgs: (datos.dias[i] && datos.dias[i].imgs) || []
    });
  }
  datos.dias = dias;
}

function faltantes(datos, fmt) {
  const f = [];
  fmt.campos.filter(c => c.k && !datos[c.k]).forEach(c => f.push(c.falta));
  if (!datos.dias.some(d => d.texto)) f.push('Descripción de al menos un día');
  fmt.cierre.campos.filter(c => !datos[c.k]).forEach(c => f.push(c.falta));
  return f;
}

// Visto bueno del maestro sin datos internos (la imagen de la firma se pide aparte)
function vistaVisto(c) {
  const v = parseVisto(c.visto);
  return v ? { tipo: v.tipo, nombre: v.nombre, comentario: v.comentario || '', fecha: v.fecha, firma: v.tipo === 'firma' && !!v.firmaId } : null;
}

function vistaCuaderno(c, id) {
  return {
    clave: c.clave, key: c.semanaKey, estado: c.estado, comentario: c.comentario,
    etiqueta: c.etiqueta, numero: c.numero, actualizado: c.actualizado, enviado: c.enviado,
    editable: ESTADOS_EDITABLES.indexOf(c.estado) >= 0,
    datos: c.datos, alumno: c.alumno, curso: c.curso,
    empresa: id ? id.empresa : '', maestro: id ? id.maestro : '', especialidad: id ? id.especialidad : DUAL.especialidad,
    formato: formatoDe(id ? id.especialidad : DUAL.especialidad),
    tienePdf: !!c.pdf,
    visto: vistaVisto(c),
    limites: { maxDias: DUAL.maxDias, maxImgPorDia: DUAL.maxImgPorDia, maxImgSemana: DUAL.maxImgSemana }
  };
}

// Devuelve el cuaderno de una semana listo para editar (crea uno en memoria si aún no existe)
function cuadernoEditable(ss, id, key) {
  const s = semanasAlumno(ss, id).semanas.filter(x => x.key === key && x.aplica)[0];
  if (!s) fallo('Esa semana no está disponible.');
  const sh = hojaCuadernos(ss);
  let c = leerCuaderno(sh, claveDe(id, key));
  if (c && c.estado === 'ENVIADO') fallo('Este cuaderno ya fue enviado y está en revisión.');
  if (c && c.estado === 'APROBADO') fallo('Este cuaderno ya fue aprobado.');
  if (!c) {
    if (s.hoja) fallo('Esta semana ya fue registrada por tu profesor.');
    c = nuevoCuaderno(id, s);
  }
  c.datos.diasTexto = s.dias;
  return { sh: sh, c: c };
}

/* ====================== acciones del alumno ====================== */

function apiLogin(req) {
  const id = identificar(req.rut);
  if (!id) return { ok: false, error: 'RUT no encontrado.' };
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const todas = leerTodas(hojaCuadernos(ss), false);

  if (id.rol === 'SUPER' || id.rol === 'ENCARGADO') {
    const mapa = mapaEspecialidades(ss);
    const suyas = todas.filter(f => puedeRevisar(id, mapa, f.curso, f.alumno));
    return { ok: true, rol: 'SUPER', encargado: id.rol === 'ENCARGADO', nombre: id.nombre, porRevisar: suyas.filter(f => f.estado === 'ENVIADO').length };
  }

  const info = semanasAlumno(ss, id);
  const union = unirColumnas(datosCursos(ss)); // los periodos se definen con las semanas de todos los cursos
  const periodos = leerPeriodos(ss, union);
  const periodo = periodos.filter(p => p.nombre === req.periodo)[0] || periodos.filter(p => p.vigente)[0] || periodos[0];
  const porClave = {};
  todas.forEach(f => { porClave[f.clave] = f; });
  const claves = clavesPeriodo(union, periodo);

  const semanas = info.semanas
    .filter(s => claves[s.key] && (s.aplica || s.sinDual))
    .map(s => {
      if (s.sinDual) return { key: s.key, etiqueta: s.etiqueta, dias: s.dias, estado: 'SIN_DUAL', motivo: s.motivo };
      const f = porClave[claveDe(id, s.key)];
      return {
        key: s.key, etiqueta: s.etiqueta, numero: s.numero, dias: s.dias,
        estado: f ? f.estado : (s.hoja ? 'APROBADO' : 'PENDIENTE'),
        soloHoja: !f && s.hoja,
        visto: f ? !!parseVisto(f.visto) : false,
        comentario: f ? f.comentario : ''
      };
    });
  const cols = info.columnas.filter(x => claves[x.key]);

  return {
    ok: true, rol: 'ALUMNO', nombre: id.nombre, curso: id.curso, empresa: id.empresa, maestro: id.maestro,
    periodos: periodos.map(p => p.nombre), periodo: periodo.nombre,
    rango: cols.length ? cols[0].etiqueta + ' → ' + cols[cols.length - 1].etiqueta : '',
    cierre: periodo.fin ? Utilities.formatDate(periodo.fin, ss.getSpreadsheetTimeZone(), 'dd/MM/yyyy') : '',
    aviso: calcularAviso(periodo, ss),
    semanas: semanas
  };
}

function apiSemana(req) {
  const id = alumnoDe(req);
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const s = semanasAlumno(ss, id).semanas.filter(x => x.key === req.key && x.aplica)[0];
  if (!s) fallo('Esa semana no está disponible.');
  let c = leerCuaderno(hojaCuadernos(ss), claveDe(id, s.key));
  if (!c) {
    if (s.hoja) fallo('Esta semana ya fue registrada por tu profesor.');
    c = nuevoCuaderno(id, s);
  }
  return { ok: true, cuaderno: vistaCuaderno(c, id) };
}

function apiGuardar(req) {
  const id = alumnoDe(req);
  return conLock(() => {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const e = cuadernoEditable(ss, id, String(req.key || ''));
    aplicarTextos(e.c.datos, req.datos, formatoDe(id.especialidad));
    e.c.actualizado = ahora();
    guardarCuaderno(e.sh, e.c);
    return { ok: true, actualizado: e.c.actualizado, dias: e.c.datos.dias.length };
  });
}

function apiEnviar(req) {
  const id = alumnoDe(req);
  return conLock(() => {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const e = cuadernoEditable(ss, id, String(req.key || ''));
    aplicarTextos(e.c.datos, req.datos, formatoDe(id.especialidad));
    const falta = faltantes(e.c.datos, formatoDe(id.especialidad));
    if (falta.length) {
      e.c.actualizado = ahora();
      guardarCuaderno(e.sh, e.c); // se guarda como borrador igualmente
      return { ok: false, error: 'Falta completar: ' + falta.join(', ') + '.', guardado: true };
    }
    e.c.estado = 'ENVIADO';
    e.c.enviado = ahora();
    e.c.actualizado = e.c.enviado;
    e.c.comentario = '';
    e.c.visto = '';                        // si el profesor lo había devuelto, el contenido pudo cambiar
    if (!e.c.token) e.c.token = nuevoToken();
    guardarCuaderno(e.sh, e.c);
    const msg = recortar(e.c.alumno + ' (' + e.c.curso + ') · ' + e.c.etiqueta, 120);
    const hayEncargado = leerIds(ss).some(x => x.rol === 'ENCARGADO' && espNorm(x.especialidad) === espNorm(id.especialidad));
    if (!hayEncargado || DUAL.avisarASuper) encolarAviso('SUPER', '', 'Cuaderno para revisar', msg);
    if (hayEncargado) encolarAviso('ENCARGADO', claveEncargados(id.especialidad), 'Cuaderno para revisar', msg);
    return { ok: true, estado: 'ENVIADO', token: e.c.token };
  });
}

function apiSubirImagen(req) {
  const id = alumnoDe(req);
  return conLock(() => {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const e = cuadernoEditable(ss, id, String(req.key || ''));
    const dia = Number(req.dia);
    const dias = e.c.datos.dias;
    if (!(dia >= 0 && dia < dias.length)) fallo('Día no válido. Guarda el borrador e inténtalo de nuevo.');
    const total = dias.reduce((s, x) => s + x.imgs.length, 0);
    if (dias[dia].imgs.length >= DUAL.maxImgPorDia) fallo('Máximo ' + DUAL.maxImgPorDia + ' fotos por día.');
    if (total >= DUAL.maxImgSemana) fallo('Máximo ' + DUAL.maxImgSemana + ' fotos por semana.');
    const mime = String(req.mime || '').toLowerCase();
    if (['image/jpeg', 'image/png'].indexOf(mime) < 0) fallo('Formato de imagen no permitido (usa JPG o PNG).');
    const bytes = Utilities.base64Decode(String(req.b64 || ''));
    if (!bytes.length || bytes.length > DUAL.maxImgBytes) fallo('La imagen es demasiado grande.');
    const nombre = 'Semana' + pad2(e.c.numero) + '_dia' + (dia + 1) + '_' + Date.now() + (mime === 'image/png' ? '.png' : '.jpg');
    const file = carpetaEvidencias(id).createFile(Utilities.newBlob(bytes, mime, nombre));
    dias[dia].imgs.push({ id: file.getId(), nombre: nombre });
    e.c.actualizado = ahora();
    guardarCuaderno(e.sh, e.c);
    return { ok: true, id: file.getId(), nombre: nombre };
  });
}

function apiQuitarImagen(req) {
  const id = alumnoDe(req);
  return conLock(() => {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const e = cuadernoEditable(ss, id, String(req.key || ''));
    let quitada = false;
    e.c.datos.dias.forEach(d => {
      const i = d.imgs.findIndex(x => x.id === req.id);
      if (i >= 0) { d.imgs.splice(i, 1); quitada = true; }
    });
    if (!quitada) fallo('Imagen no encontrada.');
    try { DriveApp.getFileById(String(req.id)).setTrashed(true); } catch (err) { console.error(err.message); }
    e.c.actualizado = ahora();
    guardarCuaderno(e.sh, e.c);
    return { ok: true };
  });
}

// Cuaderno al que tiene acceso quien consulta: el alumno solo el suyo (key), el profesor cualquiera (clave)
function cuadernoAccesible(req) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = hojaCuadernos(ss);
  let c, id = null;
  if (req.clave) {
    const rev = superDe(req);
    c = leerCuaderno(sh, String(req.clave));
    if (c && !puedeRevisar(rev, mapaEspecialidades(ss), c.curso, c.alumno)) fallo('Cuaderno no encontrado.');
  } else {
    id = alumnoDe(req);
    c = leerCuaderno(sh, claveDe(id, String(req.key || '')));
  }
  if (!c) fallo('Cuaderno no encontrado.');
  return { ss: ss, sh: sh, c: c, id: id };
}

function imagenDe(c, id) {
  let fileId = String(id || '');
  if (fileId === 'firma') {
    const v = parseVisto(c.visto);
    if (!v || !v.firmaId) fallo('Firma no encontrada.');
    fileId = v.firmaId;
  } else if (!c.datos.dias.some(d => d.imgs.some(x => x.id === fileId))) {
    fallo('Imagen no encontrada.');
  }
  const blob = DriveApp.getFileById(fileId).getBlob();
  return { ok: true, mime: blob.getContentType(), b64: Utilities.base64Encode(blob.getBytes()) };
}

function apiImagen(req) {
  return imagenDe(cuadernoAccesible(req).c, req.id);
}

function apiPdf(req) {
  const a = cuadernoAccesible(req);
  if (a.c.estado !== 'APROBADO') fallo('El informe estará disponible cuando el profesor apruebe el cuaderno.');
  return conLock(() => {
    const f = pdfDe(a.ss, a.sh, a.c);
    return { ok: true, nombre: f.getName(), b64: Utilities.base64Encode(f.getBlob().getBytes()) };
  });
}

/* ====================== visto bueno del maestro guía ====================== */

// El alumno pide el enlace para mandárselo a su maestro (solo cuadernos ya enviados)
function apiEnlaceMaestro(req) {
  const id = alumnoDe(req);
  return conLock(() => {
    const sh = hojaCuadernos(SpreadsheetApp.getActiveSpreadsheet());
    const c = leerCuaderno(sh, claveDe(id, String(req.key || '')));
    if (!c || ['ENVIADO', 'DEVUELTO', 'APROBADO'].indexOf(c.estado) < 0) fallo('Primero envía el cuaderno para poder compartirlo con tu maestro guía.');
    if (!c.token) { c.token = nuevoToken(); guardarCuaderno(sh, c); }
    return { ok: true, token: c.token };
  });
}

function cuadernoDeMaestro(req) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = hojaCuadernos(ss);
  const c = leerPorToken(sh, req.token);
  if (!c || ['ENVIADO', 'DEVUELTO', 'APROBADO'].indexOf(c.estado) < 0) fallo('Este enlace no es válido o el cuaderno ya no está disponible.');
  return { ss: ss, sh: sh, c: c };
}

function apiMaestroVer(req) {
  const a = cuadernoDeMaestro(req);
  const v = vistaCuaderno(a.c, identPorNombre(a.ss, a.c.curso, a.c.alumno));
  v.clave = ''; // no se entrega la clave interna
  v.editable = false;
  v.puedeFirmar = (a.c.estado === 'ENVIADO' || a.c.estado === 'APROBADO') && !v.visto;
  return { ok: true, cuaderno: v };
}

function apiMaestroImagen(req) {
  return imagenDe(cuadernoDeMaestro(req).c, req.id);
}

// Un solo uso: cuando ya hay visto bueno no se puede cambiar (si el profesor devuelve el cuaderno, se reinicia al reenviarlo)
function apiMaestroFirmar(req) {
  return conLock(() => {
    const a = cuadernoDeMaestro(req);
    const c = a.c;
    if (c.estado === 'DEVUELTO') fallo('El alumno está corrigiendo este cuaderno. Podrás dar tu visto bueno cuando lo vuelva a enviar.');
    if (parseVisto(c.visto)) fallo('Este cuaderno ya tiene tu visto bueno. ¡Gracias!');
    const tipo = req.tipo === 'firma' ? 'firma' : 'visto';
    const nombre = txt(req.nombre, 80);
    if (nombre.length < 3) fallo('Escribe tu nombre completo.');
    const v = { tipo: tipo, nombre: nombre, comentario: txt(req.comentario, 500), fecha: ahora(), firmaId: '' };
    if (tipo === 'visto') {
      if (req.acepto !== true) fallo('Marca la casilla "Doy mi visto bueno".');
    } else {
      const bytes = Utilities.base64Decode(String(req.firma || ''));
      // Apps Script devuelve los bytes con signo (-128..127): se pasan a 0..255 antes de comparar
      const b = i => bytes[i] & 0xFF;
      const png = bytes.length > 8 && b(0) === 0x89 && b(1) === 0x50 && b(2) === 0x4E && b(3) === 0x47;
      if (!png) fallo('No se pudo leer la firma. Inténtalo de nuevo.');
      if (bytes.length > 300 * 1024) fallo('La firma es demasiado grande.');
      const id = identPorNombre(a.ss, c.curso, c.alumno) || { curso: c.curso, nombre: c.alumno };
      const nom = 'Firma_maestro_' + c.semanaKey.replace(/[^a-z0-9]/gi, '') + '_' + Date.now() + '.png';
      v.firmaId = subcarpeta(carpetaAlumno(id.curso, id.nombre), 'firmas').createFile(Utilities.newBlob(bytes, 'image/png', nom)).getId();
    }
    c.visto = JSON.stringify(v);
    let regenerar = false;
    if (c.estado === 'APROBADO' && c.pdf) { // el PDF ya existía sin este visto bueno: se vuelve a crear
      try { DriveApp.getFileById(c.pdf).setTrashed(true); } catch (e) {}
      c.pdf = '';
      regenerar = true;
    }
    guardarCuaderno(a.sh, c);
    if (regenerar) { try { pdfDe(a.ss, a.sh, c); } catch (err) { console.error(err.message + '\n' + err.stack); } }
    return { ok: true, visto: vistaVisto(c) };
  });
}

/* ====================== acciones del profesor ====================== */

function apiBandeja(req) {
  const rev = superDe(req);
  const ss0 = SpreadsheetApp.getActiveSpreadsheet();
  const mapa = mapaEspecialidades(ss0);
  const filas = leerTodas(hojaCuadernos(ss0), false).filter(f => puedeRevisar(rev, mapa, f.curso, f.alumno)).map(f => ({
    clave: f.clave, curso: f.curso, alumno: f.alumno, etiqueta: f.etiqueta, numero: f.numero,
    estado: f.estado, enviado: f.enviado, comentario: f.comentario, visto: !!parseVisto(f.visto)
  }));
  return { ok: true, filas: filas };
}

function apiVer(req) {
  const rev = superDe(req);
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const c = leerCuaderno(hojaCuadernos(ss), String(req.clave || ''));
  if (!c || !puedeRevisar(rev, mapaEspecialidades(ss), c.curso, c.alumno)) fallo('Cuaderno no encontrado.');
  return { ok: true, cuaderno: vistaCuaderno(c, identPorNombre(ss, c.curso, c.alumno)) };
}

function apiRevisar(req) {
  const rev = superDe(req);
  return conLock(() => {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sh = hojaCuadernos(ss);
    const c = leerCuaderno(sh, String(req.clave || ''));
    if (!c || !puedeRevisar(rev, mapaEspecialidades(ss), c.curso, c.alumno)) fallo('Cuaderno no encontrado.');
    if (c.estado !== 'ENVIADO') fallo('Este cuaderno no está pendiente de revisión.');
    const comentario = txt(req.comentario, 500);

    if (req.accion === 'devolver') {
      if (!comentario) fallo('Escribe un comentario para devolver el cuaderno.');
      c.estado = 'DEVUELTO';
      c.comentario = comentario;
      c.actualizado = ahora();
      guardarCuaderno(sh, c);
      encolarAviso('ALUMNO', claveDestino(c.curso, c.alumno), 'Cuaderno devuelto', recortar('Tu profesor te dejó un comentario en ' + c.etiqueta + ': ' + comentario, 140));
      return { ok: true, estado: 'DEVUELTO' };
    }
    if (req.accion === 'aprobar') {
      marcarEntregado(ss, c); // si falla, no se cambia nada
      c.estado = 'APROBADO';
      c.comentario = comentario;
      c.actualizado = ahora();
      guardarCuaderno(sh, c);
      encolarAviso('ALUMNO', claveDestino(c.curso, c.alumno), 'Cuaderno aprobado ✔', recortar('Tu cuaderno de ' + c.etiqueta + ' fue aprobado. Ya puedes descargar el PDF.', 140));
      let aviso = '';
      try { pdfDe(ss, sh, c); } catch (err) {
        console.error(err.message + '\n' + err.stack);
        aviso = 'Aprobado y marcado en la hoja, pero el PDF no se pudo crear aún. Se intentará de nuevo al descargarlo.';
      }
      return { ok: true, estado: 'APROBADO', aviso: aviso };
    }
    return fallo('Acción no válida.');
  });
}

/* ====================== Drive ====================== */

function carpetaRaiz() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('CARPETA_RAIZ');
  if (id) {
    try {
      const f = DriveApp.getFolderById(id);
      if (!f.isTrashed()) return f;
    } catch (e) {}
  }
  const f = DriveApp.createFolder(DUAL.carpetaRaiz + ' ' + DUAL.anio);
  props.setProperty('CARPETA_RAIZ', f.getId());
  return f;
}

function subcarpeta(padre, nombre) {
  const it = padre.getFoldersByName(nombre);
  return it.hasNext() ? it.next() : padre.createFolder(nombre);
}

function carpetaAlumno(curso, nombre) { return subcarpeta(subcarpeta(carpetaRaiz(), curso), nombre); }
function carpetaEvidencias(id) { return subcarpeta(carpetaAlumno(id.curso, id.nombre), 'evidencias'); }

function logoBlob(nombre) {
  const it = subcarpeta(carpetaRaiz(), '_plantilla').getFilesByName(nombre);
  return it.hasNext() ? it.next().getBlob() : null;
}

/* ====================== PDF ====================== */

// Devuelve el PDF guardado en Drive; si no existe (o fue borrado) lo genera. Llamar dentro de conLock.
function pdfDe(ss, sh, c) {
  if (c.pdf) {
    try {
      const f = DriveApp.getFileById(c.pdf);
      if (!f.isTrashed()) return f;
    } catch (e) {}
  }
  const f = generarPdf(ss, c);
  c.pdf = f.getId();
  guardarCuaderno(sh, c);
  return f;
}

const PDF_NEGRO = '#000000';
const PDF_GRIS = '#d9d9d9';

function pdfFormato(p, o) {
  o = o || {};
  p.setFontFamily('Times New Roman');
  p.setFontSize(o.size || 10);
  p.setBold(!!o.bold);
  p.setItalic(false);
  p.setAlignment(o.align || DocumentApp.HorizontalAlignment.LEFT);
  p.setSpacingBefore(0);
  p.setSpacingAfter(0);
  p.setLineSpacing(1);
  return p;
}

// Escribe "Etiqueta: valor" en una celda (etiqueta en negrita) respetando los saltos de línea del valor
function pdfEscribir(cell, etiqueta, valor, o) {
  o = o || {};
  const lineas = String(valor || '').split('\n');
  const p0 = cell.getChild(0).asParagraph();
  p0.setText((etiqueta || '') + lineas[0]);
  pdfFormato(p0, o);
  if (etiqueta && !o.bold) {
    const t = p0.editAsText();
    t.setBold(0, etiqueta.length - 1, true);
    const largo = p0.getText().length;
    if (largo > etiqueta.length) t.setBold(etiqueta.length, largo - 1, false);
  }
  for (let i = 1; i < lineas.length; i++) pdfFormato(cell.appendParagraph(lineas[i]), o);
}

function pdfCelda(cell, ancho, fondo) {
  cell.setPaddingTop(3);
  cell.setPaddingBottom(3);
  cell.setPaddingLeft(5);
  cell.setPaddingRight(5);
  if (ancho) cell.setWidth(ancho);
  if (fondo) cell.setBackgroundColor(fondo);
}

function pdfTabla(body, filas, anchos, grisPrimeraCol) {
  const t = body.appendTable(filas);
  t.setBorderColor(PDF_NEGRO);
  t.setBorderWidth(0.5);
  for (let r = 0; r < filas.length; r++) {
    for (let c = 0; c < filas[r].length; c++) {
      pdfCelda(t.getCell(r, c), anchos[c], grisPrimeraCol && c === 0 ? PDF_GRIS : null);
    }
  }
  return t;
}

function pdfEspacio(body, size) {
  const p = body.appendParagraph(' ');
  pdfFormato(p, { size: size || 3 });
  return p;
}

function pdfEscalar(img, altoMax, anchoMax) {
  const w = img.getWidth(), h = img.getHeight();
  const f = Math.min(altoMax ? altoMax / h : 1e9, anchoMax ? anchoMax / w : 1e9, 1e9);
  img.setWidth(Math.round(w * f));
  img.setHeight(Math.round(h * f));
}

function generarPdf(ss, c) {
  const id = identPorNombre(ss, c.curso, c.alumno) || { empresa: '', maestro: '', especialidad: DUAL.especialidad };
  const fmt = formatoDe(id.especialidad);
  const d = c.datos;
  const CENTRO = DocumentApp.HorizontalAlignment.CENTER;
  const doc = DocumentApp.create('tmp ' + c.clave);
  const body = doc.getBody();
  body.setPageWidth(595);
  body.setPageHeight(842);
  body.setMarginTop(34);
  body.setMarginBottom(34);
  body.setMarginLeft(42);
  body.setMarginRight(42);
  body.getParagraphs().forEach(p => pdfFormato(p, { size: 2 })); // párrafo vacío inicial

  // Encabezado: logo | datos del liceo | logo
  const cab = body.appendTable([['', '', '']]);
  cab.setBorderWidth(0);
  [90, 331, 90].forEach((w, i) => pdfCelda(cab.getCell(0, i), w, null));
  [0, 2].forEach(i => {
    try {
      const b = logoBlob(DUAL.logos[i === 0 ? 0 : 1]);
      if (b) pdfEscalar(cab.getCell(0, i).appendImage(b), 62, 86);
    } catch (e) { console.error('logo: ' + e.message); }
  });
  DUAL.encabezado.forEach((l, i) => {
    if (i === 0) { pdfEscribir(cab.getCell(0, 1), '', l, { size: 8, align: CENTRO }); }
    else { pdfFormato(cab.getCell(0, 1).appendParagraph(l), { size: 8, align: CENTRO }); }
  });

  const titulo = body.appendParagraph(DUAL.titulo);
  pdfFormato(titulo, { size: 12, bold: true, align: CENTRO });
  titulo.setSpacingBefore(10);
  titulo.setSpacingAfter(8);

  // Datos del estudiante
  const t1 = pdfTabla(body, [['', ''], ['', ''], ['', '']], [100, 411], true);
  [['Estudiante:', c.alumno], ['Especialidad:', id.especialidad], ['Empresa:', id.empresa]].forEach((f, r) => {
    pdfEscribir(t1.getCell(r, 0), '', f[0]);
    pdfEscribir(t1.getCell(r, 1), '', f[1]);
  });
  pdfEspacio(body, 6);

  // Semana
  const t2 = pdfTabla(body, [['', '', '']], [171, 170, 170], false);
  pdfEscribir(t2.getCell(0, 0), 'Semana N°: ', pad2(c.numero));
  pdfEscribir(t2.getCell(0, 1), 'Desde el día: ', d.desde);
  pdfEscribir(t2.getCell(0, 2), 'Hasta el día: ', d.hasta);
  pdfEspacio(body, 1);
  const t3 = pdfTabla(body, fmt.campos.map(() => ['']), [511], false);
  fmt.campos.forEach((cp, r) => {
    pdfEscribir(t3.getCell(r, 0), cp.label + (/[?:]$/.test(cp.label) ? ' ' : ': '), cp.tipo === 'maestro' ? id.maestro : d[cp.k]);
    if (cp.tipo === 'caja' && String(d[cp.k] || '').length < 150) for (let i = 0; i < 3; i++) pdfFormato(t3.getCell(r, 0).appendParagraph(' '), { size: 12 });
  });
  pdfEspacio(body, 6);

  // Actividades de cada día
  const t4 = pdfTabla(body, [['']], [511], false);
  pdfCelda(t4.getCell(0, 0), 511, PDF_GRIS);
  pdfEscribir(t4.getCell(0, 0), '', 'Descripción de actividades realizadas cada día');
  pdfEspacio(body, 1);
  const filasDias = d.dias.map(() => ['', '']);
  const t5 = pdfTabla(body, filasDias, [55, 456], true);
  d.dias.forEach((dia, r) => {
    const etiqueta = t5.getCell(r, 0);
    etiqueta.setVerticalAlignment(DocumentApp.VerticalAlignment.CENTER);
    pdfEscribir(etiqueta, '', 'DÍA\n' + (r + 1), { align: CENTRO });
    const cel = t5.getCell(r, 1);
    pdfEscribir(cel, '', dia.texto || ' ');
    if (dia.imgs.length) {
      const pi = cel.appendParagraph('');
      pdfFormato(pi);
      pi.setSpacingBefore(4);
      dia.imgs.forEach(im => {
        try {
          const blob = DriveApp.getFileById(im.id).getBlob();
          pdfEscalar(pi.appendInlineImage(blob), 0, 215);
          pi.appendText('  ');
        } catch (e) { console.error('imagen: ' + e.message); }
      });
    }
  });
  pdfEspacio(body, 6);

  // Cierre (autoevaluación o conclusión, según el formato)
  const t6 = pdfTabla(body, [['']], [511], false);
  pdfCelda(t6.getCell(0, 0), 511, PDF_GRIS);
  pdfEscribir(t6.getCell(0, 0), '', fmt.cierre.titulo);
  pdfEspacio(body, 1);
  const t7 = pdfTabla(body, fmt.cierre.campos.map(() => ['']), [511], false);
  fmt.cierre.campos.forEach((cp, r) => {
    pdfEscribir(t7.getCell(r, 0), cp.label ? cp.label + (/[?:]$/.test(cp.label) ? ' ' : ': ') : '', d[cp.k]);
    if (!cp.label && String(d[cp.k] || '').length < 150) for (let i = 0; i < 4; i++) pdfFormato(t7.getCell(r, 0).appendParagraph(' '), { size: 12 });
  });
  pdfEspacio(body, 6);

  // Observaciones y visto bueno del maestro guía (con espacio para firmar a mano si no hay visto digital)
  const visto = parseVisto(c.visto);
  const t8 = pdfTabla(body, [['']], [511], false);
  pdfCelda(t8.getCell(0, 0), 511, PDF_GRIS);
  pdfEscribir(t8.getCell(0, 0), '', 'Observaciones y visto bueno del maestro guía');
  pdfEspacio(body, 1);
  const t9 = pdfTabla(body, [[''], ['']], [511], false);
  pdfEscribir(t9.getCell(0, 0), 'Comentario del maestro guía: ', visto ? (visto.comentario || 'Sin comentarios.') : '');
  const celF = t9.getCell(1, 0);
  if (visto) {
    pdfEscribir(celF, 'Firma: ', visto.tipo === 'firma' ? '' : 'Visto bueno otorgado digitalmente.');
    if (visto.tipo === 'firma' && visto.firmaId) {
      try {
        const pf = celF.appendParagraph('');
        pdfFormato(pf);
        pdfEscalar(pf.appendInlineImage(DriveApp.getFileById(visto.firmaId).getBlob()), 60, 200);
      } catch (e) { console.error('firma: ' + e.message); }
    }
    pdfFormato(celF.appendParagraph(visto.nombre + ' · ' + fechaLarga(visto.fecha)), { size: 9 });
  } else {
    pdfEscribir(celF, 'Firma del maestro guía: ', '');
    for (let i = 0; i < 3; i++) pdfFormato(celF.appendParagraph(' '), { size: 12 });
  }

  doc.saveAndClose();
  const docFile = DriveApp.getFileById(doc.getId());
  const pdf = docFile.getAs('application/pdf');
  pdf.setName('Semana ' + pad2(c.numero) + ' - ' + String(c.etiqueta).replace(' · ', ' ') + ' - ' + c.alumno + '.pdf');
  const archivo = carpetaAlumno(c.curso, c.alumno).createFile(pdf);
  docFile.setTrashed(true);
  return archivo;
}
