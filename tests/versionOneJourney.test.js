// Criterio de entrega de E8 (versión 1.0), de extremo a extremo y con semilla fija: los recorridos principales del
// juego encadenados en una misma sesión, sin navegador y sin que quede nada de la carrera anterior en ningún paso.
// Carrera completa (CA-01), pausa con coches destruidos (CA-06, CA-04, CA-05), reinicio, abandono al menú, otra
// carrera en otro circuito con un rival ganador (CA-07) y resultados con estimaciones (CA-08), y vuelta al menú
// (RF-008, RF-026, RF-054, RF-055, RF-057, RF-058, RN-01 a RN-05, RNF-04). Sesión, menús, resultados, sonido y escena
// reales, con un DOM, un audio y un renderizador falsos (`tests/helpers/connectedGame.js`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config/config.js';
import { GameState } from '../src/logic/gameState.js';
import { ParticipantStatus } from '../src/logic/race.js';
import { GO_SIGNAL, countdownSignal } from '../src/logic/raceClock.js';
import { crashable, crashIntoRocks, DT } from './helpers/accidents.js';
import { GameMode } from '../src/logic/gameMode.js';
import { openGame } from './helpers/connectedGame.js';
import { findByClass, withFakeDocument, withFakeWindow } from './helpers/fakeDocument.js';

const SEED = 3;
const RESULTS = CONFIG.ui.results;
const PAUSE = CONFIG.ui.pause;
const { EN_CARRERA, DESTRUIDO } = ParticipantStatus;
const FIRST = Object.freeze({ mode: GameMode.CIRCUITO, carModelId: CONFIG.cars.models[1].id, trackId: 'ribera', laps: 1 });
// Con semilla fija, en este circuito y con tres vueltas un rival gana antes que el jugador y otros siguen en pista cuando
// él acaba (CA-07 y CA-08 en la misma carrera); `checkResults` lo comprueba.
const SECOND = Object.freeze({ mode: GameMode.CIRCUITO, carModelId: CONFIG.cars.models[3].id, trackId: 'llanura', laps: 3 });
const CRASH_AT = 1.5; // s de carrera en que se estrellan los coches
const NO_GPU = Object.freeze({ geometries: 0, materials: 0, textures: 0, instancedMeshes: 0 });

/** Elementos que dibuja ahora cada clase del efecto de destrucción. */
const effectCounts = (scene) => scene.getObjectByName('destruction').children.map((mesh) => mesh.count);

/** Una carrera nueva: todo a cero y ninguna pieza de la anterior (RF-057, RN-01, RN-03, RN-06). */
function assertNothingFromBefore(race, previous) {
  assert.equal(race.winner, null, 'sin ganador');
  assert.equal(race.finalClassification, null, 'sin clasificación final');
  assert.equal(race.clock.raceTime, 0, 'cronómetro a cero');
  assert.equal(race.hits.length, 0, 'sin golpes');
  assert.equal(race.participants.length, 10);
  assert.deepEqual(race.standings, race.participants.map((p) => p.id), 'clasificación en orden de parrilla');
  for (const participant of race.participants) {
    assert.equal(participant.status, ParticipantStatus.PARRILLA, `${participant.id} en la parrilla`);
    assert.equal(participant.finished, false);
    assert.equal(participant.finishTime, null);
    assert.equal(participant.wreck, null, `${participant.id} sin bloqueo`);
    assert.equal(participant.protection, null, `${participant.id} sin protección`);
    assert.equal(participant.progress.laps, 0);
    assert.equal(participant.progress.checkpointIndex, 0);
    assert.equal(participant.score.positionPoints, 0, `${participant.id} sin puntos`);
    assert.equal(participant.score.accidents, 0, `${participant.id} sin accidentes`);
  }
  if (previous === null) return;
  assert.notEqual(race, previous, 'una carrera distinta');
  const old = new Set([...previous.participants, ...Object.values(previous.drivers)]);
  for (const participant of race.participants) assert.ok(!old.has(participant), 'ningún participante de la anterior');
  for (const driver of Object.values(race.drivers)) assert.ok(!old.has(driver), 'ningún piloto de la anterior');
}

/** El juego conectado, con un gancho por fotograma que cambia según el tramo del recorrido. */
function playJourney(run) {
  withFakeWindow(() =>
    withFakeDocument((container) => {
      const watch = { onFrame: () => {} };
      const game = openGame(container, { seed: SEED, onFrame: () => watch.onFrame() });
      game.watch = watch;
      run(game);
    }),
  );
}

test('recorrido completo de la versión 1.0: carrera, pausa con destrucciones, reinicio, abandono, rival ganador, resultados y menú, sin arrastrar nada', () => {
  playJourney((game) => {
    const { machine, session, click } = game;
    let previous = null;
    const startedRaces = [];
    const resultsHidden = () => findByClass(game.container, 'results').every((screen) => screen.hidden);
    /** Una carrera acaba de crearse: se comprueba que está limpia y que sus recursos son solo los suyos. */
    const checkFresh = (label) => {
      const { race } = session;
      assertNothingFromBefore(race, previous);
      startedRaces.push(race);
      previous = race;
      assert.equal(game.context.live.length, 1, `${label}: ningún sonido de la anterior, solo el volumen general`);
      game.step();
      assert.deepEqual(effectCounts(game.scene), [0, 0, 0], `${label}: sin efecto de destrucción`);
      assert.ok(resultsHidden(), `${label}: sin pantalla de resultados`);
    };

    // Menú, sin nada.
    game.expectNoRace(GameState.MENU);
    game.step();
    const atMenu = game.footprint();

    // 1. CA-01: carrera de una vuelta completa, con la cuenta atrás, los checkpoints en orden y los resultados.
    click('menu__start', CONFIG.ui.menu.startLabel);
    game.startFromSelection(11, FIRST);
    checkFresh('carrera 1');
    const signals = [];
    const gates = [];
    game.watch.onFrame = () => {
      const { race } = session;
      const signal = countdownSignal(race.clock, CONFIG.race.countdown);
      if (signal !== null && signals.at(-1) !== signal) signals.push(signal);
      const { laps, checkpointIndex } = race.player.progress;
      gates.push(laps * (race.track.checkpoints.length + 1) + checkpointIndex);
    };
    game.finish();
    game.watch.onFrame = () => {};
    assert.deepEqual(signals, [3, 2, 1, GO_SIGNAL], 'se ve 3, 2, 1 y la salida');
    assert.ok(gates.every((gate, index) => index === 0 || gate >= gates[index - 1]), 'los checkpoints solo avanzan');
    assert.equal(session.race.player.progress.laps, 1, 'una vuelta válida completa');
    assert.equal(session.race.player.finished, true);
    assert.equal(session.race.player.progress.checkpointIndex, 0);
    assert.equal(gates.at(-1) - gates[0] >= session.race.track.checkpoints.length, true, 'cruza todos los checkpoints');
    game.checkResults();
    const firstResults = structuredClone(session.race.finalClassification);

    // «Repetir»: carrera nueva con la misma configuración.
    game.expectNewRace(12, FIRST, () => click('results__button', RESULTS.repeatLabel));
    checkFresh('carrera 2 (repetida)');
    assert.deepEqual(firstResults, structuredClone(startedRaces[0].finalClassification), 'los resultados anteriores no cambian');

    // 2. CA-06, CA-04 y CA-05: el jugador y un rival se destruyen y se pausa con los dos destruidos.
    const driver = game.pilot();
    game.stepUntil(() => machine.state === GameState.EN_CARRERA);
    const { race } = session;
    const rival = () => race.participants.find((p) => p !== race.player && crashable(race, p));
    game.stepUntil(() => race.clock.raceTime >= CRASH_AT && crashable(race, race.player) && rival(), driver);
    const crashed = [race.player, rival()];
    crashIntoRocks(race, crashed, () => game.step(driver()));
    for (let i = 0; i < 30; i++) game.step(driver());
    assert.ok(crashed.every((p) => p.status === DESTRUIDO), 'los dos siguen destruidos');
    assert.ok(effectCounts(game.scene).some((count) => count > 0), 'se ve el efecto de destrucción');
    assert.ok(game.context.playing.some((node) => node.kind === 'noise'), 'suena la explosión');

    game.pressPause();
    assert.equal(machine.state, GameState.PAUSA);
    const frozen = structuredClone(race.participants);
    const frozenEffect = effectCounts(game.scene);
    const { raceTime } = race.clock;
    const timeLeft = crashed.map((p) => p.wreck.timeLeft);
    assert.ok(timeLeft.every((left) => left > 0 && left < CONFIG.destruction.lockDuration));
    for (let i = 0; i < 10 * 60; i++) game.step(); // diez segundos de pared en pausa
    assert.deepEqual(race.participants, frozen, 'con la pausa no cambia nada, tampoco el bloqueo ni los puntos');
    assert.deepEqual(effectCounts(game.scene), frozenEffect);
    assert.equal(race.clock.raceTime, raceTime);
    click('pause__button', PAUSE.resumeLabel);
    assert.equal(machine.state, GameState.EN_CARRERA);

    // Reanudar: el bloqueo sigue donde estaba, sin saltos, y reaparecen conservando su progreso.
    const progressBefore = crashed.map((p) => structuredClone(p.progress));
    let resumedSteps = 0;
    game.stepUntil(() => crashed.every((p) => p.status === EN_CARRERA), () => {
      resumedSteps++;
      return driver();
    });
    const expected = Math.max(...timeLeft) / DT;
    assert.ok(Math.abs(resumedSteps - expected) <= 2, `reaparecen tras ${resumedSteps} pasos, esperados ${expected.toFixed(1)}`);
    crashed.forEach((p, index) => {
      assert.ok(p.progress.laps >= progressBefore[index].laps, `${p.id} conserva sus vueltas`);
      assert.ok(p.progress.progress >= progressBefore[index].progress - 1e-6, `${p.id} no pierde progreso`);
      assert.ok(p.protection !== null, `${p.id} con protección tras reaparecer`);
    });
    assert.equal(new Set(race.participants.map((p) => p.id)).size, 10);
    assert.deepEqual(effectCounts(game.scene), [0, 0, 0], 'sin efecto tras reaparecer');

    // 3. Reinicio desde la pausa, con un coche destruido en ese momento.
    game.stepUntil(() => crashable(race, race.player), driver);
    crashIntoRocks(race, [race.player], () => game.step(driver()));
    game.pressPause();
    assert.equal(race.player.status, DESTRUIDO);
    game.expectNewRace(13, FIRST, () => click('pause__button', PAUSE.restartLabel));
    checkFresh('carrera 3 (reiniciada)');
    assert.notEqual(session.race, race, 'la carrera reiniciada es otra, no la anterior');
    game.drive(3);

    // 4. Abandono al menú: sin carrera, sin resultados y sin nada vivo.
    game.pressPause();
    click('pause__button', PAUSE.abandonLabel);
    game.expectNoRace(GameState.MENU);
    game.step();
    // Los elementos de la tabla de resultados se reutilizan: tras los primeros resultados ya no crecen.
    const afterAbandon = game.footprint();
    assert.deepEqual({ ...afterAbandon, elements: 0 }, { ...atMenu, elements: 0 }, 'el menú queda como al empezar');
    assert.deepEqual(afterAbandon.gpu, NO_GPU);
    previous = null;

    // 5. Otra carrera en otro circuito (la selección parte de las opciones por defecto).
    click('menu__start', CONFIG.ui.menu.startLabel);
    game.startFromSelection(14, SECOND);
    checkFresh('carrera 4 (otro circuito)');
    assert.equal(session.confirmedSetup.trackId, SECOND.trackId);

    // CA-07: un rival gana antes que el jugador, que sigue corriendo hasta terminar.
    const second = session.race;
    const toFinish = game.pilot();
    game.stepUntil(() => second.winner !== null, toFinish);
    const { winner } = second;
    assert.equal(winner.isPlayer, false, 'gana un rival');
    assert.equal(machine.state, GameState.EN_CARRERA, 'el jugador sigue en carrera');
    assert.equal(second.player.finished, false);
    assert.equal(second.standings[0], winner.id);
    assert.ok(resultsHidden(), 'sin resultados mientras corre');
    const rivalTime = second.clock.raceTime;
    for (let i = 0; i < 60; i++) game.step(toFinish());
    assert.ok(second.clock.raceTime > rivalTime, 'el cronómetro del jugador sigue');
    assert.equal(second.winner, winner, 'el ganador no cambia');

    // CA-08: el jugador acaba con rivales en pista; los reales conservan su tiempo y el resto es «estimado».
    game.stepUntil(() => machine.state === GameState.RESULTADOS, toFinish);
    const arrivals = second.participants.filter((p) => p.finished && !p.isPlayer);
    assert.ok(arrivals.length >= 1 && arrivals.some((p) => p.id === winner.id));
    const realTimes = new Map(arrivals.map((p) => [p.id, p.finishTime]));
    game.checkResults();
    const table = second.finalClassification;
    assert.equal(table[0].id, winner.id, 'el ganador encabeza la clasificación');
    for (const row of table) {
      const car = second.participants.find((p) => p.id === row.id);
      assert.equal(row.estimated, !car.finished, `${row.id}: real o estimado según haya llegado`);
      if (realTimes.has(row.id)) assert.equal(row.time, realTimes.get(row.id), `${row.id}: tiempo real intacto`);
    }
    const snapshot = structuredClone(table);
    for (let i = 0; i < 600; i++) game.step(); // la simulación sigue en los resultados
    assert.deepEqual(second.finalClassification, snapshot, 'los resultados no se sobrescriben');
    for (const [id, time] of realTimes) {
      assert.equal(second.participants.find((p) => p.id === id).finishTime, time);
    }
    assert.ok(findByClass(game.container, 'results__row--estimated').length > 0);

    // 6. «Elegir otra carrera»: de los resultados a la selección, sin carrera, y otra carrera completa.
    click('results__button', RESULTS.newRaceLabel);
    game.expectNoRace(GameState.SELECCION);
    assert.deepEqual(session.pendingSetup, SECOND);
    game.startFromSelection(15, FIRST);
    checkFresh('carrera 5 (otra carrera)');
    game.drive(2);
    game.finish();
    game.checkResults();
    assert.equal(startedRaces.at(-1).winner.id, session.race.winner.id);

    // 7. Vuelta al menú desde los resultados: como al principio, sin nada de ninguna carrera.
    click('results__button', RESULTS.menuLabel);
    game.expectNoRace(GameState.MENU);
    game.step();
    assert.deepEqual(game.footprint(), afterAbandon, 'tras todo el recorrido, el menú es el de antes: nada acumulado');
    assert.ok(resultsHidden(), 'sin pantalla de resultados');
  });
});
