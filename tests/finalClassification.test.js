// Clasificación de los diez al terminar el jugador, con tiempos reales y estimados (RF-054, RF-055, RF-056,
// RF-027, RN-02, RN-05, CA-08).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { CONFIG } from '../src/config/config.js';
import { buildFinalClassification, createPace, estimateFinishTime, stepPace } from '../src/logic/estimation.js';
import { GameState, GameStateMachine } from '../src/logic/gameState.js';
import { ParticipantStatus } from '../src/logic/race.js';
import { formatRaceTime } from '../src/logic/raceClock.js';
import { buildRaceResults, resultsTexts } from '../src/logic/raceResults.js';
import { RaceSession } from '../src/logic/raceSession.js';
import { createSeededRandom } from '../src/logic/random.js';
import { ResultsScreen } from '../src/ui/resultsScreen.js';
import { DT, NONE, openRace, place, step, wreck } from './helpers/accidents.js';
import { findByClass, withFakeDocument } from './helpers/fakeDocument.js';
import { playerPilot } from './helpers/playerPilot.js';

const PARAMS = CONFIG.estimation;
const RESULTS = CONFIG.ui.results;
const LABEL = RESULTS.classification.estimatedLabel;
const MAX_STEPS = 60 * 900;

/** Ritmo tras avanzar `seconds` segundos a `speed` m/s, partiendo de `pace`. */
function advance(pace, speed, seconds, params = PARAMS) {
  let current = pace;
  for (let i = 0; i < Math.round(seconds / DT); i++) {
    current = stepPace(current, current.progress + speed * DT, DT, params);
  }
  return current;
}

/** Participante mínimo para clasificar: `speed` es su ritmo reciente. */
const entry = (id, gridIndex, { progress = 0, speed = 20, finishTime = null } = {}) => ({
  id,
  name: id,
  isPlayer: id === 'player',
  gridIndex,
  finished: finishTime !== null,
  finishTime,
  progress: { progress },
  pace: { speed },
});

const fakeRace = (participants, raceTime = 100) => ({
  participants,
  totalLaps: 2,
  track: { length: 1000 },
  clock: { raceTime },
});

/** Carrera de la sesión real, con azar con semilla, hasta que termina el jugador. */
function finishedSession({ seed = 1, trackId = 'ribera', laps = 3 } = {}) {
  const machine = new GameStateMachine();
  const session = new RaceSession(machine, CONFIG, { random: createSeededRandom(seed) });
  machine.openSelection();
  session.selectTrack(trackId);
  session.selectLaps(laps);
  machine.startRace();
  const { race } = session;
  const drive = playerPilot(race, seed, DT);
  for (let i = 0; i < MAX_STEPS && machine.state !== GameState.RESULTADOS; i++) {
    assert.equal(race.finalClassification, null, 'no hay clasificación final antes de que termine el jugador');
    session.step(DT, { player: drive() });
  }
  assert.equal(machine.state, GameState.RESULTADOS);
  return { machine, session, race };
}

test('un ritmo constante se mide tal cual y la estimación es el cronómetro más distancia restante / ritmo (RN-05)', () => {
  const pace = advance(createPace(-12), 25, 30);
  assert.ok(Math.abs(pace.speed - 25) < 1e-6, `ritmo ${pace.speed}`);
  const time = estimateFinishTime({ remaining: 500, speed: pace.speed, raceTime: 40 }, PARAMS);
  assert.ok(Math.abs(time - (40 + 500 / 25)) < 1e-6, `tiempo ${time}`);
});

test('el ritmo es reciente y suavizado: sigue a un cambio de velocidad poco a poco, según la configuración', () => {
  const steady = advance(createPace(0), 30, 30);
  const slowed = advance(steady, 10, PARAMS.smoothingTime);
  assert.ok(slowed.speed < 30 - 5 && slowed.speed > 10 + 5, `intermedio: ${slowed.speed}`);
  assert.ok(Math.abs(advance(steady, 10, 10 * PARAMS.smoothingTime).speed - 10) < 0.1, 'al final olvida lo antiguo');
  const quicker = advance(steady, 10, PARAMS.smoothingTime, { ...PARAMS, smoothingTime: 1 });
  assert.ok(quicker.speed < slowed.speed, 'la constante sale de los parámetros');
  assert.equal(stepPace(steady, steady.progress, 0, PARAMS), steady, 'sin tiempo simulado (pausa) no cambia');
});

test('el ritmo se acota entre el mínimo y el máximo de la configuración, también parado (RN-05)', () => {
  const state = { remaining: 900, raceTime: 50 };
  const at = (speed, params = PARAMS) => estimateFinishTime({ ...state, speed }, params);
  assert.equal(at(0), 50 + 900 / PARAMS.minPace);
  assert.equal(at(PARAMS.minPace / 4), at(0));
  assert.equal(at(1e6), 50 + 900 / PARAMS.maxPace);
  assert.equal(at(0, { ...PARAMS, minPace: 3 }), 350);
  assert.equal(at(1e6, { ...PARAMS, maxPace: 90 }), 60);
});

test('la estimación siempre supera al cronómetro, aunque no quede distancia o el ritmo sea máximo', () => {
  for (const remaining of [0, -1, 0.001]) {
    const time = estimateFinishTime({ remaining, speed: 1e6, raceTime: 83.456 }, PARAMS);
    assert.ok(time > 83.456);
    assert.notEqual(formatRaceTime(time), formatRaceTime(83.456), 'también en lo que se ve');
  }
});

test('orden: los llegados por instante real delante y después los estimados por tiempo proyectado (RN-02, RN-05)', () => {
  const rows = buildFinalClassification(
    fakeRace([
      entry('far-but-fast', 0, { progress: 1000, speed: 40 }), // 100 + 1000 / 40 = 125
      entry('player', 1, { finishTime: 100 }),
      entry('near-but-slow', 2, { progress: 1500, speed: 10 }), // 100 + 500 / 10 = 150
      entry('first', 3, { finishTime: 90 }),
    ]),
    PARAMS,
  );
  assert.deepEqual(
    rows.map((row) => [row.position, row.id, row.estimated, row.time]),
    [
      [1, 'first', false, 90],
      [2, 'player', false, 100],
      [3, 'far-but-fast', true, 125],
      [4, 'near-but-slow', true, 150],
    ],
  );
});

test('empate entre estimados: más progreso válido y, si también empatan, hueco de parrilla; no depende del orden de entrada', () => {
  const participants = [
    entry('behind', 0, { progress: 1000, speed: 20 }), // 100 + 1000 / 20 = 150
    entry('ahead', 3, { progress: 1500, speed: 10 }), // 100 + 500 / 10 = 150
    entry('twin-back', 2, { progress: 500, speed: 20 }),
    entry('twin-front', 1, { progress: 500, speed: 20 }),
  ];
  const expected = ['ahead', 'behind', 'twin-front', 'twin-back'];
  for (const list of [participants, [...participants].reverse()]) {
    assert.deepEqual(buildFinalClassification(fakeRace(list), PARAMS).map((row) => row.id), expected);
  }
});

test('un rival destruido o detenido al cerrar tiene una estimación finita y dentro de los límites', () => {
  const race = openRace('llanura', CONFIG, 1);
  const { player } = race;
  const [wrecked, stopped] = race.participants.filter((participant) => !participant.isPlayer);
  const goal = race.track.length;
  place(race, wrecked, goal * 0.3);
  place(race, stopped, goal * 0.4);
  // Colocarlos a mano no es avanzar: su ritmo parte de donde están.
  for (const participant of [wrecked, stopped]) participant.pace = createPace(participant.progress.progress);
  wreck(wrecked);
  // El jugador cruza la meta con el último checkpoint ya pasado.
  place(race, player, goal - 1, { speed: 30 });
  for (let i = 0; i < 60 && !player.finished; i++) step(race, { player: { ...NONE, accelerate: true } });
  assert.equal(player.finished, true);
  assert.equal(wrecked.status, ParticipantStatus.DESTRUIDO);

  const now = race.clock.raceTime;
  for (const participant of [wrecked, stopped]) {
    const row = race.finalClassification.find((candidate) => candidate.id === participant.id);
    const remaining = goal - participant.progress.progress;
    assert.equal(row.estimated, true);
    assert.ok(Number.isFinite(row.time));
    assert.ok(row.time >= now + remaining / PARAMS.maxPace - 1e-9);
    assert.ok(row.time <= now + remaining / PARAMS.minPace + 1e-9);
    assert.equal(row.time, now + remaining / PARAMS.minPace, 'sin avanzar, se proyecta con el ritmo mínimo');
  }
});

test('CA-08: el jugador acaba con rivales en pista; los llegados mantienen su tiempo real y el resto va como «estimado»', () => {
  const { race, session, machine } = finishedSession();
  const results = buildRaceResults(race);
  const rows = results.classification;
  const real = rows.filter((row) => !row.estimated);
  const estimated = rows.filter((row) => row.estimated);
  assert.ok(real.length >= 2, 'algún rival ha llegado antes que el jugador');
  assert.ok(estimated.length >= 1, 'algún rival sigue en pista');
  assert.equal(rows.length, 10);
  assert.equal(new Set(rows.map((row) => row.id)).size, 10);
  assert.deepEqual(rows.map((row) => row.position), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.equal(rows[0].id, race.winner.id);
  assert.equal(results.player.position, real.length, 'el jugador es el último con tiempo real');
  assert.equal(rows[real.length - 1].isPlayer, true);
  assert.deepEqual(rows.slice(real.length), estimated, 'los estimados van detrás');

  for (const row of real) {
    assert.equal(row.time, race.participants.find((p) => p.id === row.id).finishTime);
  }
  for (const [index, row] of estimated.entries()) {
    const participant = race.participants.find((p) => p.id === row.id);
    assert.equal(participant.finished, false);
    assert.equal(participant.finishTime, null, 'la estimación no se escribe como tiempo real (RF-027)');
    const state = {
      remaining: race.totalLaps * race.track.length - participant.progress.progress,
      speed: participant.pace.speed,
      raceTime: race.player.finishTime,
    };
    assert.equal(row.time, estimateFinishTime(state, PARAMS));
    assert.ok(row.time > race.player.finishTime);
    if (index > 0) assert.ok(row.time >= estimated[index - 1].time);
  }

  const view = resultsTexts(results, RESULTS);
  assert.deepEqual(
    view.classification.map((row) => [row.name, row.timeText, row.estimatedText]),
    rows.map((row) => [row.name, formatRaceTime(row.time), row.estimated ? LABEL : '']),
  );

  // Foto fija: los rivales siguen corriendo de fondo y llegan, pero nada cambia (calculada una sola vez).
  const snapshot = race.finalClassification;
  const copy = structuredClone(snapshot);
  for (let i = 0; i < 60 * 60; i++) session.step(DT, { player: NONE });
  assert.ok(estimated.some((row) => race.participants.find((p) => p.id === row.id).finished), 'alguno llega después');
  assert.equal(race.finalClassification, snapshot);
  assert.deepEqual(snapshot, copy);
  assert.deepEqual(resultsTexts(buildRaceResults(race), RESULTS), view);
  assert.ok(Object.isFrozen(snapshot) && snapshot.every((row) => Object.isFrozen(row)));
  assert.equal(machine.state, GameState.RESULTADOS);
});

test('las estimaciones se parecen a lo que tardan de verdad los rivales que siguen en pista', () => {
  const { race, session } = finishedSession();
  const estimated = race.finalClassification.filter((row) => row.estimated);
  assert.ok(estimated.length >= 1);
  const pending = (row) => !race.participants.find((p) => p.id === row.id).finished;
  for (let i = 0; i < MAX_STEPS && estimated.some(pending); i++) session.step(DT, { player: NONE });
  for (const row of estimated) {
    const { finishTime } = race.participants.find((p) => p.id === row.id);
    const left = finishTime - race.player.finishTime;
    assert.ok(Math.abs(row.time - finishTime) <= 3 + 0.3 * left, `${row.id}: estimado ${row.time}, real ${finishTime}`);
  }
});

test('al repetir o volver al menú, la clasificación y las estimaciones empiezan de cero', () => {
  const { machine, session, race } = finishedSession();
  machine.repeatRace();
  const repeated = session.race;
  assert.notEqual(repeated, race);
  assert.equal(repeated.finalClassification, null);
  for (const participant of repeated.participants) {
    assert.deepEqual(participant.pace, createPace(participant.progress.progress));
  }
  assert.throws(() => buildRaceResults(repeated), /solo existen cuando el jugador ha terminado/);

  const again = finishedSession();
  again.machine.backToMenu();
  assert.equal(again.session.race, null);
  again.machine.openSelection();
  again.machine.startRace();
  assert.equal(again.session.race.finalClassification, null);
});

test('la tabla muestra los diez, distingue los estimados y la fila del jugador, y se sustituye entera (RF-054, RF-056)', () => {
  const view = resultsTexts(buildRaceResults(finishedSession().race), RESULTS);
  withFakeDocument((container) => {
    const screen = new ResultsScreen(container, RESULTS, { onRepeat() {}, onMenu() {} });
    screen.show(view);
    screen.show(view);
    const rows = findByClass(container, 'results__row');
    assert.equal(rows.length, 10);
    assert.deepEqual(
      rows.map((row) => row.children.map((cell) => cell.textContent)),
      view.classification.map((row) => [row.positionText, row.name, row.timeText, row.estimatedText]),
    );
    for (const [index, row] of rows.entries()) {
      const classes = row.className.split(' ');
      assert.equal(classes.includes('results__row--player'), view.classification[index].isPlayer);
      assert.equal(classes.includes('results__row--estimated'), view.classification[index].estimated);
    }
    assert.equal(findByClass(container, 'results__row--player').length, 1);
    const headings = findByClass(container, 'results__headings')[0].children.map((cell) => cell.textContent);
    const { positionHeader, nameHeader, timeHeader } = RESULTS.classification;
    assert.deepEqual(headings, [positionHeader, nameHeader, timeHeader]);
  });
});

test('«estimado» y los demás textos de la tabla salen de CONFIG.ui.results; los parámetros, de CONFIG.estimation', async () => {
  assert.equal(LABEL, 'estimado');
  for (const file of ['ui/resultsScreen.js', 'logic/raceResults.js']) {
    const source = await readFile(new URL(`../src/${file}`, import.meta.url), 'utf8');
    for (const text of Object.values(RESULTS.classification)) assert.ok(!source.includes(`'${text}'`), `${text} en ${file}`);
  }
  const other = { ...RESULTS, classification: { ...RESULTS.classification, estimatedLabel: 'aprox.' } };
  const view = resultsTexts(buildRaceResults(finishedSession().race), other);
  assert.ok(view.classification.some((row) => row.estimatedText === 'aprox.'));
  for (const key of ['smoothingTime', 'minPace', 'maxPace', 'minRemainingTime']) assert.ok(PARAMS[key] > 0, key);
  assert.ok(PARAMS.minPace < PARAMS.maxPace);
});
