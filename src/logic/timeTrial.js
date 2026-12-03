// Partida del modo Contrarreloj (RF-061…RF-063, RN-11): el coche del jugador, solo, en una ruta abierta de la
// salida a la meta. Lógica pura (RNF-05).
//
// Tiene la misma forma que una carrera de `race.js` en lo que comparten los dos modos (`track`, `scenery`, `car`,
// `participants`, `player`, `clock`, `hits`), así que el dibujo, el sonido, la cámara y la sesión la tratan
// igual. No hay rivales ni clasificación. Comparte con el circuito la cuenta atrás «3, 2, 1» y la salida
// (`advanceClock`) y el paso de los coches (`stepParticipants`): conducción, salida de calzada, límites y
// obstáculos, golpes, destrucción y reaparición con las mismas reglas (RF-013, RF-015, RF-033…RF-042). El
// progreso es el de `progress.js` sobre la ruta: checkpoints en orden y la meta como última puerta.
// Todavía no hay reloj de tiempo restante: cruzar la meta no termina la partida (llega con RF-064…RF-067).
import { buildRoute } from './track.js';
import { requireRouteDefinition } from './routeCatalog.js';
import { requireCarModel } from './carModels.js';
import { buildScenery } from './scenery.js';
import { createRaceClock } from './raceClock.js';
import { createCarState } from './driving.js';
import { createProgress, stepProgress } from './progress.js';
import { createDamage } from './impact.js';
import { createScore } from './scoring.js';
import { GameMode } from './gameMode.js';
import { ParticipantStatus, advanceClock, stepParticipants } from './race.js';

/**
 * Crea la partida con el coche del jugador en la salida de la ruta, parado y mirando hacia la meta.
 * @param {object} config CONFIG (secciones `timeTrial`, `tracks.common`, `race` y `cars`)
 * @param {string} carModelId modelo de coche del jugador (solo cambia el aspecto, RF-003)
 * @param {string} routeId identificador de la ruta del catálogo (`timeTrial.routes`)
 */
export function createTimeTrial(config, carModelId, routeId) {
  const definition = requireRouteDefinition(config, routeId);
  const route = buildRoute(definition);
  const { start } = route;
  const pose = { x: start.x, z: start.z, heading: start.heading };
  const { player } = config.race;
  const participants = [{
    id: player.id,
    name: player.name,
    carModelId: requireCarModel(config, carModelId).id,
    isPlayer: true,
    gridIndex: 0,
    status: ParticipantStatus.PARRILLA, // pasa a EN_CARRERA con la señal de salida (RF-021)
    finished: false, // la ruta aún no termina la partida
    finishTime: null,
    offRoad: false, // va fuera de la calzada (RF-013); la salida está sobre el asfalto
    surfaceSample: null,
    damage: createDamage(),
    wreck: null,
    protection: null,
    // Solo cuenta las destrucciones (`penalizeAccident`); la puntuación de la contrarreloj (RN-10) llega después.
    score: createScore(),
    ...createCarState(pose),
    progress: createProgress(route, pose), // checkpoints cruzados en orden y distancia válida (RN-08)
  }];
  return {
    mode: GameMode.CONTRARRELOJ,
    track: route,
    scenery: buildScenery(route, definition),
    car: config.race.car,
    participants,
    drivers: {}, // sin rivales IA
    recoveries: {},
    hits: [], // golpes del último paso, para el sonido (RF-059)
    clock: createRaceClock(), // cuenta atrás «3, 2, 1» y tiempo desde la salida
    get player() {
      return participants[0];
    },
  };
}

// Progreso por la ruta tras moverse: nunca termina la partida todavía.
function updateRouteProgress(trial, participant, config) {
  if (participant.x === participant.progress.x && participant.z === participant.progress.z) return false;
  participant.progress = stepProgress(participant.progress, trial.track, participant, config.offRoad);
  return false;
}

/**
 * Avanza la partida `dt` segundos de simulación; modifica `trial` en el sitio. Antes de la salida el coche no se
 * mueve (RF-020); en la pausa no se llama, así que nada avanza.
 * @param {ReturnType<typeof createTimeTrial>} trial
 * @param {Record<string, {accelerate: boolean, brake: boolean, left: boolean, right: boolean}>} inputs entradas
 *   por id de participante (solo el jugador)
 * @param {number} dt segundos desde la actualización anterior (se limita a `carPerformance.maxStep`)
 * @param {object} config CONFIG
 * @returns {{started: boolean, finished: string[]}} `started` es verdadero solo en el paso de la señal de
 *   salida; `finished` siempre está vacío (la partida aún no termina sola)
 */
export function stepTimeTrial(trial, inputs, dt, config) {
  const step = Math.min(Math.max(dt, 0), config.carPerformance.maxStep);
  trial.hits = [];
  const { started, drivingTime } = advanceClock(trial, step, config);
  stepParticipants(trial, inputs, drivingTime, config, updateRouteProgress);
  return { started, finished: [] };
}
