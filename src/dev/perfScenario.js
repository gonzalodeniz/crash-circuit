// Escenario de medición del rendimiento (RNF-03, RNF-10), solo para desarrollo: la partida más exigente que se
// puede repetir con el jugador conducido por un piloto automático. En el modo Circuito, el circuito difícil con
// diez participantes y varias destrucciones a la vez; en Contrarreloj (#164), la ruta difícil, la de más tráfico,
// con el estilo arcade, los efectos y destrucciones del jugador. No usa el DOM ni Three.js: lo usan igual el modo
// de medición del navegador (`perfMode.js`) y las pruebas (`tests/performance.test.js`). No decide nada del juego
// publicado, que no lo incluye.
import { aiDrive, aiLevel, createAiDriver, createAiRecovery } from '../logic/aiDriver.js';
import { ParticipantStatus } from '../logic/race.js';
import { ClockPhase } from '../logic/raceClock.js';
import { GameMode } from '../logic/gameMode.js';
import { routeDefinitions } from '../logic/routeCatalog.js';
import { forwardOf, pointAtDistance, rightOf } from '../logic/track.js';
import { requireTrackDefinition, trackDefinitions } from '../logic/trackCatalog.js';

const IDLE = Object.freeze({ accelerate: false, brake: false, left: false, right: false });

/**
 * Milisegundos que puede gastar un paso de la lógica: la fracción `logicBudgetShare` de un fotograma a
 * `targetFps`.
 * @param {{targetFps: number, logicBudgetShare: number}} performance sección `performance` de CONFIG
 */
export function logicStepBudgetMs({ targetFps, logicBudgetShare }) {
  return (1000 / targetFps) * logicBudgetShare;
}

/**
 * Configuración confirmada del escenario, con el modelo de coche por defecto. En Circuito, el circuito de la
 * dificultad `scenario.difficulty` con `scenario.laps` vueltas; en Contrarreloj, la ruta de la dificultad
 * `scenario.timeTrial.difficulty`.
 * @param {string} [mode] `GameMode` del escenario (Circuito por defecto)
 */
export function perfScenarioSetup(config, mode = GameMode.CIRCUITO) {
  const { scenario } = config.performance;
  const carModelId = config.cars.defaultModelId;
  if (mode === GameMode.CONTRARRELOJ) {
    const { difficulty } = scenario.timeTrial;
    const route = routeDefinitions(config).find((definition) => definition.difficulty === difficulty);
    if (!route) throw new Error(`No hay ninguna ruta de dificultad ${difficulty}`);
    return { mode, carModelId, routeId: route.id };
  }
  const { difficulty, laps } = scenario;
  const track = trackDefinitions(config).find((definition) => definition.difficulty === difficulty);
  if (!track) throw new Error(`No hay ningún circuito de dificultad ${difficulty}`);
  return { mode: GameMode.CIRCUITO, carModelId, trackId: track.id, laps };
}

/**
 * Modo del escenario que pide la dirección: Contrarreloj si el parámetro del escenario vale
 * `scenario.timeTrial.urlValue` (`?medicion=contrarreloj`) y Circuito con cualquier otro valor.
 * @param {URLSearchParams} params parámetros de la dirección
 */
export function perfScenarioMode(params, config) {
  const { urlParam, timeTrial } = config.performance.scenario;
  return params.get(urlParam) === timeTrial.urlValue ? GameMode.CONTRARRELOJ : GameMode.CIRCUITO;
}

/**
 * Lleva la partida del menú a la parrilla del escenario por los mismos pasos de la selección que el jugador
 * (modo, coche, circuito con vueltas o ruta, y resumen).
 * @param {object} session `RaceSession`
 * @param {object} stateMachine `GameStateMachine`, en `MENU`
 * @param {string} [mode] `GameMode` del escenario (Circuito por defecto)
 */
export function startPerfScenario(session, stateMachine, config, mode = GameMode.CIRCUITO) {
  const setup = perfScenarioSetup(config, mode);
  stateMachine.openSelection();
  session.selectMode(setup.mode);
  session.confirmSelection();
  session.selectCarModel(setup.carModelId);
  session.confirmSelection();
  if (setup.mode === GameMode.CONTRARRELOJ) {
    session.selectRoute(setup.routeId);
  } else {
    session.selectTrack(setup.trackId);
    session.selectLaps(setup.laps);
  }
  session.confirmSelection();
  session.confirmSelection();
  return setup;
}

/** Desplazamiento lateral del coche respecto a la línea central de la ruta (m, positivo a la derecha). */
function lateralOffset(track, car) {
  const center = pointAtDistance(track, car.progress.lapPosition);
  const right = rightOf(center.heading);
  return (car.x - center.x) * right.x + (car.z - center.z) * right.z;
}

/**
 * Piloto de ruta de la contrarreloj: sigue la ruta por el carril con el coche de tráfico más lejano por delante
 * (sin cambiar de carril si no gana nada) y, si se le acerca uno en su carril, va algo más despacio que él. Los
 * restos de los coches destruidos no son sólidos y no los mira. Destruido, no conduce. Usa solo las cuatro
 * entradas del jugador.
 * @param {object} trial contrarreloj en curso
 * @param {object} pilot `performance.scenario.timeTrial.pilot` de CONFIG
 * @returns {() => object} las entradas del jugador para el paso siguiente
 */
export function createRoutePilot(trial, pilot) {
  const { lookahead, topSpeed, cornerSpeed, tightCorner, deadZone, brakeMargin } = pilot;
  const { scanAhead, scanBehind, laneTolerance, laneChangeCost, followDistance, followMargin } = pilot;
  const { track, player, traffic } = trial;
  return () => {
    if (player.status === ParticipantStatus.DESTRUIDO) return IDLE;
    const along = player.progress.lapPosition;
    const offset = lateralOffset(track, player);
    let best = null;
    for (const lane of traffic.lanes) {
      let gap = scanAhead;
      let speed = topSpeed;
      for (const vehicle of traffic.vehicles) {
        const ahead = vehicle.along - along;
        if (ahead > -scanBehind && ahead < gap && Math.abs(vehicle.offset - lane) < laneTolerance) {
          gap = ahead;
          speed = vehicle.speed;
        }
      }
      const score = gap - Math.abs(lane - offset) * laneChangeCost;
      if (!best || score > best.score) best = { lane, gap, speed, score };
    }
    const center = pointAtDistance(track, along + lookahead);
    const right = rightOf(center.heading);
    const wanted = Math.atan2(center.x + right.x * best.lane - player.x, center.z + right.z * best.lane - player.z);
    const error = Math.atan2(Math.sin(wanted - player.heading), Math.cos(wanted - player.heading));
    let target = Math.abs(error) > tightCorner ? cornerSpeed : topSpeed;
    if (best.gap < followDistance) target = Math.min(target, best.speed - followMargin);
    return {
      accelerate: player.speed < target,
      brake: player.speed > target + brakeMargin,
      left: error > deadZone,
      right: error < -deadZone,
    };
  };
}

/**
 * Piloto automático del coche del jugador. En Circuito, un piloto IA del nivel del circuito, que sabe salir de
 * un atasco (quien va doblado se encuentra en la calzada a los que ya han terminado). Como hace la carrera con
 * los rivales, destruido no conduce y al volver no arrastra el atasco. En Contrarreloj, el piloto de ruta
 * (`createRoutePilot`), que esquiva el tráfico.
 * @param {object} race carrera o contrarreloj en curso
 * @param {() => number} random fuente de azar de su trayectoria (solo en Circuito)
 * @returns {(dt: number) => object} las entradas del jugador para un paso de `dt` segundos
 */
export function createAutopilot(race, config, random) {
  if (race.mode === GameMode.CONTRARRELOJ) return createRoutePilot(race, config.performance.scenario.timeTrial.pilot);
  const level = aiLevel(config.ai, requireTrackDefinition(config, race.track.id).difficulty);
  const driver = createAiDriver(race.track, config.ai, level, config.carPerformance, race.car, random);
  let recovery = createAiRecovery();
  return (dt) => {
    if (race.player.status === ParticipantStatus.DESTRUIDO) {
      recovery = createAiRecovery();
      return IDLE;
    }
    const result = aiDrive(recovery, driver, race.player, config.ai, dt);
    recovery = result.recovery;
    return result.input;
  };
}

/** Metros entre el centro de un coche y el de la roca con la que se le hace chocar. */
export function rockReach(config) {
  const { rockRadius, rockGap } = config.performance.scenario.crash;
  return config.race.car.length / 2 + rockGap + rockRadius;
}

/**
 * Accidente real en plena carrera: los coches indicados chocan de frente, por encima del umbral de golpe fuerte,
 * contra una roca que aparece justo delante de cada uno durante un solo paso (`advance`). Pasan por la
 * detección de golpes de la lógica, así que se destruyen, suenan y se ven como en cualquier choque. Después el
 * escenario vuelve a ser el del circuito.
 * @param {object} race carrera en curso
 * @param {object[]} cars participantes en carrera, sin protección
 * @param {() => *} advance da un paso de la partida; se devuelve lo que devuelva
 */
export function crashIntoRocks(race, cars, advance, config) {
  const { rockRadius, extraSpeed } = config.performance.scenario.crash;
  const reach = rockReach(config);
  const { scenery } = race;
  const rocks = cars.map((car) => {
    Object.assign(car, { speed: config.impact.strongSpeed + extraSpeed, slideX: 0, slideZ: 0 });
    const forward = forwardOf(car.heading);
    return { type: 'rock', x: car.x + forward.x * reach, z: car.z + forward.z * reach, radius: rockRadius };
  });
  race.scenery = { bounds: scenery.bounds, obstacles: [...scenery.obstacles, ...rocks] };
  try {
    return advance();
  } finally {
    race.scenery = scenery;
  }
}

/** Si el coche se puede destruir ahora: en carrera, sin protección y sin haber terminado. */
const crashable = (car) => car.status === ParticipantStatus.EN_CARRERA && car.protection === null && !car.finished;

/**
 * Destrucciones del escenario en una carrera: desde `firstCrashAt` segundos de carrera, y después cada
 * `crashInterval`, los `simultaneousCrashes` coches que se pueden destruir más cercanos al jugador (él el
 * primero, si se puede) se destruyen en el mismo paso. Si aún no hay tantos, se espera al paso siguiente. Al
 * terminar el jugador no se provoca ninguna más. En Contrarreloj solo está el jugador: se destruye él, con los
 * tiempos de `scenario.timeTrial`.
 * @param {object} race carrera o contrarreloj en curso
 * @returns {{step: (advance: () => *) => *, crashes: () => number}} `step` da el paso de la partida
 *   (`advance`), con las destrucciones si tocan, y devuelve lo que devuelva; `crashes`, las provocadas
 */
export function createCrashSchedule(race, config) {
  const { scenario } = config.performance;
  const timing = race.mode === GameMode.CONTRARRELOJ ? scenario.timeTrial : scenario;
  const { firstCrashAt, crashInterval } = timing;
  const simultaneousCrashes = Math.min(scenario.simultaneousCrashes, race.participants.length);
  let nextAt = firstCrashAt;
  let crashes = 0;
  const distanceToPlayer = (car) => Math.hypot(car.x - race.player.x, car.z - race.player.z);
  const due = () => race.clock.phase === ClockPhase.RUNNING && race.clock.raceTime >= nextAt && !race.player.finished;
  return {
    step(advance) {
      if (!due()) return advance();
      const cars = race.participants
        .filter(crashable)
        .sort((a, b) => distanceToPlayer(a) - distanceToPlayer(b))
        .slice(0, simultaneousCrashes);
      if (cars.length < simultaneousCrashes) return advance();
      nextAt = race.clock.raceTime + crashInterval;
      crashes++;
      return crashIntoRocks(race, cars, advance, config);
    },
    crashes: () => crashes,
  };
}
