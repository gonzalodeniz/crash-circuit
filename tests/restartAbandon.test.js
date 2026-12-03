// Reiniciar y abandonar desde la pausa (RF-026, RF-008): reiniciar deja una carrera igual que una recién creada
// con la misma configuración y abandonar vuelve al menú sin resultados ni restos de la carrera.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { CONFIG } from '../src/config/config.js';
import { GameState, GameStateMachine } from '../src/logic/gameState.js';
import { ParticipantStatus, stepRace } from '../src/logic/race.js';
import { countdownSignal } from '../src/logic/raceClock.js';
import { RaceSession, SelectionStep } from '../src/logic/raceSession.js';
import { GameMode } from '../src/logic/gameMode.js';
import { createRaceFromSetup, defaultRaceSetup } from '../src/logic/raceSetup.js';
import { createSeededRandom } from '../src/logic/random.js';
import { DT, LOCK_STEPS, NONE, wreck } from './helpers/accidents.js';
import { playerPilot } from './helpers/playerPilot.js';

const SEED = 11;
const MAX_STEPS = 60 * 600;
// Ningún valor es el preseleccionado: reiniciar tiene que conservarlos y abandonar, olvidarlos.
const SETUP = Object.freeze({ mode: GameMode.CIRCUITO, carModelId: CONFIG.cars.models[2].id, trackId: 'sierra', laps: 3 });

function createSession() {
  const machine = new GameStateMachine();
  const session = new RaceSession(machine, CONFIG, { random: createSeededRandom(SEED) });
  const states = [];
  machine.onChange((from, to) => states.push(to));
  return { machine, session, states };
}

function startRace({ machine, session }, setup = SETUP) {
  machine.openSelection();
  session.selectCarModel(setup.carModelId);
  session.selectTrack(setup.trackId);
  session.selectLaps(setup.laps);
  machine.startRace();
}

function stepUntil(session, done, input = () => NONE) {
  for (let i = 0; i < MAX_STEPS; i++) {
    if (done()) return;
    session.step(DT, { player: input() });
  }
  assert.fail('no se ha llegado a la situación esperada');
}

/**
 * Juega hasta tener de todo (vueltas, checkpoints, puntos, ganador y llegadas, daños, un coche protegido tras
 * reaparecer y dos destruidos, el del jugador entre ellos) y pausa mientras se espera la reaparición.
 */
function playAndPause(ctx) {
  const { machine, session } = ctx;
  stepUntil(session, () => machine.state === GameState.EN_CARRERA);
  const { race } = session;
  const drive = playerPilot(race, SEED, DT);
  stepUntil(session, () => race.player.progress.laps >= 1, drive);
  stepUntil(session, () => race.winner !== null);

  const [first, second] = race.participants.filter((p) => !p.isPlayer && !p.finished);
  wreck(first);
  for (let i = 0; i <= LOCK_STEPS; i++) session.step(DT, { player: NONE });
  wreck(race.player);
  wreck(second);
  session.step(DT, { player: NONE });

  assert.ok(race.clock.raceTime > 0);
  assert.ok(race.participants.some((p) => p.finished), 'hay llegadas');
  assert.ok(race.player.progress.laps >= 1);
  assert.ok(race.participants.some((p) => p.score.points !== 0), 'hay puntos');
  assert.ok(first.protection, 'hay un coche protegido');
  assert.equal(race.player.status, ParticipantStatus.DESTRUIDO);
  assert.ok(race.player.wreck.timeLeft > 0);
  assert.equal(session.pause(), true);
  return race;
}

/** Carrera recién creada: la número `index` (desde 1) que saca de la fuente de aleatoriedad con `SEED`. */
function freshRace(setup, index) {
  const random = createSeededRandom(SEED);
  let race = null;
  for (let i = 0; i < index; i++) race = createRaceFromSetup(CONFIG, setup, random);
  return race;
}

test('reiniciar desde la pausa deja una carrera igual que una nueva con la misma configuración (RF-026)', () => {
  const ctx = createSession();
  const { machine, session } = ctx;
  startRace(ctx);
  const abandoned = playAndPause(ctx);
  const confirmed = session.confirmedSetup;

  assert.equal(session.restart(), true);
  assert.equal(machine.state, GameState.PARRILLA);
  assert.equal(session.confirmedSetup, confirmed);
  assert.deepStrictEqual(session.confirmedSetup, SETUP);
  const { race } = session;
  assert.notEqual(race, abandoned);
  const control = freshRace(SETUP, 2);
  // La carrera entera: coches, vueltas, checkpoints, progreso, cronómetro, ganador, llegadas, destrucción,
  // reaparición, protección, daños, adelantamientos, tiempos por vuelta, puntos y diferencia con el líder.
  assert.deepStrictEqual(structuredClone(race), structuredClone(control));
  assert.equal(race.winner, null);
  assert.equal(race.clock.raceTime, 0);
  assert.ok(race.participants.every((p) => p.status === ParticipantStatus.PARRILLA && !p.wreck && !p.protection));
  assert.ok(race.participants.every((p) => p.score.points === 0 && p.progress.laps === 0 && !p.finished));

  // Vuelve la cuenta atrás «3, 2, 1» y la carrera reiniciada se desarrolla igual que la nueva.
  const signals = new Set();
  const drive = playerPilot(race, SEED, DT);
  const driveControl = playerPilot(control, SEED, DT);
  session.step(DT, { player: NONE });
  stepRace(control, { player: NONE }, DT, CONFIG);
  assert.equal(machine.state, GameState.CUENTA_ATRAS);
  for (let i = 0; i < 60 * 20; i++) {
    session.step(DT, { player: drive() });
    stepRace(control, { player: driveControl() }, DT, CONFIG);
    signals.add(countdownSignal(race.clock, CONFIG.race.countdown));
  }
  assert.deepEqual([...signals].filter((signal) => typeof signal === 'number'), [3, 2, 1]);
  assert.equal(machine.state, GameState.EN_CARRERA);
  assert.deepStrictEqual(structuredClone(race), structuredClone(control));
});

test('abandonar desde la pausa vuelve al menú sin resultados ni estado de la carrera (RF-026, RF-008)', () => {
  const ctx = createSession();
  const { machine, session, states } = ctx;
  startRace(ctx);
  playAndPause(ctx);

  assert.equal(session.abandon(), true);
  assert.equal(machine.state, GameState.MENU);
  assert.equal(session.race, null);
  assert.equal(session.confirmedSetup, null);
  assert.equal(session.selectionStep, SelectionStep.MODE);
  // Como al volver al menú desde los resultados, la selección parte de las opciones preseleccionadas.
  const defaults = defaultRaceSetup(CONFIG);
  assert.deepStrictEqual(
    { mode: session.selectedMode, carModelId: session.selectedCarModelId, trackId: session.selectedTrackId, laps: session.selectedLaps },
    { ...defaults },
  );
  assert.equal(states.includes(GameState.RESULTADOS), false, 'una carrera abandonada no tiene resultados');
  for (let i = 0; i < 600; i++) {
    assert.deepEqual(session.step(DT, { player: NONE }), { started: false, finished: [], playerFinished: false });
  }
  assert.equal(machine.state, GameState.MENU);
  assert.equal(session.togglePause(), false);
});

test('la carrera siguiente tras abandonar, en otro circuito, empieza limpia', () => {
  const ctx = createSession();
  const { machine, session } = ctx;
  startRace(ctx);
  playAndPause(ctx);
  session.abandon();

  const next = { carModelId: CONFIG.cars.models[1].id, trackId: 'llanura', laps: 1 };
  startRace(ctx, next);
  assert.equal(machine.state, GameState.PARRILLA);
  const random = createSeededRandom(SEED);
  createRaceFromSetup(CONFIG, SETUP, random);
  assert.deepStrictEqual(structuredClone(session.race), structuredClone(createRaceFromSetup(CONFIG, next, random)));
  stepUntil(session, () => machine.state === GameState.EN_CARRERA);
});

test('se puede reiniciar varias veces seguidas y pausar la carrera reiniciada', () => {
  const ctx = createSession();
  const { machine, session } = ctx;
  startRace(ctx);
  for (let index = 2; index <= 4; index++) {
    stepUntil(session, () => machine.state === GameState.EN_CARRERA);
    for (let i = 0; i < 120; i++) session.step(DT, { player: { ...NONE, accelerate: true } });
    assert.equal(session.pause(), true);
    assert.equal(session.restart(), true);
    assert.deepStrictEqual(structuredClone(session.race), structuredClone(freshRace(SETUP, index)));
  }
});

test('solo se puede reiniciar o abandonar desde la pausa', () => {
  const ctx = createSession();
  const { machine, session } = ctx;
  const rejected = (state) => {
    assert.equal(machine.state, state);
    const { race } = session;
    assert.equal(session.restart(), false, state);
    assert.equal(session.abandon(), false, state);
    assert.throws(() => machine.restartRace(), /Solo se puede reiniciar/);
    assert.throws(() => machine.abandonRace(), /Solo se puede abandonar/);
    assert.equal(machine.state, state);
    assert.equal(session.race, race);
  };
  rejected(GameState.MENU);
  machine.openSelection();
  rejected(GameState.SELECCION);
  machine.startRace();
  rejected(GameState.PARRILLA);
  session.step(DT, {});
  rejected(GameState.CUENTA_ATRAS);
  stepUntil(session, () => machine.state === GameState.EN_CARRERA);
  rejected(GameState.EN_CARRERA);
  machine.finishRace();
  rejected(GameState.RESULTADOS);
});

test('game.js conecta las opciones de la pausa con la sesión, que decide', async () => {
  const source = await readFile(new URL('../src/game.js', import.meta.url), 'utf8');
  assert.match(source, /onRestart: \(\) => session\.restart\(\)/);
  assert.match(source, /onAbandon: \(\) => session\.abandon\(\)/);
});
