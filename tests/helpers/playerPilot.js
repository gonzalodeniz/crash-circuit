// Conductor del jugador en las pruebas de partidas completas: el piloto automático del escenario de medición
// (`createAutopilot`). En Circuito, un piloto IA propio que sabe salir de un atasco: hace falta porque los coches
// son sólidos y quien va doblado se encuentra en la calzada con los que ya han terminado. En Contrarreloj, el
// piloto de ruta, que esquiva el tráfico (#164). No es una prueba (no termina en `.test.js`).
import { CONFIG } from '../../src/config/config.js';
import { createAutopilot } from '../../src/dev/perfScenario.js';
import { createSeededRandom } from '../../src/logic/random.js';

/**
 * @param {object} race carrera o contrarreloj en curso
 * @param {number} seed semilla de la trayectoria del piloto (solo en Circuito)
 * @param {number} dt segundos de cada paso
 * @returns {() => object} las entradas del jugador para el paso siguiente
 */
export function playerPilot(race, seed, dt) {
  const drive = createAutopilot(race, CONFIG, createSeededRandom(seed));
  return () => drive(dt);
}
