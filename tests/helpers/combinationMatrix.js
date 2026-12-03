// Matriz de las 64 combinaciones de coche, circuito y vueltas (CA-10, RF-002, RF-004, RF-006, RF-007, RF-057,
// RF-058, RN-01, RN-02, RN-03). No es una prueba (no termina en `.test.js`): la registran los ficheros
// `tests/combinationMatrixCar<N>.test.js`, uno por modelo de coche, para que cada uno dure poco y, con varios
// núcleos, se ejecuten en paralelo.
//
// Cada combinación se juega con la sesión real y la configuración real (diez participantes, colisiones,
// destrucción y reaparición, puntuación y estimaciones), desde la selección hasta los resultados. Desde ellos
// se repite (RF-057), la repetición se juega también hasta los resultados y desde ahí se elige otra carrera
// (RF-058). El jugador lo conduce un piloto IA (`playerPilot.js`); la jugabilidad con teclado queda para la
// verificación manual.
//
// Pasos de tiempo: la primera carrera va a 60 FPS (el objetivo, `DT`) y la repetida al paso más largo que
// admite la lógica (`carPerformance.maxStep`, lo que pasa cuando el juego va a 30 FPS o menos). Así se prueban
// las dos salidas de los resultados en todas las combinaciones sin duplicar la duración de `npm test`.
//
// Azar con semilla: la semilla de cada combinación es su índice (0..63), así un fallo se repite por separado.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../../src/config/config.js';
import { carModels } from '../../src/logic/carModels.js';
import { GameState, GameStateMachine } from '../../src/logic/gameState.js';
import { GameMode } from '../../src/logic/gameMode.js';
import { lapOptions } from '../../src/logic/lapOptions.js';
import { raceTimeOf } from '../../src/logic/race.js';
import { buildRaceResults, resultsTexts } from '../../src/logic/raceResults.js';
import { RaceSession, SelectionStep } from '../../src/logic/raceSession.js';
import { createRaceFromSetup } from '../../src/logic/raceSetup.js';
import { createSeededRandom } from '../../src/logic/random.js';
import { trackDefinitions } from '../../src/logic/trackCatalog.js';
import { DT } from './accidents.js';
import { playerPilot } from './playerPilot.js';

/** Ficheros en que se reparte la matriz: uno por modelo de coche (el contenido fijo son cuatro). */
export const MATRIX_PARTS = 4;

// Tiempo de carrera simulado a partir del cual se da la combinación por atascada.
const MAX_RACE_SECONDS = 1800;
const REPEAT_DT = CONFIG.carPerformance.maxStep;

/** Las 64 combinaciones en orden (coche, circuito, vueltas), cada una con su semilla. */
export function combinations(config = CONFIG) {
  const list = [];
  for (const model of carModels(config)) {
    for (const definition of trackDefinitions(config)) {
      for (const laps of lapOptions(config)) {
        const setup = Object.freeze({ mode: GameMode.CIRCUITO, carModelId: model.id, trackId: definition.id, laps });
        list.push(Object.freeze({ seed: list.length, setup }));
      }
    }
  }
  return list;
}

function labelOf({ seed, setup }) {
  return `${setup.carModelId} en ${setup.trackId} a ${setup.laps} vuelta(s) (semilla ${seed})`;
}

/** Recorre la selección completa: modo Circuito, coche, circuito con vueltas, resumen y confirmación. */
function confirmSetup(session, { mode, carModelId, trackId, laps }) {
  assert.equal(session.selectionStep, SelectionStep.MODE);
  session.selectMode(mode);
  session.confirmSelection();
  session.selectCarModel(carModelId);
  session.confirmSelection();
  session.selectTrack(trackId);
  session.selectLaps(laps);
  session.confirmSelection();
  assert.equal(session.selectionStep, SelectionStep.SUMMARY);
  session.confirmSelection();
}

/** La carrera que la fuente con `seed` da en la n-ésima creación (una por configuración de `setups`). */
function nthRace(seed, setups) {
  const random = createSeededRandom(seed);
  let race = null;
  for (const setup of setups) race = createRaceFromSetup(CONFIG, setup, random);
  return race;
}

/**
 * Un paso de la carrera no puede sumar una vuelta sin haber cruzado en orden todos los checkpoints (RN-01):
 * en cada paso se cruza como mucho el checkpoint siguiente, la vuelta solo sube de una en una al tener todos
 * y el progreso nunca baja. Vale para los diez participantes.
 */
function checkProgressStep(race, previous, label) {
  const checkpointCount = race.track.checkpoints.length;
  for (const participant of race.participants) {
    const before = previous.get(participant.id);
    const now = participant.progress;
    const who = `${label}: ${participant.name}`;
    let reached = now.checkpointIndex;
    if (now.laps !== before.laps) {
      assert.equal(now.laps, before.laps + 1, `${who} suma las vueltas de una en una`);
      assert.equal(now.checkpointIndex, 0, `${who} empieza la vuelta sin checkpoints`);
      reached = checkpointCount; // la vuelta solo cuenta con todos los checkpoints cruzados
    }
    assert.ok(reached - before.checkpointIndex === 0 || reached - before.checkpointIndex === 1, `${who} cruza los checkpoints en orden`);
    assert.ok(now.progress >= before.progress, `${who} no pierde progreso`);
    assert.ok(now.laps <= race.totalLaps, `${who} no pasa del total de vueltas`);
    previous.set(participant.id, now);
  }
}

/** Juega la carrera de la sesión desde la parrilla hasta los resultados y devuelve las vueltas del jugador. */
function playToResults(machine, session, { seed, dt, label }) {
  const { race } = session;
  assert.equal(machine.state, GameState.PARRILLA, label);
  const drive = playerPilot(race, seed, dt);
  const previous = new Map(race.participants.map((participant) => [participant.id, participant.progress]));
  const playerLaps = [];
  const maxSteps = Math.ceil(MAX_RACE_SECONDS / dt);
  for (let steps = 0; machine.state !== GameState.RESULTADOS; steps++) {
    assert.ok(steps < maxSteps, `${label} no termina`);
    const before = race.player.progress.laps;
    session.step(dt, { [race.player.id]: race.clock.raceTime > 0 ? drive() : {} });
    checkProgressStep(race, previous, label);
    if (race.player.progress.laps !== before) playerLaps.push(race.player.progress.laps);
  }
  assert.equal(session.race, race, `${label}: la carrera no cambia hasta los resultados`);
  return playerLaps;
}

/**
 * La carrera usa la configuración confirmada (RF-007), el jugador completa exactamente las vueltas elegidas y
 * los resultados tienen a los diez, cada uno una vez, con puesto, nombre, tiempo real o «estimado» y puntos
 * (RN-02, RN-03, RN-05, RN-06). Devuelve cuántas destrucciones y tiempos estimados hubo.
 */
function checkFinishedRace(race, setup, playerLaps, label) {
  assert.equal(race.player.carModelId, setup.carModelId, label);
  assert.equal(race.track.id, setup.trackId, label);
  assert.equal(race.totalLaps, setup.laps, label);
  assert.deepEqual(playerLaps, Array.from({ length: setup.laps }, (_, i) => i + 1), `${label}: una vuelta válida cada vez`);
  assert.equal(race.player.progress.laps, setup.laps, label);
  assert.ok(race.player.finished && raceTimeOf(race, race.player) > 0, label);
  assert.equal(race.participants.length, CONFIG.race.maxParticipants, `${label}: los diez siguen en la carrera`);
  for (const participant of race.participants) {
    assert.equal(participant.finished, participant.progress.laps === setup.laps, `${label}: ${participant.name} termina al completar las vueltas`);
    if (!participant.isPlayer) assert.ok(participant.progress.progress > 0, `${label}: ${participant.name} ha avanzado`);
  }

  const results = buildRaceResults(race);
  const rows = results.classification;
  assert.equal(rows.length, race.participants.length, `${label}: diez entradas`);
  assert.deepEqual(new Set(rows.map((row) => row.id)), new Set(race.participants.map((participant) => participant.id)), `${label}: entradas únicas`);
  assert.deepEqual(rows.map((row) => row.position), rows.map((_, i) => i + 1), `${label}: puestos del 1 al 10`);
  const byId = new Map(race.participants.map((participant) => [participant.id, participant]));
  let previousTime = 0;
  for (const row of rows) {
    const participant = byId.get(row.id);
    const who = `${label}: ${row.name}`;
    assert.ok(row.name && row.name === participant.name, who);
    assert.ok(Number.isFinite(row.time) && row.time >= previousTime, `${who}: tiempos en orden de llegada`);
    previousTime = row.time;
    assert.ok(Number.isFinite(row.points), `${who}: puntos`);
    if (row.estimated) {
      // Sin llegada real cuando terminó el jugador: tiempo proyectado posterior al suyo (RN-05).
      assert.ok(row.time > results.player.finishTime, `${who}: el estimado llega después del jugador`);
    } else {
      // Los tiempos reales no se sobrescriben (RF-027), y la puntuación de quien llegó está cerrada.
      assert.equal(row.time, participant.finishTime, `${who}: tiempo real`);
      assert.equal(row.points, participant.score.points, `${who}: puntos cerrados`);
    }
  }
  const playerRow = rows.find((row) => row.isPlayer);
  assert.equal(playerRow.estimated, false, `${label}: el jugador tiene tiempo real`);
  assert.equal(results.player.position, playerRow.position, label);
  assert.equal(results.player.total, rows.length, label);
  assert.equal(results.winner.id, rows[0].id, `${label}: el ganador encabeza la clasificación`);
  assert.equal(rows[0].estimated, false, `${label}: el ganador tiene tiempo real`);
  const { score } = results;
  assert.equal(score.points, score.positionPoints + score.overtakeBonus + score.fastLapBonus - score.accidentPenalty, `${label}: fórmula de RN-06`);

  const texts = resultsTexts(results, CONFIG.ui.results);
  const { estimatedLabel, provisionalLabel } = CONFIG.ui.results.classification;
  for (const [i, row] of texts.classification.entries()) {
    assert.ok(row.name && row.timeText && row.positionText === String(rows[i].position), `${label}: fila ${i + 1}`);
    assert.equal(row.estimatedText, rows[i].estimated ? estimatedLabel : '', `${label}: fila ${i + 1}, «estimado»`);
    assert.equal(row.provisionalText, rows[i].estimated ? provisionalLabel : '', `${label}: fila ${i + 1}, «provisional»`);
    assert.equal(row.pointsText, String(rows[i].points), `${label}: fila ${i + 1}, puntos`);
  }
  return {
    accidents: race.participants.reduce((sum, participant) => sum + participant.score.accidents, 0),
    estimated: rows.filter((row) => row.estimated).length,
  };
}

/**
 * Registra una prueba por combinación del modelo de coche `modelIndex` (16: cuatro circuitos por cuatro
 * distancias).
 */
export function registerCombinationTests(modelIndex) {
  const all = combinations();
  const models = carModels(CONFIG);

  test(`la matriz se reparte en ${MATRIX_PARTS} ficheros, uno por modelo de coche`, () => {
    assert.equal(models.length, MATRIX_PARTS);
    assert.equal(all.length, 64);
    assert.equal(new Set(all.map(({ setup }) => JSON.stringify(setup))).size, 64, 'sin combinaciones repetidas');
  });

  const own = all.filter(({ setup }) => setup.carModelId === models[modelIndex].id);
  for (const combination of own) {
    const { seed, setup } = combination;
    const label = labelOf(combination);
    test(`CA-10: ${label} se juega hasta los resultados, se repite y se elige otra`, (t) => {
      const machine = new GameStateMachine();
      const session = new RaceSession(machine, CONFIG, { random: createSeededRandom(seed) });
      machine.openSelection();
      confirmSetup(session, setup);
      assert.deepEqual(session.confirmedSetup, setup, label);
      assert.deepStrictEqual(session.race, nthRace(seed, [setup]), `${label}: la carrera sale de la configuración confirmada`);
      const first = session.race;
      const firstStats = checkFinishedRace(first, setup, playToResults(machine, session, { seed, dt: DT, label }), label);

      // Repetir (RF-057): la misma configuración en una carrera igual a una nueva, sin nada de la anterior.
      const repeatLabel = `${label}, repetida`;
      machine.repeatRace();
      assert.deepEqual(session.confirmedSetup, setup, repeatLabel);
      assert.notEqual(session.race, first, repeatLabel);
      assert.deepStrictEqual(session.race, nthRace(seed, [setup, setup]), `${repeatLabel}: igual que una nueva`);
      const repeated = session.race;
      const repeatStats = checkFinishedRace(repeated, setup, playToResults(machine, session, { seed, dt: REPEAT_DT, label: repeatLabel }), repeatLabel);

      // Elegir otra carrera (RF-058): a la selección sin carrera, con lo elegido marcado, y la siguiente
      // combinación sale igual que una nueva. Esa combinación se juega en su propia prueba.
      const other = all[(seed + 1) % all.length].setup;
      assert.equal(machine.chooseAnotherRace(), GameState.SELECCION, label);
      assert.equal(session.race, null, label);
      assert.equal(session.confirmedSetup, null, label);
      assert.equal(session.selectionStep, SelectionStep.MODE, label);
      assert.deepEqual(session.pendingSetup, setup, `${label}: conserva lo elegido`);
      confirmSetup(session, other);
      assert.equal(machine.state, GameState.PARRILLA, label);
      assert.deepEqual(session.confirmedSetup, other, label);
      assert.deepStrictEqual(session.race, nthRace(seed, [setup, setup, other]), `${label}: la otra carrera es nueva`);
      session.dispose();

      t.diagnostic(`destrucciones ${firstStats.accidents} + ${repeatStats.accidents}, estimados ${firstStats.estimated} + ${repeatStats.estimated}`);
    });
  }
}
