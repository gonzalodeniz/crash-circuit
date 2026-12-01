// Diferencia del jugador con el líder (RF-048, RN-01, RN-02).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config/config.js';
import { GameState, GameStateMachine } from '../src/logic/gameState.js';
import { buildHudData, hudTexts } from '../src/logic/hudData.js';
import { createLeaderGap, stepLeaderGap } from '../src/logic/leaderGap.js';
import { ParticipantStatus, stepRace } from '../src/logic/race.js';
import { createRaceFromSetup } from '../src/logic/raceSetup.js';
import { RaceSession } from '../src/logic/raceSession.js';
import { createSeededRandom } from '../src/logic/random.js';
import { positionOf, standingsOf } from '../src/logic/standings.js';
import { DT, NONE, wreck } from './helpers/accidents.js';
import { playerPilot } from './helpers/playerPilot.js';

const EXACT = Object.freeze({ sampleSpacing: CONFIG.leaderGap.sampleSpacing, smoothingTime: 0 });
const STEP = 0.1;
const LENGTH = 400;

/** Carrera mínima de jugador y rival en la que el progreso se fija a mano. */
function fakeRace({ totalLaps = 3, config = EXACT, start = { player: 0, rival: 0 } } = {}) {
  const participants = ['player', 'rival'].map((id, gridIndex) => ({
    id,
    isPlayer: id === 'player',
    gridIndex,
    finished: false,
    finishTime: null,
    progress: { progress: start[id] },
  }));
  const [player, rival] = participants;
  const race = { participants, player, rival, clock: { raceTime: 0 }, leaderGap: createLeaderGap(participants) };
  const goal = totalLaps * LENGTH;
  /** Un paso en el que cada coche avanza a su velocidad (m/s); devuelve la diferencia resultante. */
  race.advance = (playerSpeed, rivalSpeed, dt = STEP) => {
    race.clock.raceTime += dt;
    for (const [car, speed] of [[player, playerSpeed], [rival, rivalSpeed]]) {
      if (car.finished) continue;
      car.progress = { progress: Math.min(goal, car.progress.progress + speed * dt) };
      if (car.progress.progress >= goal) Object.assign(car, { finished: true, finishTime: race.clock.raceTime });
    }
    race.standings = standingsOf(race);
    stepLeaderGap(race, dt, config);
    return race.leaderGap.seconds;
  };
  return race;
}

const near = (actual, expected, tolerance, label) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label ?? ''} esperado ${expected}, obtenido ${actual}`);

const gapText = (seconds, hud = CONFIG.ui.hud) => {
  const race = createRaceFromSetup(CONFIG, { carModelId: 'rayo', trackId: 'llanura', laps: 1 }, createSeededRandom(1));
  race.leaderGap.seconds = seconds;
  return hudTexts(buildHudData(race, CONFIG.race.countdown), hud).gap;
};

test('liderando, la diferencia es exactamente cero', () => {
  const race = fakeRace({ config: CONFIG.leaderGap });
  for (let i = 0; i < 300; i++) assert.equal(race.advance(20, 15), 0);
  assert.equal(gapText(race.leaderGap.seconds), 'Líder +0,0 s');
});

test('con un líder más rápido la diferencia crece y es el tiempo desde que él pasó por ahí', () => {
  const race = fakeRace();
  let previous = 0;
  for (let i = 0; i < 400; i++) {
    const gap = race.advance(10, 20);
    // El jugador está donde el líder estuvo en la mitad del tiempo transcurrido.
    near(gap, race.clock.raceTime / 2, 1e-6, `t=${race.clock.raceTime}`);
    assert.ok(gap > previous);
    previous = gap;
  }
});

test('la diferencia baja cuando el jugador recorta y es cero al ponerse primero', () => {
  const race = fakeRace();
  for (let i = 0; i < 100; i++) race.advance(10, 20);
  let previous = race.leaderGap.seconds;
  assert.ok(previous > 4);
  while (race.standings[0] !== 'player') {
    const gap = race.advance(30, 20);
    assert.ok(gap >= 0 && gap < previous, `baja: ${previous} -> ${gap}`);
    previous = gap;
  }
  assert.ok(previous < STEP + 1e-9, 'sin salto al tomar el liderato');
  assert.equal(race.leaderGap.seconds, 0);
});

test('lo que queda por detrás del hueco de salida del líder cuenta como pasado en la salida', () => {
  const race = fakeRace({ start: { player: -40, rival: -8 } });
  for (let i = 0; i < 10; i++) near(race.advance(10, 10), race.clock.raceTime, 1e-9);
});

test('con el líder ya llegado sigue contando y, al llegar el jugador, es la diferencia entre llegadas', () => {
  const race = fakeRace({ totalLaps: 1 });
  while (!race.rival.finished) race.advance(10, 20);
  let previous = race.leaderGap.seconds;
  while (!race.player.finished) {
    const gap = race.advance(10, 20);
    assert.ok(gap >= previous - 1e-9, 'sigue creciendo');
    previous = gap;
  }
  const expected = race.player.finishTime - race.rival.finishTime;
  assert.equal(race.leaderGap.seconds, expected);
  near(expected, 20, 2 * STEP);
  for (let i = 0; i < 50; i++) assert.equal(race.advance(0, 0), expected, 'queda fija');
});

test('el jugador doblado ve una diferencia mayor que una vuelta del líder', () => {
  const race = fakeRace({ totalLaps: 5 });
  for (let i = 0; i < 500; i++) race.advance(5, 20); // 50 s: 250 m el jugador, 1000 m (2,5 vueltas) el líder
  assert.ok(race.rival.progress.progress - race.player.progress.progress > LENGTH);
  near(race.leaderGap.seconds, 50 - 250 / 20, 1e-6);
  assert.ok(race.leaderGap.seconds > LENGTH / 20);
});

test('con el líder o el jugador parados (destruidos) no hay saltos ni valores negativos', () => {
  for (const [label, speeds] of [['líder', [10, 0]], ['jugador', [0, 20]]]) {
    const race = fakeRace({ config: CONFIG.leaderGap });
    for (let i = 0; i < 100; i++) race.advance(10, 20);
    let previous = race.leaderGap.seconds;
    for (let i = 0; i < 30; i++) {
      const gap = race.advance(...speeds);
      assert.ok(gap >= 0, label);
      assert.ok(Math.abs(gap - previous) <= STEP + 1e-6, `${label}: ${previous} -> ${gap}`);
      previous = gap;
    }
  }
});

test('el suavizado de la configuración reparte un cambio brusco sin dejar de llegar al valor exacto', () => {
  const smooth = fakeRace({ config: { ...EXACT, smoothingTime: 1 } });
  const exact = fakeRace();
  for (let i = 0; i < 100; i++) {
    smooth.advance(10, 20);
    exact.advance(10, 20);
  }
  assert.ok(smooth.leaderGap.seconds < exact.leaderGap.seconds);
  for (let i = 0; i < 100; i++) {
    smooth.advance(20, 20);
    exact.advance(20, 20);
  }
  near(smooth.leaderGap.seconds, exact.leaderGap.seconds, 0.01);
});

test('sin tiempo simulado la diferencia no cambia', () => {
  const race = fakeRace();
  for (let i = 0; i < 50; i++) race.advance(10, 20);
  const before = race.leaderGap.seconds;
  race.clock.raceTime += 5;
  stepLeaderGap(race, 0, EXACT);
  assert.equal(race.leaderGap.seconds, before);
});

test('el formato, los decimales y la coma salen de la configuración', () => {
  assert.equal(gapText(0), 'Líder +0,0 s');
  assert.equal(gapText(12.345), 'Líder +12,3 s');
  const other = { ...CONFIG.ui.hud, gap: { format: '{gap}s', decimals: 2, decimalSeparator: '.' } };
  assert.equal(gapText(12.346, other), '12.35s');
});

test('en carrera real, con el jugador parado en la salida, la diferencia es el tiempo corrido, también con el líder llegado', () => {
  const race = createRaceFromSetup(CONFIG, { carModelId: 'rayo', trackId: 'llanura', laps: 1 }, createSeededRandom(3));
  const idle = { [race.player.id]: NONE };
  while (!stepRace(race, idle, DT, CONFIG).started);
  let afterWinner = 0;
  for (let i = 0; i < 60 * 180 && afterWinner < 120; i++) {
    stepRace(race, idle, DT, CONFIG);
    // El jugador sale el último: quien lidere pasó por detrás de su parrilla en la salida (con suavizado).
    if (race.clock.raceTime > 2) near(race.leaderGap.seconds, race.clock.raceTime, CONFIG.leaderGap.smoothingTime + 0.1);
    if (race.winner) afterWinner++;
  }
  assert.equal(race.player.progress.laps, 0);
  assert.ok(race.winner && !race.winner.isPlayer && afterWinner === 120);
});

test('carreras completas con accidentes: nunca negativa, cero liderando y la de las llegadas al terminar', () => {
  for (const trackId of ['llanura', 'ribera']) {
    const race = createRaceFromSetup(CONFIG, { carModelId: 'rayo', trackId, laps: 3 }, createSeededRandom(5));
    const pilot = playerPilot(race, 5, DT);
    const { player } = race;
    let previous = 0;
    let wasFirst = false;
    let wrecks = 0;
    for (let i = 0; i < 60 * 600 && !player.finished; i++) {
      // Cada 15 s se estrellan el líder y, 5 s después, el jugador.
      if (i % 900 === 600 || i % 900 === 899) {
        const car = i % 900 === 600 ? race.participants.find((p) => p.id === race.standings[0]) : player;
        if (car.status === ParticipantStatus.EN_CARRERA && !car.finished) {
          wreck(car);
          wrecks++;
        }
      }
      stepRace(race, { [player.id]: pilot() }, DT, CONFIG);
      const gap = race.leaderGap.seconds;
      assert.ok(Number.isFinite(gap) && gap >= 0, `${trackId}: ${gap}`);
      const isFirst = positionOf(race, player.id) === 1;
      if (isFirst) assert.equal(gap, 0);
      else if (!wasFirst && !player.finished) assert.ok(Math.abs(gap - previous) < 1, `${trackId}: salto ${previous} -> ${gap}`);
      previous = gap;
      wasFirst = isFirst;
    }
    assert.ok(wrecks > 0 && player.finished, `${trackId}: ${wrecks} accidentes`);
    const expected = race.winner.isPlayer ? 0 : player.finishTime - race.winner.finishTime;
    assert.equal(race.leaderGap.seconds, expected);
  }
});

test('en pausa la diferencia queda congelada y una carrera nueva la pone a cero', () => {
  const stateMachine = new GameStateMachine();
  const session = new RaceSession(stateMachine, CONFIG, { random: createSeededRandom(1) });
  stateMachine.openSelection();
  stateMachine.startRace();
  while (stateMachine.state !== GameState.EN_CARRERA) session.step(DT, {});
  for (let i = 0; i < 180; i++) session.step(DT, {});
  const running = session.race.leaderGap.seconds;
  assert.ok(running > 0);
  stateMachine.transitionTo(GameState.PAUSA);
  for (let i = 0; i < 60; i++) session.step(DT, {});
  assert.equal(session.race.leaderGap.seconds, running);
  stateMachine.transitionTo(GameState.EN_CARRERA);
  stateMachine.finishRace();
  stateMachine.repeatRace();
  assert.equal(session.race.leaderGap.seconds, 0);
});
