// Modos de juego (RF-061): se eligen en `SELECCION`, antes del coche, y los dos usan los mismos estados del juego
// (`gameState.js`). Lógica pura (RNF-05).

/** Modo de juego de una partida. */
export const GameMode = Object.freeze({
  CIRCUITO: 'CIRCUITO', // carrera por vueltas contra nueve rivales (E1…E8)
  CONTRARRELOJ: 'CONTRARRELOJ', // ruta abierta contra el reloj, sin rivales (E9)
});

/** Modos en el orden en que se muestran. El primero es el preseleccionado (RF-061: «Circuito»). */
export const GAME_MODES = Object.freeze([GameMode.CIRCUITO, GameMode.CONTRARRELOJ]);

/** Modo preseleccionado al abrir la selección (RF-061). */
export const DEFAULT_GAME_MODE = GameMode.CIRCUITO;

/** Devuelve el modo si es uno de `GameMode`; si no, lanza un error. */
export function requireGameMode(mode) {
  if (!GAME_MODES.includes(mode)) throw new Error(`Modo de juego desconocido: ${mode}`);
  return mode;
}
