// Huella de la geometría lógica y de los parámetros de dificultad de cada circuito (#160): su definición, el
// trazado construido (longitud, línea central resumida, meta, checkpoints y parrilla), el escenario sólido (límite y
// obstáculos con colisión) y el nivel de la IA de su dificultad. `tests/helpers/e8Circuits.js` guarda la de E8 y
// `tests/arcadeWorld.test.js` comprueba que el estilo arcade no la cambia. No es una prueba (no termina en `.test.js`).
//
// Solo usa funciones que ya existían en E8 (`trackDefinitions`, `buildTrack`, `buildScenery`, `gridSlot`,
// `aiLevel`), así que el mismo fichero sirve para sacar la huella de E8 y la actual.
import { aiLevel } from '../../src/logic/aiDriver.js';
import { buildScenery } from '../../src/logic/scenery.js';
import { buildTrack, gridSlot } from '../../src/logic/track.js';
import { trackDefinitions } from '../../src/logic/trackCatalog.js';

const DECIMALS = 1e6;
const round = (value) => Math.round(value * DECIMALS) / DECIMALS;
const gate = ({ x, z, heading }) => [round(x), round(z), round(heading)];

/**
 * @param {object} config la configuración (`CONFIG`)
 * @param {number} participants huecos de parrilla que se incluyen
 * @returns {object} huella por id de circuito, solo con números redondeados, textos y listas (comparable con `deepEqual`)
 */
export function circuitFingerprints(config, participants = 10) {
  const result = {};
  for (const definition of trackDefinitions(config)) {
    const track = buildTrack(definition);
    const scenery = buildScenery(track, definition);
    let sumX = 0;
    let sumZ = 0;
    let sumSquares = 0;
    for (const { x, z } of track.points) {
      sumX += x;
      sumZ += z;
      sumSquares += x * x + z * z;
    }
    result[definition.id] = {
      definition: JSON.parse(JSON.stringify(definition)),
      length: round(track.length),
      width: track.width,
      centerline: { points: track.points.length, sumX: round(sumX), sumZ: round(sumZ), sumSquares: round(sumSquares) },
      finish: gate(track.finish),
      checkpoints: track.checkpoints.map(gate),
      grid: Array.from({ length: participants }, (_, i) => gate(gridSlot(track, config.grid, i))),
      bounds: Object.fromEntries(Object.entries(scenery.bounds).map(([key, value]) => [key, round(value)])),
      obstacles: scenery.obstacles.map(({ type, x, z, radius }) => [type, round(x), round(z), round(radius)]),
      aiLevel: { ...aiLevel(config.ai, definition.difficulty) },
    };
  }
  return result;
}
