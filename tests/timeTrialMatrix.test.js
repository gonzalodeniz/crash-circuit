// Matriz de las 16 combinaciones de la contrarreloj (CA-16, RF-061, RF-062, RF-064…RF-067, RF-072, RN-08, RN-09,
// RN-10; #164): 4 coches × 4 rutas, con la sesión real y la configuración real (tráfico, choques, destrucción y
// reaparición, reloj de tiempo restante y puntuación), desde la selección hasta los resultados, por los dos
// finales posibles. La matriz de las 64 combinaciones del modo Circuito es la de E8
// (`tests/helpers/combinationMatrix.js`, en `tests/combinationMatrixCar*.test.js`).
//
// Cada combinación se juega una vez hasta «Ruta completada», a 60 FPS (`DT`), con el piloto de ruta del escenario
// de medición (`createRoutePilot` de `src/dev/perfScenario.js`, por `tests/helpers/playerPilot.js`), que esquiva el
// tráfico. Desde los resultados se repite (RF-057) y la repetición se juega hasta «Tiempo agotado» al paso más
// largo que admite la lógica (`carPerformance.maxStep`, 30 FPS): el piloto conduce hasta el primer checkpoint y
// después suelta los mandos. Desde esos resultados se elige otra partida (RF-058). En cada paso se comprueba que
// los checkpoints se cruzan de uno en uno y en orden, que el progreso no baja y que el reloj solo sube con un
// checkpoint válido (RN-08, RN-09).
//
// Azar con semilla: la semilla de cada combinación es su índice (0..15), así un fallo se repite por separado.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config/config.js';
import { carModels } from '../src/logic/carModels.js';
import { GameMode } from '../src/logic/gameMode.js';
import { GameState, GameStateMachine } from '../src/logic/gameState.js';
import { RaceSession, SelectionStep } from '../src/logic/raceSession.js';
import { createRaceFromSetup, defaultRaceSetup } from '../src/logic/raceSetup.js';
import { createSeededRandom } from '../src/logic/random.js';
import { routeDefinitions } from '../src/logic/routeCatalog.js';
import { routeTimes, TimeTrialOutcome } from '../src/logic/timeTrialClock.js';
import { buildTimeTrialResults, timeTrialResultsTexts } from '../src/logic/timeTrialResults.js';
import { timeTrialScore } from '../src/logic/timeTrialScoring.js';
import { routeSectionCount } from '../src/logic/track.js';
import { DT, NONE } from './helpers/accidents.js';
import { playerPilot } from './helpers/playerPilot.js';

const REPEAT_DT = CONFIG.carPerformance.maxStep;
const EPS = 1e-9;
// Tiempo simulado a partir del cual se da la partida por atascada: el reloj no puede pasar de su tope sin cruzar
// checkpoints, y con todos cruzados la partida no dura más que el tiempo inicial más todas las bonificaciones.
const MAX_SECONDS = 600;
const RESULTS_TEXTS = CONFIG.ui.timeTrialResults;

/** Las 16 combinaciones en orden (coche, ruta), cada una con su semilla. */
function combinations() {
  const list = [];
  for (const model of carModels(CONFIG)) {
    for (const route of routeDefinitions(CONFIG)) {
      const setup = Object.freeze({ mode: GameMode.CONTRARRELOJ, carModelId: model.id, routeId: route.id });
      list.push(Object.freeze({ seed: list.length, setup }));
    }
  }
  return list;
}

const labelOf = ({ seed, setup }) => `${setup.carModelId} en ${setup.routeId} (semilla ${seed})`;

/**
 * Recorre la selección completa: modo, coche, ruta (en Contrarreloj, sin vueltas) o circuito con vueltas (en
 * Circuito), resumen y confirmación.
 */
function confirmSetup(session, setup) {
  assert.equal(session.selectionStep, SelectionStep.MODE);
  session.selectMode(setup.mode);
  session.confirmSelection();
  session.selectCarModel(setup.carModelId);
  session.confirmSelection();
  if (setup.mode === GameMode.CONTRARRELOJ) {
    assert.equal(session.selectionStep, SelectionStep.ROUTE, 'en Contrarreloj se elige ruta, no circuito ni vueltas');
    session.selectRoute(setup.routeId);
  } else {
    session.selectTrack(setup.trackId);
    session.selectLaps(setup.laps);
  }
  session.confirmSelection();
  assert.equal(session.selectionStep, SelectionStep.SUMMARY);
  session.confirmSelection();
}

/** La partida que la fuente con `seed` da en la n-ésima creación (una por configuración de `setups`). */
function nthTrial(seed, setups) {
  const random = createSeededRandom(seed);
  let trial = null;
  for (const setup of setups) trial = createRaceFromSetup(CONFIG, setup, random);
  return trial;
}

/**
 * Juega la partida de la sesión desde la parrilla hasta los resultados con las entradas de `drive` y comprueba en
 * cada paso las puertas, el progreso y el reloj. Devuelve los segundos que sumó cada checkpoint.
 */
function playToResults(machine, session, { dt, label, drive }) {
  const trial = session.race;
  const { player } = trial;
  assert.equal(machine.state, GameState.PARRILLA, label);
  assert.equal(trial.timer.remaining, routeTimes(CONFIG.timeTrial, trial.track.id).initialTime, `${label}: reloj con el tiempo de la ruta`);
  const gates = trial.track.checkpoints.length + 1; // los checkpoints y la meta
  const bonuses = [];
  const maxSteps = Math.ceil(MAX_SECONDS / dt);
  for (let steps = 0; machine.state !== GameState.RESULTADOS; steps++) {
    assert.ok(steps < maxSteps, `${label} no termina`);
    const before = { progress: player.progress, timer: trial.timer };
    session.step(dt, { player: drive(trial) });
    const crossed = player.progress.checkpointIndex - before.progress.checkpointIndex;
    assert.ok(crossed === 0 || crossed === 1, `${label}: las puertas se cruzan de una en una y en orden (RN-08)`);
    assert.ok(player.progress.progress >= before.progress.progress - EPS, `${label}: el progreso no baja`);
    assert.ok(player.progress.checkpointIndex <= gates, label);
    assert.ok(trial.timer.sections <= player.progress.checkpointIndex, `${label}: un tramo por puerta válida`);
    const counted = trial.timer.checkpoints - before.timer.checkpoints;
    if (trial.timer.remaining > before.timer.remaining + EPS) assert.equal(counted, 1, `${label}: el tiempo solo sube con un checkpoint`);
    if (counted > 0) {
      // Solo un checkpoint válido (no la meta) suma tiempo: su bonificación, con el tope del reloj (RN-08).
      assert.equal(counted, 1, label);
      assert.equal(crossed, 1, `${label}: un checkpoint cuenta al cruzarlo`);
      assert.ok(player.progress.checkpointIndex < gates, `${label}: la meta no suma tiempo`);
      const { bonus } = trial.timer.lastBonus;
      assert.ok(bonus > 0 && bonus <= trial.timer.checkpointBonus + EPS, label);
      bonuses.push(bonus);
    }
    assert.ok(trial.timer.remaining >= 0, label);
  }
  assert.equal(player.finished, true, `${label}: la partida ha terminado para el jugador`);
  return bonuses;
}

/**
 * Los resultados de la contrarreloj, con el final esperado: estado, tiempo total, tramos, distancia y la
 * puntuación de RN-10, sin clasificación, ganador ni estimaciones (son solo del modo Circuito).
 */
function checkResults(trial, setup, outcome, label) {
  assert.equal(trial.player.carModelId, setup.carModelId, label);
  assert.equal(trial.track.id, setup.routeId, label);
  assert.equal(trial.participants.length, 1, `${label}: solo el jugador`);
  for (const key of ['standings', 'finalClassification', 'winner', 'totalLaps']) assert.equal(trial[key], undefined, `${label}: sin ${key}`);

  const results = buildTimeTrialResults(trial);
  const { track, timer } = trial;
  const totalSections = routeSectionCount(track);
  assert.equal(results.outcome, outcome, label);
  assert.equal(results.totalSections, CONFIG.timeTrial.sectionCount, label);
  assert.equal(results.totalTime, timer.elapsed, label);
  assert.ok(results.totalTime > 0, label);
  const routeLength = track.finish.distance - track.start.distance;
  if (outcome === TimeTrialOutcome.ROUTE_COMPLETED) {
    assert.equal(results.sections, totalSections, `${label}: todos los tramos`);
    assert.ok(timer.remaining > 0, `${label}: con tiempo restante`);
    assert.ok(Math.abs(results.distance - routeLength) < 1e-6, `${label}: la distancia es la de la ruta`);
  } else {
    assert.equal(timer.remaining, 0, `${label}: sin tiempo restante`);
    assert.ok(results.sections >= 1 && results.sections < totalSections, `${label}: ${results.sections} tramos`);
    assert.ok(results.distance > 0 && results.distance < routeLength, label);
  }
  const expected = timeTrialScore(
    { sections: results.sections, accidents: trial.player.score.accidents, outcome, remaining: timer.remaining },
    CONFIG.timeTrial.scoring,
  );
  assert.deepEqual(results.score, expected, `${label}: puntuación de RN-10`);
  const { score } = results;
  assert.equal(score.points, score.sectionPoints + score.remainingTimeBonus - score.accidentPenalty, label);
  if (outcome === TimeTrialOutcome.TIME_UP) assert.equal(score.remainingTimeBonus, 0, `${label}: sin bonificación por tiempo`);

  const texts = timeTrialResultsTexts(results, RESULTS_TEXTS);
  assert.equal(texts.outcomeText, RESULTS_TEXTS.outcomeLabels[outcome], label);
  assert.equal(texts.sectionsText, `${results.sections}/${totalSections}`, label);
  assert.equal(texts.score.totalText, String(score.points), label);
  return { remaining: timer.remaining, accidents: trial.player.score.accidents, sections: results.sections };
}

const all = combinations();

test('CA-16: la matriz de la contrarreloj tiene las 16 combinaciones de 4 coches por 4 rutas, sin repetir', () => {
  assert.equal(carModels(CONFIG).length, 4);
  assert.equal(routeDefinitions(CONFIG).length, 4);
  assert.equal(all.length, 16);
  assert.equal(new Set(all.map(({ setup }) => JSON.stringify(setup))).size, 16);
});

for (const combination of all) {
  const { seed, setup } = combination;
  const label = labelOf(combination);
  test(`CA-16: ${label} se juega hasta «Ruta completada», se repite hasta «Tiempo agotado» y se elige otra`, (t) => {
    const machine = new GameStateMachine();
    const session = new RaceSession(machine, CONFIG, { random: createSeededRandom(seed) });
    machine.openSelection();
    confirmSetup(session, setup);
    assert.deepEqual(session.confirmedSetup, setup, label);
    assert.deepStrictEqual(session.race, nthTrial(seed, [setup]), `${label}: la partida sale de la configuración confirmada`);

    // Hasta la meta, a 60 FPS.
    const first = session.race;
    const pilot = playerPilot(first, seed, DT);
    playToResults(machine, session, { dt: DT, label, drive: () => pilot() });
    const completed = checkResults(first, setup, TimeTrialOutcome.ROUTE_COMPLETED, label);

    // Repetir (RF-057): la misma ruta y el mismo coche en una partida igual a una nueva, que se agota a 30 FPS.
    const repeatLabel = `${label}, repetida`;
    machine.repeatRace();
    assert.deepEqual(session.confirmedSetup, setup, repeatLabel);
    assert.notEqual(session.race, first, repeatLabel);
    assert.deepStrictEqual(session.race, nthTrial(seed, [setup, setup]), `${repeatLabel}: igual que una nueva`);
    const repeated = session.race;
    const repeatedPilot = playerPilot(repeated, seed, REPEAT_DT);
    const bonuses = playToResults(machine, session, {
      dt: REPEAT_DT,
      label: repeatLabel,
      drive: (trial) => (trial.player.progress.checkpointIndex >= 1 ? NONE : repeatedPilot()),
    });
    const timeUp = checkResults(repeated, setup, TimeTrialOutcome.TIME_UP, repeatLabel);
    // El tiempo total de «Tiempo agotado» es el tiempo inicial más lo que sumaron los checkpoints (RN-09).
    const { initialTime } = routeTimes(CONFIG.timeTrial, setup.routeId);
    const expectedTotal = initialTime + bonuses.reduce((sum, bonus) => sum + bonus, 0);
    assert.ok(Math.abs(repeated.timer.elapsed - expectedTotal) < 1e-6, `${repeatLabel}: ${repeated.timer.elapsed} frente a ${expectedTotal}`);

    // Elegir otra partida (RF-058): a la selección sin partida, con lo elegido marcado, y la siguiente sale nueva.
    // Tras la última combinación se elige una carrera del modo Circuito: también se cambia de modo sin recargar.
    const other = seed + 1 < all.length ? all[seed + 1].setup : defaultRaceSetup(CONFIG);
    assert.equal(machine.chooseAnotherRace(), GameState.SELECCION, label);
    assert.equal(session.race, null, label);
    assert.equal(session.confirmedSetup, null, label);
    assert.equal(session.selectionStep, SelectionStep.MODE, label);
    assert.deepEqual(session.pendingSetup, setup, `${label}: conserva lo elegido`);
    confirmSetup(session, other);
    assert.equal(machine.state, GameState.PARRILLA, label);
    assert.deepEqual(session.confirmedSetup, other, label);
    assert.deepStrictEqual(session.race, nthTrial(seed, [setup, setup, other]), `${label}: la otra partida es nueva`);
    session.dispose();

    t.diagnostic(
      `completada con ${completed.remaining.toFixed(1)} s de sobra y ${completed.accidents} accidente(s); ` +
        `agotada con ${timeUp.sections} tramo(s) y ${timeUp.accidents} accidente(s)`,
    );
  });
}
