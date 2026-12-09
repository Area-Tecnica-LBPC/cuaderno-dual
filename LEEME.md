# Cuadernos Duales — guía de instalación

Tiene dos partes: **A)** el servidor (tu proyecto de Apps Script + hoja + Drive) y **B)** la app que usan los alumnos (carpeta `pwa`, alojada gratis en GitHub Pages).

## Estructura de la hoja de cálculo (una pestaña por curso)

- Una pestaña **por curso**, con el **mismo nombre que el curso en la pestaña ID** (por ejemplo `3E` y `4D`). No importan las mayúsculas.
- Cada pestaña de curso tiene el formato de siempre: fila 1 = meses, fila 2 = semanas, **A = CURSO, B = NOMBRE**, casillas desde la columna C y, al final, la columna **FALTANTES**. Cada curso puede tener sus propias semanas (por ejemplo, 4D sin noviembre).
- Para crear la pestaña de un curso nuevo: duplica una pestaña existente, cámbiale el nombre y deja solo los alumnos de ese curso.
- Las pestañas **ID**, **CALENDARIO** y **PERIODOS** siguen siendo una sola para todos los cursos. En PERIODOS, DESDE y HASTA se eligen entre las semanas de todos los cursos, y a cada curso se le aplican las semanas que tiene.
- Si un curso no tiene su pestaña, se usa la antigua pestaña `REGISTRO` (con todos los cursos juntos) para ese curso.

## A) Apps Script (≈ 10 min)

0. Abre el script **desde la hoja** (Extensiones → Apps Script); si lo creas suelto en script.google.com no encontrará la hoja.
1. En Apps Script, **reemplaza** el contenido de `Code.gs` por el nuevo.
2. Crea un archivo nuevo (**+ → Script**) llamado `Cuadernos` y pega ahí `Cuadernos.gs`. `Index.html` (la consulta web) **no cambia**.
3. Recarga la hoja de cálculo. Aparece el menú **Cuadernos duales**. Ejecuta **"Preparar hojas CALENDARIO y PERIODOS"** (agrega las columnas EMPRESA y MAESTRO GUÍA en la pestaña ID).
4. En la pestaña **ID**, completa para cada alumno las columnas **E (EMPRESA)** y **F (MAESTRO GUÍA)**.
5. Ejecuta **"Autorizar y crear carpeta de Drive"** y acepta los permisos (si dice "Google no ha verificado esta aplicación": *Configuración avanzada → Ir a…*). Se crea en tu Drive la carpeta **Cuadernos Duales 2026** con una subcarpeta `_plantilla`.
6. Sube a `_plantilla` los dos logos de la carpeta `logos` (`logo_liceo.png` y `logo_bicentenario.png`). Si tienes los originales en mejor calidad, súbelos con **esos mismos nombres**.
7. **Implementar → Administrar implementaciones → lápiz → Versión: Nueva versión → Implementar**. Debe decir *Ejecutar como: Yo* y *Quién tiene acceso: Cualquier persona*. Copia la URL que termina en `/exec`.

## B) Alojar la app en GitHub Pages (≈ 10 min)

1. Crea una cuenta en github.com y un repositorio **público** (por ejemplo `cuaderno-dual`). En el repositorio no hay datos de alumnos: solo la app.
2. Descomprime `pwa.zip`. En el repositorio: **Add file → Upload files** y arrastra **todo** el contenido (incluida la carpeta `icons`). *Commit changes*.
3. **Settings → Pages → Branch: main, carpeta / (root) → Save**. En un par de minutos queda en `https://TU-USUARIO.github.io/cuaderno-dual/`.
4. En el repositorio abre `config.js` (lápiz), pega la URL `/exec` en `API_URL` y guarda. Opcional: en `CONSULTA_URL` pon el enlace de la página web de consulta, para que el profesor lo vea en la app.
5. Abre la dirección en tu celular y prueba con un RUT de alumno y con la clave del profesor.

## Varias especialidades y encargados

- En la pestaña **ID**, la columna **G (ESPECIALIDAD)** indica la especialidad de cada alumno. Vacía = ELECTRICIDAD. Escríbela en MAYÚSCULAS o minúsculas, da igual, pero igual en todas las filas.
- En `Cuadernos.gs`, arriba, `DUAL.formatoPorEspecialidad` dice qué formato usa cada especialidad: `'modulo'` (Electricidad: módulo, sección y autoevaluación) o `'concepto'` (Concepto, ¿Qué es?, ¿Para qué sirve? y Conclusión). Ya viene configurado así: `'ELECTRICIDAD': 'modulo'` y `'ADMINISTRACION': 'concepto'`.
- Cada curso nuevo tiene su pestaña, igual que los demás, y sus alumnos van en ID con su empresa (E), maestro guía (F) y especialidad (G).
- **Encargado:** agrega en ID una fila con su nombre, su clave en la columna C, **ENCARGADO** en la columna D y la especialidad en la G. Deja el curso (A) vacío. Entra a la app con su clave y ve, aprueba y devuelve solo los cuadernos de los alumnos de su especialidad. Los avisos de cuadernos enviados de esa especialidad le llegan a él (y también al profesor principal si `DUAL.avisarASuper` es `true`; ponlo en `false` para que solo lleguen al encargado).
- El profesor principal (SUPERUSER) sigue viendo todo. La página de consulta por RUT también filtra los cursos del encargado.
- Después de pegar los archivos nuevos, ejecuta **Preparar hojas CALENDARIO y PERIODOS** una vez (crea la columna G) y publica una **nueva versión**.

## Avisos (notificaciones) y cámara

**Cámara:** en cada día del cuaderno hay dos botones: **Tomar foto** (abre la cámara del teléfono) y **Elegir de la galería** (varias fotos a la vez). No requiere configurar nada.

**Avisos:** el profesor recibe un aviso cuando llega un cuaderno para revisar, y el alumno cuando se le aprueba o devuelve uno. Usan Firebase (gratis). Si no haces esta parte, todo lo demás funciona igual y la tarjeta "Activar avisos" no aparece.

1. Entra a **console.firebase.google.com** → **Agregar proyecto** (nombre libre, ej. `cuaderno-dual`; puedes desactivar Google Analytics).
2. En el proyecto: engranaje ⚙ → **Configuración del proyecto** → pestaña **General** → "Tus apps" → ícono **</>** (web) → ponle un nombre → **Registrar app**. Copia los valores de `firebaseConfig` (apiKey, projectId, messagingSenderId, appId) en el bloque `FIREBASE` de `config.js` (en GitHub).
3. Pestaña **Cloud Messaging** → sección **Certificados push web** → **Generar par de claves**. Copia la **clave pública** en `VAPID_KEY` de `config.js`.
4. Pestaña **Cuentas de servicio** → **Generar nueva clave privada** → se descarga un archivo `.json`. (Si Cloud Messaging API (V1) aparece deshabilitada, actívala en la misma pestaña "Cloud Messaging".)
5. En Apps Script: ⚙ **Configuración del proyecto** → **Propiedades de la secuencia de comandos** → **Agregar propiedad**: nombre `FCM_SERVICIO`, valor = **todo el contenido** del archivo `.json`. Guarda. *Ese archivo es una llave privada: no lo subas a GitHub ni lo compartas.*
6. Pega los archivos nuevos en Apps Script: `Code.gs`, `Cuadernos.gs` y el archivo nuevo **`Avisos.gs`** (+ → Script, nombre `Avisos`). Ejecuta cualquier función del menú para **volver a autorizar** (ahora pide permiso para conectarse a servicios externos) y haz **Implementar → Administrar implementaciones → lápiz → Nueva versión**.
7. Sube a GitHub el contenido nuevo de `pwa.zip` (incluida la carpeta `vendor`) **sin pisar tu `config.js`**: edita el `config.js` de GitHub y agrega a mano los bloques `FIREBASE` y `VAPID_KEY`.
8. En el celular, entra a la app y pulsa **Activar avisos** (acepta el permiso). Cada persona debe hacerlo una vez en su teléfono. Prueba desde la hoja: menú **Cuadernos duales → Avisos: enviar prueba al profesor**.

Notas: en **iPhone** los avisos solo funcionan con la app instalada en la pantalla de inicio (iOS 16.4 o superior). Los teléfonos registrados quedan en la pestaña **DISPOSITIVOS** (se limpia sola). Cada persona puede tener hasta 5 teléfonos. Si cambias de usuario en un mismo teléfono, los avisos pasan al último que entró y activó.

## Instalar en el celular

- **Android (Chrome):** menú ⋮ → *Instalar aplicación*.
- **iPhone/iPad (Safari):** botón Compartir → *Añadir a pantalla de inicio*.
- **Archivo .apk (opcional, solo Android):** entra a pwabuilder.com, pega la dirección de la app y descarga el paquete Android.

## Cómo funciona

**Alumno:** entra con su RUT → ve sus semanas (con la empresa y el maestro guía ya cargados) → abre una semana → completa módulo, sección, actividades de cada día (puede hacerlo por separado, se guarda solo), fotos de evidencia y autoevaluación → **Enviar**. Si el profesor lo devuelve, ve su comentario y lo corrige.

**Profesor:** entra con su clave → bandeja **Por revisar** → abre el informe → **Aprobar** (marca VERDADERO en REGISTRO y guarda el PDF en Drive: `Cuadernos Duales 2026 / curso / alumno /`) o **Devolver** con un comentario.

**Maestro guía (visto bueno opcional):** al enviar, el alumno ve el botón **Enviar por WhatsApp** / **Compartir** / **Copiar enlace**. El maestro abre el enlace en su celular (sin cuenta ni clave), lee el informe, escribe un comentario si quiere y **firma con el dedo** o marca **"Doy mi visto bueno"**. Se registra una sola vez. Aparece en la lista del alumno, en la bandeja del profesor (✔ maestro), en el informe y en el PDF. No es obligatorio para aprobar. Si el profesor devuelve el cuaderno, el visto se reinicia al reenviarlo (el mismo enlace sirve). Si el maestro firma después de aprobado, el PDF se vuelve a crear con su firma. Si no hay visto digital, el PDF deja un espacio para firmar a mano. Las firmas se guardan en Drive, en `alumno/firmas`.

> Al actualizar: pega de nuevo `Cuadernos.gs` y haz **Nueva versión**. La hoja CUADERNOS agrega sola las columnas TOKEN y VISTO. Es un registro interno del liceo, no una firma electrónica avanzada.

## Detalles útiles

- La hoja **CUADERNOS** la usa la app: no edites a mano las columnas CLAVE, DATOS, PDF, TOKEN ni VISTO.
- Límites: 4 fotos por día, 12 por semana, hasta 5 días por semana (por defecto 2, el alumno puede agregar más). Las fotos se reducen automáticamente en el teléfono.
- "Semana N°" cuenta las semanas del curso sin contar las marcadas **sin dual**.
- El texto del encabezado del PDF y la especialidad se cambian en `Cuadernos.gs` (arriba, en `DUAL`).
- El PDF se guarda al aprobar. Si algo falla al crearlo, se reintenta cuando alguien lo descarga.
- Para actualizar la app más adelante, basta con subir los archivos nuevos al repositorio.
