/**
 * Consulta de cuadernos duales por RUT.
 * Script vinculado a la hoja de cálculo (Extensiones > Apps Script).
 *
 * Pestañas:
 *  - Una pestaña POR CURSO, con el mismo nombre que el curso en la pestaña ID (por ejemplo "3E" y "4D"):
 *    fila 1 = meses (celdas combinadas), fila 2 = encabezados,
 *    A = CURSO, B = NOMBRE, C en adelante = casillas de cada semana (hasta la columna FALTANTES).
 *    Cada curso puede tener sus propias semanas. (Si no existe la pestaña de un curso, se usa REGISTRO
 *    con todos los cursos juntos, como en la versión anterior.)
 *  - ID: A = CURSO, B = NOMBRE, C = RUT (o clave del superusuario), D = ROL.
 *  - CALENDARIO (nueva): por curso, los días de cada semana y las semanas "sin dual" con su motivo.
 *  - PERIODOS (nueva): semestres u otros periodos (desde/hasta, fecha de término, cuál está vigente).
 *
 * Las pestañas nuevas se crean solas: menú "Cuadernos duales" > "Preparar hojas CALENDARIO y PERIODOS".
 */

const CONFIG = {
  hojaRegistro: 'REGISTRO',
  hojaIds: 'ID',
  hojaCalendario: 'CALENDARIO',
  hojaPeriodos: 'PERIODOS',
  filaMeses: 1,
  filaEncabezados: 2,
  primeraFilaAlumnos: 3,
  colCurso: 1,          // A
  colNombre: 2,         // B
  primeraColFecha: 3,   // C
  ultimaColFecha: 24,   // X (solo se usa si no se encuentra la columna FALTANTES)
  semanasAviso: 3,      // el aviso rojo a los alumnos aparece cuando faltan estas semanas (o menos) para el término
  rolSuper: 'SUPERUSER'
};

const CAL_PRIMERA_COL = 3; // en CALENDARIO: A = curso, B = tipo de fila, semanas desde C

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Cuadernos duales')
    .addItem('Preparar hojas CALENDARIO y PERIODOS', 'configurarHojas')
    .addItem('Autorizar y crear carpeta de Drive (app de cuadernos)', 'autorizar')
    .addItem('Avisos: enviar prueba al profesor', 'probarAviso')
    .addToUi();
}

function doGet(e) {
  // Comprobación de conexión para la app (PWA)
  if (e && e.parameter && e.parameter.ping) {
    return ContentService.createTextOutput(JSON.stringify({ ok: true })).setMimeType(ContentService.MimeType.JSON);
  }
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('Cuadernos duales')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/* ---------- utilidades ---------- */

// Quita puntos, guion y espacios, y pasa a minúsculas: "23.313.838-K" -> "23313838k"
function limpiarId(s) { return String(s || '').replace(/[.\-\s]/g, '').toLowerCase(); }
// Sin tildes, sin espacios repetidos y en minúsculas
function normNombre(s) {
  return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '')
    .trim().replace(/\s+/g, ' ').toLowerCase();
}
// Clave de comparación: solo letras y números ("Julio · Semana 1" -> "juliosemana1")
function k(s) { return normNombre(s).replace(/[^a-z0-9]/g, ''); }
function cap(s) { s = String(s || '').trim(); return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase(); }

// Cursos: "3ro", "3° E", "3E" y "Tercero E" se reconocen como el mismo curso si coincide el número
// (y la letra, cuando ambos la traen). Así "3ro" = "3E" y "4to" = "4D", pero "3E" ≠ "3F".
function partesCurso(s) {
  const t = k(s);
  const m = /^(\d+)(.*)$/.exec(t);
  if (!m) return { n: '', l: t };
  return { n: m[1], l: m[2].replace(/^(ero|era|er|ra|ro|do|to|mo|vo|no)(?=[a-z]|$)/, '') };
}
function mismoCurso(a, b) {
  const x = partesCurso(a), y = partesCurso(b);
  if (!x.n || !y.n) return k(a) === k(b);
  return x.n === y.n && (x.l === y.l || !x.l || !y.l);
}
// Clave estable de un curso para identificar cuadernos: "3ro" -> "3", "3E" -> "3e"
function claveCurso(s) { const p = partesCurso(s); return p.n ? p.n + p.l : k(s); }
// Valor de un diccionario guardado por curso (CALENDARIO), aunque el curso se escriba distinto
function delCurso(obj, curso) {
  if (obj[k(curso)]) return obj[k(curso)];
  const clave = Object.keys(obj).filter(x => mismoCurso(x, curso))[0];
  return clave ? obj[clave] : {};
}

function aFecha(v) {
  if (Object.prototype.toString.call(v) === '[object Date]' && !isNaN(v)) return v;
  if (typeof v === 'string') {
    const m = v.trim().match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/);
    if (m) return new Date(+m[3], +m[2] - 1, +m[1]);
  }
  return null;
}
function soloFecha(d, tz) {
  const p = Utilities.formatDate(d, tz, 'yyyy-MM-dd').split('-');
  return Date.UTC(+p[0], +p[1] - 1, +p[2]);
}

/* ---------- lectura de columnas (semanas) ---------- */

// Devuelve una entrada por semana: { col, mes, sem, etiqueta, key }.
// Los meses pueden estar en celdas combinadas: se arrastra el último mes visto hacia la derecha.
function leerColumnas(sh, primeraCol, ultimaCol) {
  const n = ultimaCol - primeraCol + 1;
  if (n < 1) return [];
  const meses = sh.getRange(CONFIG.filaMeses, primeraCol, 1, n).getDisplayValues()[0];
  const sems = sh.getRange(CONFIG.filaEncabezados, primeraCol, 1, n).getDisplayValues()[0];
  let mes = '';
  return sems.map((s, i) => {
    if (String(meses[i]).trim()) mes = String(meses[i]).trim();
    return { col: primeraCol + i, mes: cap(mes), sem: cap(s), etiqueta: cap(mes) + ' · ' + cap(s), key: k(mes) + '|' + k(s) };
  });
}

// Semanas de la hoja de un curso: terminan justo antes de la primera columna que empieza con "FALTANTES"
// (las columnas de estadísticas por semestre, como FALTANTES 1S / % ENTREGA 1S / NOTA 1S, quedan fuera).
function columnasRegistro(sh) {
  const encab = sh.getRange(CONFIG.filaEncabezados, 1, 1, sh.getLastColumn()).getDisplayValues()[0];
  const idx = encab.findIndex(h => k(h).indexOf('faltantes') === 0); // acepta FALTANTES, FALTANTES 1S, etc.
  const ultima = idx > CONFIG.primeraColFecha ? idx : CONFIG.ultimaColFecha;
  return leerColumnas(sh, CONFIG.primeraColFecha, ultima).filter(c => c.sem); // sin encabezado de semana = no es semana
}

/* ---------- una hoja por curso ---------- */

// Cursos que existen en la pestaña ID (alumnos), sin repetir
function cursosDeId(ss) {
  const filas = ss.getSheetByName(CONFIG.hojaIds).getDataRange().getValues().slice(1);
  const cursos = [];
  filas.forEach(f => {
    const rolF = String(f[3]).trim().toUpperCase();
    if (!String(f[2]).trim() || rolF === CONFIG.rolSuper || rolF === 'ENCARGADO') return;
    const c = String(f[0]).trim();
    if (c && !cursos.some(x => mismoCurso(x, c))) cursos.push(c);
  });
  return cursos.sort();
}

// Pestaña de un curso: la que se llama igual (sin importar mayúsculas). Si no existe, REGISTRO filtrando por la columna A.
function hojaDeCurso(ss, curso) {
  const nombre = String(curso).trim();
  let sh = ss.getSheetByName(nombre);
  if (!sh) {
    const todas = ss.getSheets();
    if (Array.isArray(todas)) {
      sh = todas.filter(x => k(x.getName()) === k(nombre))[0]
        || todas.filter(x => mismoCurso(x.getName(), nombre))[0] || null; // "3RO" = "3E"
    }
  }
  if (sh) return { curso: nombre, sh: sh, filtrar: false };
  const reg = ss.getSheetByName(CONFIG.hojaRegistro);
  return reg ? { curso: nombre, sh: reg, filtrar: true } : null;
}

// Un elemento por curso: { curso, sh, filtrar, columnas }
function datosCursos(ss) {
  return cursosDeId(ss).map(c => hojaDeCurso(ss, c)).filter(Boolean).map(h => {
    h.columnas = columnasRegistro(h.sh);
    return h;
  });
}

// Semanas de todos los cursos en un solo orden (para elegir periodos). Cada curso conserva su propio orden.
function unirColumnas(cursos) {
  const union = [];
  cursos.forEach(c => {
    let pos = 0;
    c.columnas.forEach(col => {
      const i = union.findIndex(u => u.key === col.key);
      if (i >= 0) pos = i + 1;
      else { union.splice(pos, 0, { mes: col.mes, sem: col.sem, etiqueta: col.etiqueta, key: col.key }); pos++; }
    });
  });
  return union;
}

function clavesPeriodo(union, periodo) {
  const claves = {};
  union.slice(periodo.desde, periodo.hasta + 1).forEach(c => { claves[c.key] = true; });
  return claves;
}

/* ---------- CALENDARIO: días y semanas sin dual ---------- */

function leerCalendario(ss) {
  const res = { dias: {}, sinDual: {} };
  const sh = ss.getSheetByName(CONFIG.hojaCalendario);
  if (!sh || sh.getLastColumn() < CAL_PRIMERA_COL || sh.getLastRow() < 3) return res;
  const cols = leerColumnas(sh, CAL_PRIMERA_COL, sh.getLastColumn());
  const datos = sh.getRange(3, 1, sh.getLastRow() - 2, sh.getLastColumn()).getDisplayValues();
  datos.forEach(row => {
    const curso = k(row[0]);
    if (!curso) return;
    const destino = k(row[1]).indexOf('sin') === 0 ? res.sinDual : res.dias;
    destino[curso] = destino[curso] || {};
    cols.forEach(c => {
      const v = String(row[c.col - 1]).trim();
      if (v) destino[curso][c.key] = v;
    });
  });
  return res;
}

/* ---------- PERIODOS ---------- */

// DESDE / HASTA aceptan "Julio · Semana 2" o solo "Julio" (desde = 1ª semana del mes, hasta = última).
function resolver(texto, esFin, columnas) {
  const t = k(texto);
  if (!t) return -1;
  const exacto = columnas.findIndex(c => k(c.mes) + k(c.sem) === t);
  if (exacto >= 0) return exacto;
  const delMes = [];
  columnas.forEach((c, i) => { if (k(c.mes) === t) delMes.push(i); });
  if (delMes.length) return esFin ? delMes[delMes.length - 1] : delMes[0];
  return -1;
}

function leerPeriodos(ss, columnas) {
  const sh = ss.getSheetByName(CONFIG.hojaPeriodos);
  const lista = [];
  if (sh && sh.getLastRow() >= 2) {
    sh.getRange(2, 1, sh.getLastRow() - 1, 5).getValues().forEach(r => {
      const nombre = String(r[0]).trim();
      const desde = resolver(r[1], false, columnas);
      const hasta = resolver(r[2], true, columnas);
      if (!nombre || desde < 0 || hasta < 0 || desde > hasta) return; // fila incompleta o inválida: se ignora
      lista.push({ nombre: nombre, desde: desde, hasta: hasta, fin: aFecha(r[3]), vigente: r[4] === true });
    });
  }
  // Sin periodos válidos: se usa todo el registro.
  if (!lista.length) lista.push({ nombre: 'Todo el registro', desde: 0, hasta: columnas.length - 1, fin: null, vigente: true });
  return lista;
}

// Aviso rojo para alumnos: solo si falta la cantidad configurada de semanas (o menos) para la fecha de término.
function calcularAviso(periodo, ss) {
  if (!periodo.fin) return null;
  const tz = ss.getSpreadsheetTimeZone();
  const dias = Math.round((soloFecha(periodo.fin, tz) - soloFecha(new Date(), tz)) / 86400000);
  if (dias < 0 || dias > CONFIG.semanasAviso * 7) return null;
  return { dias: dias, fecha: Utilities.formatDate(periodo.fin, tz, 'dd/MM/yyyy') };
}

/* ---------- consulta ---------- */

function consultar(idIngresado, periodoNombre) {
  const id = limpiarId(idIngresado);
  if (id.length < 4) return { ok: false, error: 'Ingresa un RUT válido.' };

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const filas = ss.getSheetByName(CONFIG.hojaIds).getDataRange().getValues().slice(1);
  const fila = filas.find(f => limpiarId(f[2]) === id);
  if (!fila) return { ok: false, error: 'RUT no encontrado.' };

  const hojas = datosCursos(ss);
  if (!hojas.length) return { ok: false, error: 'No se encontraron hojas de cursos. Revisa que cada pestaña se llame igual que el curso en la pestaña ID.' };
  const columnas = unirColumnas(hojas);
  const periodos = leerPeriodos(ss, columnas);
  const periodo = periodos.find(p => p.nombre === periodoNombre) || periodos.find(p => p.vigente) || periodos[0];
  const cols = columnas.slice(periodo.desde, periodo.hasta + 1);
  const claves = clavesPeriodo(columnas, periodo);
  const cal = leerCalendario(ss);
  const cursos = hojas.map(h => leerRegistroCurso(h, claves, cal)).filter(c => c.alumnos.length);

  const base = {
    ok: true,
    periodos: periodos.map(p => p.nombre),
    periodo: periodo.nombre,
    rango: cols.length ? cols[0].etiqueta + ' → ' + cols[cols.length - 1].etiqueta : '',
    cierre: periodo.fin ? Utilities.formatDate(periodo.fin, ss.getSpreadsheetTimeZone(), 'dd/MM/yyyy') : '',
    aviso: calcularAviso(periodo, ss)
  };

  const rol = String(fila[3]).trim().toUpperCase();
  if (rol === CONFIG.rolSuper) return Object.assign(base, { rol: 'SUPER', cursos: cursos });
  if (rol === 'ENCARGADO') { // ve solo los cursos cuyos alumnos son de su especialidad
    const esp = String(fila[6] || '').trim().toUpperCase();
    const suyos = leerIds(ss).filter(x => x.rol === 'ALUMNO' && String(x.especialidad).toUpperCase() === esp).map(x => x.curso);
    return Object.assign(base, { rol: 'SUPER', cursos: cursos.filter(c => suyos.some(s => mismoCurso(s, c.curso))) });
  }

  const nombre = normNombre(fila[1]);
  const c = cursos.find(x => mismoCurso(x.curso, fila[0]));
  const alumno = c && c.alumnos.find(a => normNombre(a.nombre) === nombre);
  if (!alumno) return { ok: false, error: 'No se encontró tu registro en la hoja de entregas.' };
  return Object.assign(base, { rol: 'ALUMNO', curso: c.curso, alumno: alumno, sinDual: c.sinDual });
}

function leerRegistroCurso(h, claves, cal) {
  const sh = h.sh;
  const cols = h.columnas.filter(c => claves[c.key]);
  const sin = delCurso(cal.sinDual, h.curso);
  const dias = delCurso(cal.dias, h.curso);
  const res = {
    curso: h.curso,
    sinDual: cols.filter(c => sin[c.key]).map(c => ({ etiqueta: c.etiqueta, dias: dias[c.key] || '', motivo: sin[c.key] })),
    alumnos: []
  };
  const ultFila = sh.getLastRow();
  if (ultFila < CONFIG.primeraFilaAlumnos) return res;
  const ancho = Math.max.apply(null, [CONFIG.colNombre].concat(cols.map(c => c.col)));
  const datos = sh.getRange(CONFIG.primeraFilaAlumnos, 1, ultFila - CONFIG.primeraFilaAlumnos + 1, ancho).getValues();

  datos.forEach(row => {
    const nombre = String(row[CONFIG.colNombre - 1]).trim();
    if (!nombre) return; // salta filas vacías/separadoras
    if (h.filtrar && !mismoCurso(row[CONFIG.colCurso - 1], h.curso)) return; // hoja REGISTRO con varios cursos

    // Cuentan solo las semanas con VERDADERO o FALSO. Se ignoran las celdas vacías
    // y las semanas marcadas "sin dual" para ese curso.
    const faltan = [];
    let entregados = 0, aplicables = 0;
    cols.forEach(c => {
      if (sin[c.key]) return;
      const v = row[c.col - 1];
      if (v === true) { entregados++; aplicables++; }
      else if (v === false) { aplicables++; faltan.push({ etiqueta: c.etiqueta, dias: dias[c.key] || '' }); }
    });
    const ratio = aplicables ? entregados / aplicables : 0;

    res.alumnos.push({
      nombre: nombre,
      entregados: entregados,
      total: aplicables,
      porcentaje: Math.round(ratio * 100),
      faltan: faltan,
      nota: aplicables ? (1 + ratio * 6).toFixed(1) : ''
    });
  });
  res.alumnos.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  return res;
}

/* ---------- preparar / actualizar hojas de configuración ---------- */

// Crea CALENDARIO y PERIODOS si no existen. Si ya existen, solo agrega semanas o cursos nuevos
// y refresca las listas desplegables; nunca borra lo que ya escribiste.
function configurarHojas() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const hojas = datosCursos(ss);
  if (!hojas.length) {
    ss.toast('No encontré hojas de cursos. Cada pestaña debe llamarse igual que el curso en la pestaña ID (ej: 3E).', 'Cuadernos duales', 10);
    return;
  }
  const cols = unirColumnas(hojas);
  const cursos = hojas.map(h => h.curso);

  prepararCalendario(ss, cols, cursos);
  prepararPeriodos(ss, cols);

  // Pestaña ID: columnas E y F con la empresa y el maestro guía de cada alumno (las completas tú)
  const idSh = ss.getSheetByName(CONFIG.hojaIds);
  if (idSh.getMaxColumns() < 7) idSh.insertColumnsAfter(idSh.getMaxColumns(), 7 - idSh.getMaxColumns());
  if (!String(idSh.getRange(1, 7).getValue()).trim()) idSh.getRange(1, 7).setValue('ESPECIALIDAD').setFontWeight('bold').setNote('Opcional. Vacío = ELECTRICIDAD. Escribe el nombre de la especialidad en MAYÚSCULAS, igual que en Cuadernos.gs (DUAL.formatoPorEspecialidad).');
  if (!String(idSh.getRange(1, 5).getValue()).trim()) {
    idSh.getRange(1, 5, 1, 2).setValues([['EMPRESA', 'MAESTRO GUÍA']]).setFontWeight('bold');
  }
  ss.toast('Hojas CALENDARIO y PERIODOS listas.', 'Cuadernos duales', 5);
}

function prepararCalendario(ss, cols, cursos) {
  let sh = ss.getSheetByName(CONFIG.hojaCalendario);
  const nuevo = !sh;
  if (nuevo) {
    sh = ss.insertSheet(CONFIG.hojaCalendario);
    sh.getRange(1, 1, 2, 2).setValues([['MES', ''], ['CURSO', 'TIPO']]);
  }

  // Semanas que faltan (comparadas por mes + semana, no por posición)
  const existentes = sh.getLastColumn() >= CAL_PRIMERA_COL ? leerColumnas(sh, CAL_PRIMERA_COL, sh.getLastColumn()) : [];
  const claves = {};
  existentes.forEach(c => { claves[c.key] = true; });
  let sig = Math.max(sh.getLastColumn(), CAL_PRIMERA_COL - 1) + 1;
  cols.forEach(c => {
    if (claves[c.key]) return;
    sh.getRange(1, sig, 2, 1).setValues([[c.mes], [c.sem]]);
    sig++;
  });

  // Cursos que faltan: dos filas por curso (días y sin dual)
  const ult = Math.max(sh.getLastRow(), 2);
  const presentes = [];
  if (ult > 2) sh.getRange(3, 1, ult - 2, 1).getDisplayValues().forEach(r => { if (k(r[0])) presentes.push(r[0]); });
  let fila = ult + 1;
  cursos.forEach(cu => {
    if (presentes.some(p => mismoCurso(p, cu))) return;
    sh.getRange(fila, 1, 2, 2).setValues([[cu, 'DÍAS'], [cu, 'SIN DUAL (motivo)']]);
    sh.getRange(fila + 1, 1, 1, Math.max(sh.getLastColumn(), 3)).setBackground('#fdecea');
    fila += 2;
  });

  // Formato de texto en la zona de datos, para que "9-10" no se convierta en fecha
  const filasFmt = Math.max(1, Math.min(60, sh.getMaxRows() - 2));
  sh.getRange(3, CAL_PRIMERA_COL, filasFmt, Math.max(1, sh.getLastColumn() - CAL_PRIMERA_COL + 1)).setNumberFormat('@');
  sh.getRange(1, 1, 2, sh.getLastColumn()).setFontWeight('bold');
  sh.setFrozenRows(2);
  sh.setFrozenColumns(2);
  sh.getRange('A1').setNote(
    'Fila DÍAS: escribe los días de cada semana para ese curso (ej: 11 y 12).\n' +
    'Fila SIN DUAL: escribe el motivo (ej: Feriado) para marcar esa semana como sin dual. ' +
    'Una semana con motivo no cuenta en el porcentaje ni en los pendientes. Déjala vacía si hubo dual.'
  );

  // Ejemplo inicial que indicaste: noviembre, semana 2
  if (nuevo) {
    const ej = { '3': '11 y 12', '4': '9 y 10' }; // por número de curso (3ro, 4to)
    const col = leerColumnas(sh, CAL_PRIMERA_COL, sh.getLastColumn()).filter(c => c.key === 'noviembre|semana2')[0];
    if (col) cursos.forEach((cu, i) => { if (ej[partesCurso(cu).n]) sh.getRange(3 + i * 2, col.col).setValue(ej[partesCurso(cu).n]); });
  }
}

function prepararPeriodos(ss, cols) {
  let sh = ss.getSheetByName(CONFIG.hojaPeriodos);
  if (!sh) {
    sh = ss.insertSheet(CONFIG.hojaPeriodos);
    sh.getRange(1, 1, 1, 5).setValues([['PERIODO', 'DESDE', 'HASTA', 'FECHA TÉRMINO', 'VIGENTE']]).setFontWeight('bold');
    sh.getRange(2, 5, 8, 1).insertCheckboxes();
    sh.getRange(2, 1, 2, 5).setValues([
      ['1er semestre', '', '', '', false],
      ['2do semestre', cols.length ? cols[0].etiqueta : '', cols.length ? cols[cols.length - 1].etiqueta : '', '', true]
    ]);
    sh.setFrozenRows(1);
    sh.getRange('A1').setNote(
      'Un periodo por fila. DESDE y HASTA se eligen de la lista (una semana, o solo el mes).\n' +
      'FECHA TÉRMINO (dd/mm/aaaa): desde 3 semanas antes, los alumnos con pendientes ven un aviso en rojo.\n' +
      'VIGENTE: marca solo uno; es el que se muestra al abrir la página.\n' +
      'Las filas con DESDE o HASTA vacíos se ignoran. Sin ningún periodo válido se usa todo el registro.'
    );
  }
  sh.getRange(2, 4, 8, 1).setNumberFormat('dd/mm/yyyy');

  // Lista desplegable (se refresca cada vez que se ejecuta): meses y semanas
  const lista = [];
  cols.forEach(c => { if (lista.indexOf(c.mes) < 0) lista.push(c.mes); });
  cols.forEach(c => lista.push(c.etiqueta));
  if (lista.length) {
    const regla = SpreadsheetApp.newDataValidation().requireValueInList(lista, true).setAllowInvalid(true).build();
    sh.getRange(2, 2, 8, 2).setDataValidation(regla);
  }
}
