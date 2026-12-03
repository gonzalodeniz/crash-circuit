// Escenario de medición del rendimiento (RNF-03), solo para desarrollo: la carrera más exigente que se puede
// repetir (circuito difícil, diez participantes y varias destrucciones a la vez) con el jugador conducido por un
// piloto automático. No usa el DOM ni Three.js: lo usan igual el modo de medición del navegador (`perfMode.js`)
// y las pruebas (`tests/performance.test.js`). No decide nada del juego publicado, que no lo incluye.
import { aiDrive, aiLevel, createAiDriver, createAiRecovery } from '../logic/aiDriver.js';
import { ParticipantStatus } from '../logic/race.js';
import { ClockPhase } from '../logic/raceClock.js';
import { GameMode } from '../logic/gameMode.js';
import { forwardOf } from '../logic/track.js';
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
 * Modo, coche, circuito y vueltas del escenario: modo Circuito con el modelo por defecto en el circuito de la
 * dificultad indicada.
 */
export function perfScenarioSetup(config) {
  const { difficulty, laps } = config.performance.scenario;
  const track = trackDefinitions(config).find((definition) => definition.difficulty === difficulty);
  if (!track) throw new Error(`No hay ningún circuito de dificultad ${difficulty}`);
  return { mode: GameMode.CIRCUITO, carModelId: config.cars.defaultModelId, trackId: track.id, laps };
}

/**
 * Lleva la partida del menú a la parrilla del escenario por los mismos pasos de la selección que el jugador
 * (modo, coche, circuito con vueltas y resumen).
 * @param {object} session `RaceSession`
 * @param {object} stateMachine `GameStateMachine`, en `MENU`
 */
export function startPerfScenario(session, stateMachine, config) {
  const setup = perfScenarioSetup(config);
  stateMachine.openSelection();
  session.selectMode(setup.mode);
  session.confirmSelection();
  session.selectCarModel(setup.carModelId);
  session.confirmSelection();
  session.selectTrack(setup.trackId);
  session.selectLaps(setup.laps);
  session.confirmSelection();
  session.confirmSelection();
  return setup;
}

/**
 * Piloto automático del coche del jugador: un piloto IA del nivel del circuito, que sabe salir de un atasco
 * (quien va doblado se encuentra en la calzada a los que ya han terminado). Como hace la carrera con los
 * rivales, destruido no conduce y al volver no arrastra el atasco.
 * @param {object} race carrera en curso
 * @param {() => number} random fuente de azar de su trayectoria
 * @returns {(dt: number) => object} las entradas del jugador para un paso de `dt` segundos
 */
export function createAutopilot(race, config, random) {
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
 * terminar el jugador no se provoca ninguna más.
 * @param {object} race carrera en curso
 * @returns {{step: (advance: () => *) => *, crashes: () => number}} `step` da el paso de la partida
 *   (`advance`), con las destrucciones si tocan, y devuelve lo que devuelva; `crashes`, las provocadas
 */
export function createCrashSchedule(race, config) {
  const { firstCrashAt, crashInterval, simultaneousCrashes } = config.performance.scenario;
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
