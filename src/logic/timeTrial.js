// Partida del modo Contrarreloj (RF-061…RF-063, RN-11): el coche del jugador, solo, en una ruta abierta de la
// salida a la meta. Lógica pura (RNF-05).
//
// Tiene la misma forma que una carrera de `race.js` en lo que comparten los dos modos (`track`, `scenery`, `car`,
// `participants`, `player`, `clock`, `hits`), así que el dibujo, el sonido, la cámara y la sesión la tratan
// igual. No hay rivales ni clasificación. Comparte con el circuito la cuenta atrás «3, 2, 1» y la salida
// (`advanceClock`) y el paso de los coches (`stepParticipants`): conducción, salida de calzada, límites y
// obstáculos, golpes, destrucción y reaparición con las mismas reglas (RF-013, RF-015, RF-033…RF-042). El
// progreso es el de `progress.js` sobre la ruta: checkpoints en orden y la meta como última puerta.
// El reloj de tiempo restante (`timeTrialClock.js`, RF-064…RF-067) baja con el tiempo activo y suma tiempo en
// cada checkpoint válido; la partida termina al cruzar la meta («Ruta completada») o al llegar a cero («Tiempo
// agotado»).
// Por la ruta circula tráfico neutral (`traffic.js`, RF-068, RN-12): no es participante, así que va en
// `trial.traffic` y no en `participants`, y avanza con el mismo tiempo activo que el coche del jugador. Es sólido
// (RF-069): sus movimientos entran en los mismos contactos que el coche del jugador, con las mismas reglas de golpes
// leves y fuertes, y la reaparición lo esquiva. Sus golpes quedan en `trial.trafficHits` (para el sonido) y no dan
// ni quitan puntos (RN-10); la destrucción del jugador sí cuenta como accidente grave.
// La puntuación (`timeTrialScoring.js`, RN-10) y la distancia válida recorrida (RF-072) se recalculan en cada paso
// mientras la partida sigue y quedan fijas al terminar, aunque el coche siga rodando por inercia.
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
import { createTimeTrialClock, routeTimes, stepTimeTrialClock } from './timeTrialClock.js';
import { createTraffic, moveTraffic, refreshTraffic, settleTraffic } from './traffic.js';
import { scoreTimeTrial, timeTrialScore } from './timeTrialScoring.js';

/**
 * Crea la partida con el coche del jugador en la salida de la ruta, parado y mirando hacia la meta.
 * @param {object} config CONFIG (secciones `timeTrial`, `tracks.common`, `race` y `cars`)
 * @param {string} carModelId modelo de coche del jugador (solo cambia el aspecto, RF-003)
 * @param {string} routeId identificador de la ruta del catálogo (`timeTrial.routes`)
 * @param {() => number} [random] fuente de azar del tráfico (por defecto `Math.random`); la misma semilla repite el
 *   mismo tráfico
 */
export function createTimeTrial(config, carModelId, routeId, random = Math.random) {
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
    finished: false, // la partida ha terminado (ruta completada o tiempo agotado): sus controles dejan de actuar
    finishTime: null, // tiempo total al terminar (`timer.elapsed`)
    offRoad: false, // va fuera de la calzada (RF-013); la salida está sobre el asfalto
    surfaceSample: null,
    damage: createDamage(),
    wreck: null,
    protection: null,
    // Solo se usa su contador de destrucciones (`penalizeAccident`); los puntos de la contrarreloj (RN-10) son
    // `trial.score`.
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
    trafficHits: [], // golpes que ha recibido el tráfico en el último paso, también para el sonido
    clock: createRaceClock(), // cuenta atrás «3, 2, 1» y tiempo desde la salida
    // Tiempo restante, tramos, tiempo total y cómo termina (RF-064…RF-067, RN-09, RN-11).
    timer: createTimeTrialClock(routeTimes(config.timeTrial, definition.id), config.timeTrial.maxRemainingTime),
    gates: { checkpoints: 0, finish: false }, // puertas cruzadas en orden en el último paso (RN-08)
    traffic: createTraffic(route, config, random), // coches de tráfico neutral (RF-068, RN-12)
    // Puntuación de la contrarreloj (RN-10): a cero hasta el primer tramo; fija al terminar.
    score: timeTrialScore({ sections: 0, accidents: 0, outcome: null, remaining: 0 }, config.timeTrial.scoring),
    distance: 0, // m de distancia válida recorrida desde la salida (RF-072); fija al terminar
    get player() {
      return participants[0];
    },
  };
}

// Progreso por la ruta tras moverse (RN-08): anota en `trial.gates` las puertas cruzadas en orden en este paso.
// No termina la partida: lo decide el reloj, que sabe si quedaba tiempo.
function updateRouteProgress(trial, participant, config) {
  if (participant.x === participant.progress.x && participant.z === participant.progress.z) return false;
  const before = participant.progress.checkpointIndex;
  participant.progress = stepProgress(participant.progress, trial.track, participant, config.offRoad);
  const count = trial.track.checkpoints.length;
  const after = participant.progress.checkpointIndex;
  // `checkpointIndex` cuenta las puertas cruzadas, la meta la última (`count + 1`), y nunca baja.
  trial.gates.checkpoints += Math.min(after, count) - Math.min(before, count);
  if (after > count && before <= count) trial.gates.finish = true;
  return false;
}

// Termina la partida del jugador: congela su tiempo total; sus controles dejan de actuar y el coche rueda por
// inercia, como al llegar en un circuito (RF-025).
function finishTrial(trial) {
  const { player } = trial;
  player.finished = true;
  player.finishTime = trial.timer.elapsed;
}

/**
 * Distancia válida recorrida por la ruta desde la salida, en metros (RF-072): la del progreso (RN-08), que nunca
 * baja al retroceder ni crece con un atajo, entre cero y la longitud de la salida a la meta.
 * @param {{start: {distance: number}, finish: {distance: number}}} route ruta de `buildRoute`
 * @param {{progress: number}} progress progreso del jugador (`progress.js`)
 */
export function routeDistance(route, progress) {
  const travelled = progress.progress - route.start.distance;
  return Math.min(Math.max(travelled, 0), route.finish.distance - route.start.distance);
}

/**
 * Avanza la partida `dt` segundos de simulación; modifica `trial` en el sitio. Antes de la salida el coche no se
 * mueve (RF-020); en la pausa no se llama, así que nada avanza. El tráfico se mueve antes que el coche del
 * jugador y los dos chocan en los mismos contactos (RF-069); después se retira y se repone el tráfico con el jugador
 * ya en su sitio. El reloj de tiempo restante baja con el tiempo activo del paso, también con el jugador destruido
 * (RN-09), y suma la bonificación de cada checkpoint válido. Con el reloj ya al día se anotan la puntuación y la
 * distancia; tras terminar no cambian.
 * @param {ReturnType<typeof createTimeTrial>} trial
 * @param {Record<string, {accelerate: boolean, brake: boolean, left: boolean, right: boolean}>} inputs entradas
 *   por id de participante (solo el jugador)
 * @param {number} dt segundos desde la actualización anterior (se limita a `carPerformance.maxStep`)
 * @param {object} config CONFIG
 * @returns {{started: boolean, finished: string[]}} `started` es verdadero solo en el paso de la señal de
 *   salida; `finished` tiene el id del jugador solo en el paso en que termina la partida (ruta completada o
 *   tiempo agotado: `trial.timer.outcome`)
 */
export function stepTimeTrial(trial, inputs, dt, config) {
  const step = Math.min(Math.max(dt, 0), config.carPerformance.maxStep);
  trial.hits = [];
  trial.gates = { checkpoints: 0, finish: false };
  trial.trafficHits = [];
  const { started, drivingTime } = advanceClock(trial, step, config);
  const { traffic, track } = trial;
  const moves = moveTraffic(traffic, track, drivingTime, config);
  const neutral = {
    moves,
    settle: (states) => {
      trial.trafficHits = settleTraffic(traffic, track, moves, states, config);
    },
    cars: () => [...traffic.vehicles, ...traffic.wrecks],
  };
  stepParticipants(trial, inputs, drivingTime, config, { progressUpdate: updateRouteProgress, neutral });
  refreshTraffic(traffic, track, trial.player, drivingTime, config);
  if (trial.player.finished) return { started, finished: [] };
  trial.timer = stepTimeTrialClock(trial.timer, drivingTime, trial.gates);
  trial.score = scoreTimeTrial(trial, config.timeTrial.scoring);
  trial.distance = routeDistance(track, trial.player.progress);
  if (trial.timer.outcome === null) return { started, finished: [] };
  finishTrial(trial);
  return { started, finished: [trial.player.id] };
}
