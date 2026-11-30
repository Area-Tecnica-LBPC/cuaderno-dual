// Configuración de la app. Edita solo este archivo.
window.APP_CONFIG = {
  // URL de tu implementación de Apps Script (la que termina en /exec)
  API_URL: 'https://script.google.com/macros/s/AKfycbxDb1DDZpqvDBijZpN2b2ulLtP0mwFY-x0wQa-AFsdqj_tBcN1HTpVT_eFKnGYiH-rP/exec',

  // Opcional: URL de la página web de consulta de porcentajes (se muestra un enlace al profesor)
  CONSULTA_URL: '',

  // Avisos (notificaciones). Déjalo como está si no vas a usarlos; ver LEEME.md, paso "Avisos".
  // En Firebase: Configuración del proyecto > General > Tus apps > app web > "Configuración del SDK".
  FIREBASE: {
    apiKey: 'AIzaSyBLJ_knr5JWKhN23p62DNS5McwuVLBikRU',
    authDomain: 'cuaderno-dual-7a2cf.firebaseapp.com',
    projectId: 'cuaderno-dual-7a2cf',
    messagingSenderId: '502088955212',
    appId: '1:502088955212:web:02c00c541ac3bd177b4be9'
  },
  // En Firebase: Configuración > Cloud Messaging > Certificados push web > "Par de claves" (clave pública)
  VAPID_KEY: 'BCOOjoEBxTBZE4dZafmQl0pupC4947eXABetQZ-UhtXc-qskHzpHI4OIJ5WDxy8i6NvyxEi0ZASgofBiunpqf4A',

  // Texto del encabezado del informe en pantalla (el PDF usa el que está en Cuadernos.gs)
  ENCABEZADO: [
    'I. MUNICIPALIDAD DE LOS ÁLAMOS',
    'LICEO BICENTENARIO POLITÉCNICO CAUPOLICÁN',
    'LOS ÁLAMOS',
    'FONO 41- 2533255',
    'lpcaupolican@gmail.com'
  ]
};
