// Conductor del jugador en las pruebas de carreras completas: el piloto automático del escenario de medición
// (`createAutopilot`), un piloto IA propio que sabe salir de un atasco. Hace falta porque los coches son sólidos
// y quien va doblado se encuentra en la calzada con los que ya han terminado. No es una prueba (no termina en
// `.test.js`).
import { CONFIG } from '../../src/config/config.js';
import { createAutopilot } from '../../src/dev/perfScenario.js';
import { createSeededRandom } from '../../src/logic/random.js';

/**
 * @param {object} race carrera en curso
 * @param {number} seed semilla de la trayectoria del piloto
 * @param {number} dt segundos de cada paso
 * @returns {() => object} las entradas del jugador para el paso siguiente
 */
export function playerPilot(race, seed, dt) {
  const drive = createAutopilot(race, CONFIG, createSeededRandom(seed));
  return () => drive(dt);
}
