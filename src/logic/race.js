// Estado de la carrera: trazado y participantes. Lógica pura (RNF-05).
import { buildTrack, gridSlot, locateOnRoad, wrapDistance } from './track.js';
import { createCarState, stepCar } from './driving.js';
import { ClockPhase, createRaceClock, stepRaceClock } from './raceClock.js';
import { NEAREST_SEARCH_SPAN, createProgress, relocateProgress, stepProgress } from './progress.js';
import { requireCarModel } from './carModels.js';
import { requireTrackDefinition } from './trackCatalog.js';
import { requireLapOption } from './lapOptions.js';
import { aiDrive, aiLevel, createAiDriver, createAiRecovery } from './aiDriver.js';
import { rankParticipants, standingsOf } from './standings.js';
import { buildScenery } from './scenery.js';
import { resolveSceneryCollision } from './collisions.js';
import { applySlide, resolveCarContacts } from './carContacts.js';
import { ImpactSeverity, classifyImpact, createDamage, stepDamage } from './impact.js';
import { createWreck, stepWreck } from './destruction.js';
import { createProtection, findRespawnSpot, stepProtection } from './respawn.js';
import { createLeaderGap, stepLeaderGap } from './leaderGap.js';
import { awardFastLap, createScore, penalizeAccident, updateScores } from './scoring.js';
import { createOvertakeTracker, stepOvertakes } from './overtakes.js';
import { createLapTimes, stepLapTimes } from './lapTimes.js';
import { buildFinalClassification, createPace, stepPaces } from './estimation.js';
import { GameMode } from './gameMode.js';

/**
 * Estado de cada participante, distinto de los estados de la partida.
 * `DESTRUIDO` es el subestado del vehículo tras un golpe fuerte (RN-04): sigue en la carrera y en la
 * clasificación (no es un abandono), pero no se conduce ni avanza; su temporizador es `participant.wreck`.
 * Al agotarse reaparece y vuelve a `EN_CARRERA`.
 */
export const ParticipantStatus = Object.freeze({
  PARRILLA: 'PARRILLA',
  EN_CARRERA: 'EN_CARRERA',
  DESTRUIDO: 'DESTRUIDO',
});

const IDLE_INPUT = Object.freeze({ accelerate: false, brake: false, left: false, right: false });

/**
 * Crea una carrera con sus participantes colocados en la parrilla.
 * La lista admite hasta `race.maxParticipants` (10). La carrera del juego los trae todos (véase
 * `createGridEntries`); con menos, los huecos de parrilla se asignan por orden.
 * Cada participante guarda su modelo de coche (`carModelId`, por defecto `cars.defaultModelId`): solo
 * afecta al aspecto, nunca al rendimiento (RF-003).
 * El circuito es el indicado por `trackId` (por defecto `tracks.defaultId`); la parrilla se coloca en él.
 * `race.scenery` son sus límites y obstáculos sólidos (RF-015).
 * Las vueltas son `laps` (por defecto `race.defaultLaps`) y deben ser una de `race.lapOptions` (RF-006).
 * @param {object} config CONFIG (secciones `tracks`, `grid`, `race` y `cars`)
 * @param {Array<{id: string, name: string, isPlayer?: boolean, carModelId?: string}>} entries participantes en orden de parrilla
 * @param {string} trackId identificador del circuito del catálogo
 * @param {number} laps número de vueltas de la carrera
 * Cada participante que no es el jugador conduce solo (RF-028): `race.drivers` guarda el piloto IA de
 * cada uno (trayectoria y ritmo), con el nivel de exigencia de la dificultad del circuito (RF-031) y
 * variaciones sacadas de `random` (RF-029).
 * @param {() => number} random fuente de aleatoriedad en [0, 1) (por defecto `Math.random`); con una
 *   fuente con semilla (`createSeededRandom`) la carrera es reproducible
 */
export function createRace(
  config,
  entries = [config.race.player],
  trackId = config.tracks.defaultId,
  laps = config.race.defaultLaps,
  random = Math.random,
) {
  if (entries.length === 0 || entries.length > config.race.maxParticipants) {
    throw new Error(`La carrera admite de 1 a ${config.race.maxParticipants} participantes`);
  }
  if (new Set(entries.map((entry) => entry.id)).size !== entries.length) {
    throw new Error('Los participantes deben tener identificadores únicos');
  }
  if (entries.filter((entry) => entry.isPlayer).length !== 1) {
    throw new Error('Debe haber exactamente un participante jugador');
  }

  const definition = requireTrackDefinition(config, trackId);
  const track = buildTrack(definition);
  const participants = entries.map((entry, index) => {
    const slot = gridSlot(track, config.grid, index);
    const progress = createProgress(track, slot);
    return {
      id: entry.id,
      name: entry.name,
      carModelId: requireCarModel(config, entry.carModelId ?? config.cars.defaultModelId).id,
      isPlayer: Boolean(entry.isPlayer),
      gridIndex: index,
      status: ParticipantStatus.PARRILLA, // pasa a EN_CARRERA con la señal de salida (RF-021)
      finished: false, // ha completado todas las vueltas (RF-025)
      finishTime: null, // tiempo real de llegada en s, congelado al terminar (RF-025)
      offRoad: false, // va fuera de la calzada (RF-013); la parrilla está sobre el asfalto
      surfaceSample: null, // última posición en la que se ha mirado la superficie ({x, z, along})
      damage: createDamage(), // daño visual por golpes (RF-034); no cambia el rendimiento
      wreck: null, // bloqueo del coche destruido (`destruction.js`, RF-038); `null` si no lo está
      protection: null, // protección tras reaparecer (`respawn.js`, RF-042); `null` si no la tiene
      score: createScore(), // puntuación (`scoring.js`, RN-06); a cero hasta la señal de salida
      ...createCarState(slot), // pose en la parrilla más el estado dinámico del coche (parado)
      progress, // vueltas válidas, checkpoints y distancia válida (RN-01)
      pace: createPace(progress.progress), // ritmo reciente para las estimaciones (`estimation.js`, RN-05)
      lapTimes: createLapTimes(), // tiempos por vuelta y mejor vuelta personal (`lapTimes.js`, RF-051)
    };
  });

  // Pilotos IA por identificador de participante, en el orden de la parrilla (el azar se consume en ese orden).
  const drivers = {};
  const recoveries = {}; // memoria de cada piloto para salir de un atasco contra un objeto
  const level = participants.some((participant) => !participant.isPlayer) ? aiLevel(config.ai, definition.difficulty) : null;
  for (const participant of participants) {
    if (participant.isPlayer) continue;
    drivers[participant.id] = createAiDriver(track, config.ai, level, config.carPerformance, config.race.car, random);
    recoveries[participant.id] = createAiRecovery();
  }

  const standings = standingsOf({ participants });

  return {
    mode: GameMode.CIRCUITO, // la partida de contrarreloj es otra (`timeTrial.js`)
    track,
    scenery: buildScenery(track, definition),
    car: config.race.car,
    totalLaps: requireLapOption(config, laps),
    participants,
    drivers,
    recoveries,
    standings, // clasificación en vivo (ids de primero a último); `stepRace` la actualiza
    overtakes: createOvertakeTracker(standings), // adelantamientos por consolidar (RF-052, `overtakes.js`)
    hits: [], // golpes del último paso (`{id, speed, severity, destroyed}`), p. ej. para el sonido (RF-059)
    winner: null, // ganador (RF-024): el primero en completar las vueltas; se fija una vez y no cambia
    // Clasificación de todos en el instante en que termina el jugador, con sus puntos y con estimaciones para
    // quien sigue en pista (RF-054, RF-055, `estimation.js`); hasta entonces `null`. Se fija una vez y no cambia.
    finalClassification: null,
    clock: createRaceClock(), // cuenta atrás y cronómetro de carrera
    leaderGap: createLeaderGap(participants), // diferencia del jugador con el líder (RF-048, `leaderGap.js`)
    get player() {
      return participants.find((participant) => participant.isPlayer);
    },
  };
}

/**
 * Avanza el reloj de la carrera y la señal de salida.
 * Mientras dura la cuenta atrás nadie se mueve (RF-020). En el paso en que termina, todos los
 * participantes pasan a `EN_CARRERA` a la vez (RF-021) y el cronómetro arranca desde cero; el sobrante
 * de ese paso cuenta ya como tiempo de carrera (RF-045).
 * La comparte la contrarreloj (`timeTrial.js`), que tiene el mismo reloj y la misma lista de participantes.
 * @returns {{started: boolean, drivingTime: number}} `started` es verdadero solo en el paso de la señal
 *   de salida; `drivingTime` es el tiempo de carrera transcurrido en este paso (cero en la cuenta atrás)
 */
export function advanceClock(race, step, config) {
  const previous = race.clock;
  race.clock = stepRaceClock(previous, step, config.race.countdown);
  const started = previous.phase !== race.clock.phase;
  if (started) {
    for (const participant of race.participants) participant.status = ParticipantStatus.EN_CARRERA;
  }
  let drivingTime = 0;
  if (started) drivingTime = race.clock.raceTime;
  else if (previous.phase === ClockPhase.RUNNING) drivingTime = step;
  return { started, drivingTime };
}

/**
 * Entrada que recibe un participante en este paso: ninguna si ya ha terminado (solo la inercia detiene
 * su coche), la indicada en `inputs` o, si no hay, la de su piloto IA (RF-028) o el reposo.
 * Los rivales usan las mismas entradas que el jugador (RF-003, RN-07).
 */
function participantInput(race, participant, inputs, drivingTime, config) {
  if (participant.finished) return IDLE_INPUT;
  const explicit = inputs[participant.id];
  const driver = race.drivers[participant.id];
  if (explicit || !driver) return explicit ?? IDLE_INPUT;
  const { input, recovery } = aiDrive(race.recoveries[participant.id], driver, participant, config.ai, drivingTime);
  race.recoveries[participant.id] = recovery;
  return input;
}

/**
 * Actualiza el progreso válido (RN-01) del participante tras moverse, suma la bonificación si cierra una
 * vuelta que mejora la mejor personal (RF-051) y lo marca como terminado al completar las vueltas (RF-025):
 * congela su `finishTime` (el cronómetro de ese paso). La bonificación de la última vuelta se suma antes de
 * que `updateScores` cierre la puntuación.
 * @returns {boolean} verdadero si termina en este paso
 */
function updateProgress(race, participant, config) {
  // Un coche que no se ha movido no cambia su progreso: se evita buscar su punto más cercano del
  // trazado (el paso más caro) para los rivales parados en la parrilla.
  if (participant.x === participant.progress.x && participant.z === participant.progress.z) return false;
  const before = participant.progress;
  participant.progress = stepProgress(before, race.track, participant, config.offRoad);
  const { times, improved } = stepLapTimes(participant.lapTimes, before, participant.progress, race.clock.raceTime, config.scoring);
  participant.lapTimes = times;
  if (improved) participant.score = awardFastLap(participant.score, config.scoring);
  if (participant.progress.laps < race.totalLaps) return false;
  participant.finished = true;
  participant.finishTime = race.clock.raceTime;
  return true;
}

/**
 * Actualiza `participant.offRoad`: si el coche está fuera de la calzada del circuito en curso, con el
 * margen de `offRoad` (RF-013). Un coche que no se ha movido conserva el resultado anterior.
 * La posición en el trazado de la última consulta acelera la búsqueda; no se usa solo la del progreso
 * porque queda congelada al terminar la carrera.
 */
function updateSurface(race, participant, offRoad) {
  const { x, z, surfaceSample } = participant;
  if (surfaceSample?.x === x && surfaceSample.z === z) return;
  const along = surfaceSample?.along ?? wrapDistance(race.track, participant.progress.lapPosition);
  const location = locateOnRoad(race.track, x, z, offRoad.margin, { along, span: NEAREST_SEARCH_SPAN });
  participant.offRoad = !location.onRoad;
  participant.surfaceSample = { x, z, along: location.along };
}

/**
 * Mueve un participante `drivingTime` segundos por sí solo (conducción, deslizamiento de un golpe anterior
 * y choques con el escenario), sin aplicarlo todavía: los contactos entre coches se resuelven con los
 * movimientos de todos.
 * Antes de moverlo se mira sobre qué superficie está (`participant.offRoad`): fuera de la calzada rinde
 * menos, con la misma regla para el jugador y los rivales (RF-013, RF-032, RN-07). Tampoco distinguen
 * entre ellos los choques con límites y obstáculos (RF-033), que no se atraviesan.
 * @returns {{previous: object, next: object}} el participante y el estado que propone para él
 */
function moveParticipant(race, participant, inputs, drivingTime, config) {
  const input = participantInput(race, participant, inputs, drivingTime, config);
  updateSurface(race, participant, config.offRoad);
  const surface = participant.offRoad ? config.offRoad : null;
  const driven = stepCar(participant, input, drivingTime, config.carPerformance, surface);
  const moved = applySlide(driven, drivingTime, config.carContact);
  const next = resolveSceneryCollision(participant, moved, race.car, race.scenery, config.collision, config.impact);
  return { previous: participant, next };
}

/**
 * Aplica a un participante el estado en que termina el paso y convierte los golpes recibidos en daño
 * (RF-034) y, si alguno es fuerte, en destrucción (RF-035, RF-036): contra coche, límite u obstáculo, con
 * la misma regla para los diez (RF-032). El coche destruido se queda parado donde ha chocado y la
 * destrucción resta una vez la penalización de puntos (RF-053): mientras está destruido no vuelve a pasar
 * por aquí, así que no se duplica. Un coche protegido tras reaparecer no se destruye (RF-042); su
 * protección avanza con el paso.
 * @returns {{id: string, speed: number, severity: string, destroyed: boolean}|null} el golpe recibido en este
 *   paso (`severity` es un valor de `ImpactSeverity`), o `null`
 */
function settleParticipant(participant, state, drivingTime, config) {
  const isProtected = participant.protection !== null;
  const speed = state.impactSpeed;
  const damage = stepDamage(participant.damage, speed, drivingTime, config.impact, isProtected);
  const severity = classifyImpact(speed, config.impact, isProtected);
  const destroyed = severity === ImpactSeverity.STRONG;
  const hit = severity === null ? null : Object.freeze({ id: participant.id, speed, severity, destroyed });
  const protection = stepProtection(participant.protection, drivingTime);
  Object.assign(participant, state, { damage, protection, impactSpeed: 0 });
  if (destroyed) {
    Object.assign(participant, createCarState(participant), {
      status: ParticipantStatus.DESTRUIDO,
      wreck: createWreck(config.destruction),
      score: penalizeAccident(participant.score, config.scoring),
    });
  }
  return hit;
}

/**
 * Avanza el bloqueo de un coche destruido y la reacción visual de su golpe. No se conduce, no se mueve, no
 * suma progreso y no choca con nadie (RF-038): sus restos no son sólidos.
 */
function stepWrecked(participant, drivingTime, config) {
  participant.wreck = stepWreck(participant.wreck, drivingTime);
  participant.damage = stepDamage(participant.damage, 0, drivingTime, config.impact);
}

/**
 * Devuelve a la pista un coche cuyo bloqueo ha terminado (RF-039, RN-04): nuevo, intacto, protegido y
 * en un sitio libre junto a su último avance válido, también de los coches neutrales (`neutralCars`: el tráfico
 * de una ruta y sus restos). Conserva piloto, modelo, vueltas, checkpoints y
 * resultado (RF-040, RF-027): solo cambia lo del coche y dónde está. Quien ya había terminado no vuelve a
 * conducir, así que reaparece pegado a un borde de la calzada. Si no hay ningún sitio libre, sigue
 * destruido y se vuelve a intentar en el paso siguiente.
 */
function respawnParticipant(race, participant, config, neutralCars) {
  const others = [...race.participants.filter((other) => other !== participant), ...neutralCars];
  const spot = findRespawnSpot(race, participant.progress, others, config.respawn, { aside: participant.finished });
  if (spot === null) return;
  Object.assign(participant, createCarState(spot), {
    speed: config.respawn.exitSpeed,
    status: ParticipantStatus.EN_CARRERA,
    wreck: null,
    damage: createDamage(),
    protection: createProtection(config.respawn),
    offRoad: false,
    surfaceSample: null,
    progress: relocateProgress(participant.progress, race.track, spot),
  });
  // Su piloto IA empieza de cero la detección de atascos.
  if (race.drivers[participant.id]) race.recoveries[participant.id] = createAiRecovery();
}

/**
 * Avanza a los participantes que ya están en carrera: mueve a todos, resuelve los contactos entre coches
 * (RF-033), también los de quienes ya han terminado, anota el daño y las destrucciones de los golpes y
 * actualiza el progreso con la posición resultante (la del paso en que un coche se destruye también cuenta).
 * Los destruidos en pasos anteriores solo avanzan su bloqueo (`stepWrecked`) y, si se agota, reaparecen al
 * final del paso, cuando ya se sabe dónde están todos; vuelven a moverse en el siguiente.
 * Quien ya ha terminado se mueve por inercia, pero su progreso y su tiempo ya no cambian (RF-025, RF-027).
 * La comparte la contrarreloj (`timeTrial.js`): la conducción, la superficie, los choques, la destrucción y la
 * reaparición son las mismas en los dos modos; solo cambia cómo se actualiza el progreso (`progressUpdate`).
 * En la contrarreloj hay además coches neutrales (`neutral`, el tráfico, RF-069): no son participantes, pero
 * chocan con ellos en los mismos contactos y con las mismas reglas, y la reaparición los esquiva.
 * @param {object} [options]
 * @param {(race: object, participant: object, config: object) => boolean} [options.progressUpdate] actualiza el
 *   progreso de un participante que no ha terminado y devuelve si termina en este paso (por defecto, las
 *   vueltas del circuito)
 * @param {{moves: Array<{previous: object, next: object}>, settle: (states: object[]) => void,
 *   cars: () => ReadonlyArray<object>}} [options.neutral] coches neutrales: sus movimientos del paso (`moves`,
 *   como los de `resolveCarContacts`), quién aplica cómo terminan tras los contactos (`settle`) y los coches que
 *   ocupan la calzada después (`cars`), que la reaparición no pisa
 * @returns {string[]} los que terminan en este paso
 */
export function stepParticipants(race, inputs, drivingTime, config, { progressUpdate = updateProgress, neutral = null } = {}) {
  if (drivingTime <= 0) return [];
  // Antes de mover a nadie: el coche que se destruya en este paso empieza a contar en el siguiente.
  for (const participant of race.participants) {
    if (participant.status === ParticipantStatus.DESTRUIDO) stepWrecked(participant, drivingTime, config);
  }
  const racing = race.participants.filter((participant) => participant.status === ParticipantStatus.EN_CARRERA);
  const moves = racing.map((participant) => moveParticipant(race, participant, inputs, drivingTime, config));
  const states = resolveCarContacts(neutral ? [...moves, ...neutral.moves] : moves, race, drivingTime, config);
  if (neutral) neutral.settle(states.slice(moves.length));
  race.hits = racing
    .map((participant, index) => settleParticipant(participant, states[index], drivingTime, config))
    .filter((hit) => hit !== null);
  const finished = racing
    .filter((participant) => !participant.finished && progressUpdate(race, participant, config))
    .map((participant) => participant.id);
  // De uno en uno: cada sitio elegido tiene en cuenta a los que acaban de reaparecer.
  for (const participant of race.participants) {
    if (participant.wreck?.readyToRespawn) respawnParticipant(race, participant, config, neutral?.cars() ?? []);
  }
  return finished;
}

/**
 * Registra el ganador (RF-024, RN-03) si aún no lo hay y alguien termina en este paso. Si varios llegan
 * en el mismo paso, gana el que va por delante en la clasificación (desempate por parrilla). Después ya
 * no cambia, ni siquiera cuando termina el jugador (RF-027).
 */
function recordWinner(race, finished) {
  if (race.winner !== null || finished.length === 0) return;
  const first = rankParticipants(race.participants.filter((participant) => finished.includes(participant.id)))[0];
  race.winner = Object.freeze({ id: first.id, name: first.name, isPlayer: first.isPlayer, finishTime: first.finishTime });
}

/**
 * Avanza la carrera `dt` segundos de simulación; modifica `race` en el sitio.
 * `race.hits` queda con los golpes de este paso (como mucho uno por participante, el más fuerte).
 * Encadena: reloj y salida, paso de los participantes (movimiento, contactos entre coches, progreso y
 * llegada), ganador, clasificación en vivo (`race.standings`, véase `standings.js`), puntuación de cada
 * participante desde la señal de salida (`participant.score`, véase `scoring.js`), bonificación por
 * adelantamientos (`race.overtakes`, véase `overtakes.js`), diferencia del jugador con el líder
 * (`race.leaderGap`, véase `leaderGap.js`) y ritmo reciente de cada uno. En el paso en que termina el jugador
 * fija `race.finalClassification` (RN-03, RN-05, véase `estimation.js`).
 * @param {ReturnType<typeof createRace>} race
 * @param {Record<string, {accelerate: boolean, brake: boolean, left: boolean, right: boolean}>} inputs entradas por id de participante;
 *   los pilotos IA (`race.drivers`) sin entrada propia producen las suyas (RF-028)
 * @param {number} dt segundos desde la actualización anterior (se limita a `carPerformance.maxStep`)
 * @param {object} config CONFIG (secciones `race`, `ai`, `carPerformance`, `offRoad`, `collision`,
 *   `carContact`, `impact`, `destruction`, `respawn`, `leaderGap`, `scoring` y `estimation`)
 * Al completar `race.totalLaps` vueltas válidas, el participante termina (RF-025): su tiempo de llegada
 * y su progreso quedan congelados, sus controles dejan de actuar y su coche rueda por inercia hasta
 * detenerse. El reloj de la carrera no se detiene.
 * @returns {{started: boolean, finished: string[]}} `started` es verdadero solo en el paso de la señal
 *   de salida; `finished` lista los participantes que terminan en este paso
 */
export function stepRace(race, inputs, dt, config) {
  const step = Math.min(Math.max(dt, 0), config.carPerformance.maxStep);
  race.hits = []; // los golpes solo son del paso en que ocurren
  const { started, drivingTime } = advanceClock(race, step, config);
  const finished = stepParticipants(race, inputs, drivingTime, config);
  recordWinner(race, finished);
  race.standings = standingsOf(race);
  // Antes de la salida no hay puntos: el puesto de parrilla no puntúa.
  if (race.clock.phase === ClockPhase.RUNNING) updateScores(race, config.scoring);
  stepOvertakes(race, drivingTime, config.scoring);
  stepLeaderGap(race, drivingTime, config.leaderGap);
  stepPaces(race, drivingTime, config.estimation);
  // Una sola vez: el jugador solo termina en un paso, y aquí ya han llegado todos los de ese paso.
  if (finished.includes(race.player.id)) {
    race.finalClassification = buildFinalClassification(race, config.estimation, config.scoring);
  }
  return { started, finished };
}

/** Tiempo de carrera de un participante: su tiempo final si ya ha terminado, o el cronómetro en curso. */
export function raceTimeOf(race, participant) {
  return participant.finishTime ?? race.clock.raceTime;
}
