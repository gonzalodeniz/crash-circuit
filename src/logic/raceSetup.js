// Configuración confirmada de una partida (RF-007, RF-061): el modo y, en modo Circuito, coche, circuito y
// vueltas; en modo Contrarreloj, coche y ruta (sin vueltas). Lógica pura (RNF-05).
// Es la única fuente de la que se crea la partida: no se lee ningún valor suelto de otra parte.
import { createRace } from './race.js';
import { requireCarModel } from './carModels.js';
import { requireTrackDefinition } from './trackCatalog.js';
import { requireRouteDefinition } from './routeCatalog.js';
import { requireLapOption } from './lapOptions.js';
import { createGridEntries } from './startingGrid.js';
import { createTimeTrial } from './timeTrial.js';
import { DEFAULT_GAME_MODE, GameMode, requireGameMode } from './gameMode.js';

// Lanza un error con los nombres de los valores que faltan.
function requirePresent(values) {
  const missing = Object.entries(values)
    .filter(([, value]) => value === undefined || value === null)
    .map(([name]) => name);
  if (missing.length > 0) throw new Error(`Configuración de carrera incompleta: falta ${missing.join(', ')}`);
}

/**
 * Valida y congela una configuración de partida. El modo es `mode` (por defecto Circuito, RF-061). En modo
 * Circuito hacen falta `carModelId`, `trackId` y `laps`; en Contrarreloj, `carModelId` y `routeId` (no hay
 * vueltas). Lanza un error si falta alguno o si alguno no está en el catálogo (modo, modelo, circuito, ruta o una
 * de las opciones de vueltas). Lo que no corresponde al modo no se guarda.
 * @param {object} config CONFIG
 * @param {{mode?: string, carModelId?: string, trackId?: string, laps?: number, routeId?: string}} choice
 * @returns {Readonly<{mode: string, carModelId: string, trackId: string, laps: number}
 *   | {mode: string, carModelId: string, routeId: string}>}
 */
export function createRaceSetup(config, choice) {
  const { mode = DEFAULT_GAME_MODE, carModelId, trackId, laps, routeId } = choice ?? {};
  if (requireGameMode(mode) === GameMode.CONTRARRELOJ) {
    requirePresent({ carModelId, routeId });
    return Object.freeze({
      mode,
      carModelId: requireCarModel(config, carModelId).id,
      routeId: requireRouteDefinition(config, routeId).id,
    });
  }
  requirePresent({ carModelId, trackId, laps });
  return Object.freeze({
    mode,
    carModelId: requireCarModel(config, carModelId).id,
    trackId: requireTrackDefinition(config, trackId).id,
    laps: requireLapOption(config, laps),
  });
}

/**
 * Configuración con las opciones preseleccionadas de CONFIG (la de partida de cada selección) en el modo
 * indicado (por defecto Circuito).
 */
export function defaultRaceSetup(config, mode = DEFAULT_GAME_MODE) {
  return createRaceSetup(config, {
    mode,
    carModelId: config.cars.defaultModelId,
    trackId: config.tracks.defaultId,
    laps: config.race.defaultLaps,
    routeId: config.timeTrial.defaultRouteId,
  });
}

/**
 * Crea la partida a partir de una configuración confirmada, y solo de ella. La configuración se vuelve a
 * validar, así que una incompleta o fuera del catálogo no llega a crear nada. En modo Circuito es una carrera con
 * diez participantes: el jugador y los nueve pilotos IA de la configuración (RF-016). En Contrarreloj, el coche
 * del jugador solo en la ruta (`timeTrial.js`).
 * @param {() => number} [random] fuente de aleatoriedad de los pilotos IA o del tráfico de la ruta (por defecto
 *   `Math.random`)
 */
export function createRaceFromSetup(config, setup, random = Math.random) {
  const confirmed = createRaceSetup(config, setup);
  if (confirmed.mode === GameMode.CONTRARRELOJ) return createTimeTrial(config, confirmed.carModelId, confirmed.routeId, random);
  const { carModelId, trackId, laps } = confirmed;
  return createRace(config, createGridEntries(config, carModelId), trackId, laps, random);
}

/**
 * Datos del resumen que se muestra antes de empezar (RF-007): modo, nombre del coche y nombre y dificultad del
 * circuito o de la ruta (el identificador de la etiqueta, que traduce la interfaz). En Circuito, también el
 * número de vueltas; en Contrarreloj, `routeName` en lugar de `trackName` y sin `laps`.
 */
export function raceSetupSummary(config, setup) {
  const confirmed = createRaceSetup(config, setup);
  const carName = requireCarModel(config, confirmed.carModelId).name;
  if (confirmed.mode === GameMode.CONTRARRELOJ) {
    const route = requireRouteDefinition(config, confirmed.routeId);
    return { mode: confirmed.mode, carName, routeName: route.name, difficulty: route.difficulty };
  }
  const track = requireTrackDefinition(config, confirmed.trackId);
  return { mode: confirmed.mode, carName, trackName: track.name, difficulty: track.difficulty, laps: confirmed.laps };
}
