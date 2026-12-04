// Ventanas en las que se comprueba la maquetación del HUD (#181, #182): las de referencia de la issue #182
// (1280×720, 1366×768, 1920×1080 y 2560×1080), otras de escritorio habituales (16:10, 4:3, 5:4 y 21:9), ventanas
// pequeñas o sin maximizar y la menor en la que el HUD aún encoge con la ventana (720×405; por debajo, la escala no
// baja de su mínimo legible). No es una prueba (no termina en `.test.js`).
export const HUD_REFERENCE_WINDOWS = Object.freeze([[1280, 720], [1366, 768], [1920, 1080], [2560, 1080]]);

export const HUD_WINDOWS = Object.freeze([
  ...HUD_REFERENCE_WINDOWS,
  [1440, 900], [1680, 1050], [1920, 1200], [2560, 1440], [3440, 1440], [3840, 2160],
  [1024, 768], [1280, 960], [1280, 1024], [1600, 1200],
  [1024, 600], [800, 600], [800, 450], [1200, 800], [1100, 700], [900, 700], [720, 405],
]);
