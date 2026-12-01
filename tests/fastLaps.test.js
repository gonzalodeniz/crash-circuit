// Bonificación por mejorar la vuelta rápida personal (RF-047, RF-051, RN-01, RN-04, RN-06, CA-02).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config/config.js';
import { buildHudData, hudTexts } from '../src/logic/hudData.js';
import { createLapTimes, stepLapTimes } from '../src/logic/lapTimes.js';
import { createProgress } from '../src/logic/progress.js';
import { ParticipantStatus, createRace, stepRace } from '../src/logic/race.js';
import { createRaceFromSetup } from '../src/logic/raceSetup.js';
import { createSeededRandom } from '../src/logic/random.js';
import { awardFastLap, createScore, scorePosition } from '../src/logic/scoring.js';
import { autopilot } from './helpers/autopilot.js';
import { DT, LOCK_STEPS, openRace, place, poseAt, rockAhead, step, waitRespawn } from './helpers/accidents.js';
import { playerPilot } from './helpers/playerPilot.js';

const SCORING = CONFIG.scoring;
const BONUS = SCORING.fastLapBonus;
const GAS = Object.freeze({ accelerate: true, brake: false, left: false, right: false });
const CRASH_SPEED = CONFIG.impact.strongSpeed + 10;

function assertBonus(car, count, label = car.id, bonus = BONUS) {
  const { score } = car;
  assert.equal(score.fastLaps, count, label);
  assert.equal(score.fastLapBonus, count * bonus, label);
  assert.equal(score.points, score.positionPoints + score.overtakeBonus + score.fastLapBonus - score.accidentPenalty, label);
}

/** Cruza la meta hacia delante desde un metro antes; `change` altera el progreso con el que llega. */
function crossFinish(race, car, config, change = {}) {
  place(race, car, race.track.length - 1, { speed: 30, laps: car.progress.laps });
  Object.assign(car.progress, change);
  for (let i = 0; i < 6; i++) step(race, { [car.id]: GAS }, config);
}

/** Primer cruce de la meta, el de la salida: desde ahí se cuenta la primera vuelta. */
function depart(race, car, config = CONFIG) {
  const pose = poseAt(race.track, race.track.length - 1);
  Object.assign(car, pose, { speed: 30, progress: createProgress(race.track, pose) });
  for (let i = 0; i < 6; i++) step(race, { [car.id]: GAS }, config);
  assert.equal(car.progress.started, true);
}

/** Deja pasar carrera, con el coche parado fuera, hasta que la vuelta en curso dure `seconds`. */
function waitUntil(race, car, seconds, config = CONFIG) {
  Object.assign(car, { x: 1000, z: -1000, speed: 0 });
  while (race.clock.raceTime < car.lapTimes.lapStart + seconds - 4 * DT) step(race, {}, config);
}

/** Cierra una vuelta válida que dura `seconds` segundos de carrera (con un margen de pocos pasos). */
function lap(race, car, seconds, config = CONFIG) {
  const laps = car.progress.laps;
  waitUntil(race, car, seconds, config);
  crossFinish(race, car, config);
  assert.equal(car.progress.laps, laps + 1, 'vuelta válida');
}

/** Carrera de diez con el jugador (u otro) recién salido. */
function started(laps = 5, config = CONFIG, index = null) {
  const race = openRace('llanura', config, laps);
  const car = index === null ? race.player : race.participants[index];
  depart(race, car, config);
  return { race, car };
}

test('cada vuelta rápida suma la bonificación una vez y una puntuación cerrada no cambia', () => {
  const score = awardFastLap(awardFastLap(createScore(), SCORING), SCORING);
  assert.equal(score.fastLaps, 2);
  assert.equal(score.fastLapBonus, 2 * BONUS);
  assert.equal(score.points, 2 * BONUS);
  const closed = scorePosition(score, 1, true, SCORING);
  assert.equal(awardFastLap(closed, SCORING), closed);
});

test('el tiempo de vuelta va del cruce de salida al siguiente cierre válido, sin tocar lo demás', () => {
  const grid = { started: false, laps: 0 };
  const running = { started: true, laps: 0 };
  const initial = createLapTimes();
  assert.equal(stepLapTimes(initial, grid, grid, 5, SCORING).times, initial);

  const departed = stepLapTimes(initial, grid, running, 2, SCORING);
  assert.deepEqual(departed, { times: { lapStart: 2, best: null }, improved: false });
  assert.equal(stepLapTimes(departed.times, running, running, 30, SCORING).times, departed.times);

  const first = stepLapTimes(departed.times, running, { started: true, laps: 1 }, 42, SCORING);
  assert.deepEqual(first, { times: { lapStart: 42, best: 40 }, improved: false });
  const second = stepLapTimes(first.times, { started: true, laps: 1 }, { started: true, laps: 2 }, 77, SCORING);
  assert.deepEqual(second, { times: { lapStart: 77, best: 35 }, improved: true });
});

test('la primera vuelta solo fija la referencia', () => {
  const { race, car } = started();
  lap(race, car, 20);
  assert.ok(Math.abs(car.lapTimes.best - 20) < 0.1, `${car.lapTimes.best}`);
  assertBonus(car, 0);
});

test('una vuelta más rápida que la mejor suma una sola vez', () => {
  const { race, car } = started();
  lap(race, car, 20);
  lap(race, car, 18);
  assert.ok(Math.abs(car.lapTimes.best - 18) < 0.1);
  assertBonus(car, 1);
  for (let i = 0; i < 120; i++) step(race);
  assertBonus(car, 1, 'mucho después');
});

test('una vuelta más lenta o igual que la mejor no suma ni cambia la referencia', () => {
  const { race, car } = started();
  lap(race, car, 20);
  const { best } = car.lapTimes;
  lap(race, car, 25);
  lap(race, car, 20);
  assert.equal(car.lapTimes.best, best);
  assertBonus(car, 0);
  // La referencia es la mejor vuelta, no la anterior.
  lap(race, car, 30);
  lap(race, car, 22);
  assertBonus(car, 0);
});

test('varias mejoras seguidas suman cada una, también la de la última vuelta', () => {
  const { race, car } = started(5);
  lap(race, car, 24);
  lap(race, car, 22);
  lap(race, car, 20);
  lap(race, car, 18);
  assertBonus(car, 3);
  lap(race, car, 16);
  assert.ok(car.finished);
  assert.equal(car.score.closed, true);
  assertBonus(car, 4);

  const closed = car.score;
  const times = car.lapTimes;
  crossFinish(race, car, CONFIG);
  assert.equal(car.score, closed);
  assert.equal(car.lapTimes, times);
});

test('en una carrera de 1 vuelta no hay bonificación por vuelta rápida', () => {
  const { race, car } = started(1);
  lap(race, car, 20);
  assert.ok(car.finished);
  assertBonus(car, 0);
});

test('una vuelta con un checkpoint omitido no cuenta: ni puntúa ni reinicia su tiempo (RN-01, CA-02)', () => {
  const { race, car } = started();
  lap(race, car, 20);
  const times = car.lapTimes;
  // Llega a la meta enseguida, pero sin el último checkpoint.
  waitUntil(race, car, 5);
  crossFinish(race, car, CONFIG, { checkpointIndex: race.track.checkpoints.length - 1 });
  assert.equal(car.progress.laps, 1);
  assert.equal(car.lapTimes, times);
  assertBonus(car, 0);
  // Al cerrarla bien cuenta todo el tiempo desde la última vuelta válida: es más lenta.
  lap(race, car, 24);
  assert.equal(car.lapTimes.best, times.best);
  assertBonus(car, 0);
});

test('el tiempo de vuelta incluye el bloqueo de una destrucción (RN-04)', () => {
  const { race, car } = started();
  lap(race, car, 20);
  const { lapStart } = car.lapTimes;
  place(race, car, 60, { speed: CRASH_SPEED, laps: 1 });
  rockAhead(race, car);
  for (let i = 0; i < 10 && car.status !== ParticipantStatus.DESTRUIDO; i++) step(race, { [car.id]: GAS });
  assert.equal(car.status, ParticipantStatus.DESTRUIDO);
  waitRespawn(race, car);
  assert.equal(car.lapTimes.lapStart, lapStart, 'la reaparición no reinicia la vuelta');
  // Conduciendo habría tardado menos que la mejor; con el bloqueo, no.
  lap(race, car, (race.clock.raceTime - lapStart) + 18);
  assert.ok(race.clock.raceTime - lapStart >= 18 + LOCK_STEPS * DT - 0.1);
  assertBonus(car, 0);
});

test('las reglas valen igual para los diez participantes (RN-06)', () => {
  for (let index = 0; index < 10; index++) {
    const { race, car } = started(3, CONFIG, index);
    lap(race, car, 20);
    lap(race, car, 18);
    for (const participant of race.participants) assertBonus(participant, participant === car ? 1 : 0);
  }
});

test('la bonificación y la mejora mínima salen de la configuración', () => {
  const config = { ...CONFIG, scoring: { ...SCORING, fastLapBonus: 7, fastLapMinImprovement: 2 } };
  const { race, car } = started(5, config);
  lap(race, car, 20, config);
  lap(race, car, 19, config);
  assertBonus(car, 0, 'mejora insuficiente', 7);
  assert.ok(Math.abs(car.lapTimes.best - 19) < 0.1, 'la referencia es siempre la mejor vuelta');
  lap(race, car, 16, config);
  assertBonus(car, 1, 'mejora suficiente', 7);
});

test('sin mejora mínima, igualar la mejor vuelta tampoco puntúa', () => {
  const params = { ...SCORING, fastLapMinImprovement: 0 };
  const equal = stepLapTimes({ lapStart: 0.3, best: 0.1 + 0.2 }, { started: true, laps: 1 }, { started: true, laps: 2 }, 0.6, params);
  assert.equal(equal.improved, false);
});

test('conduciendo de verdad, mejorar cada vuelta suma y empeorar no (RF-047, RF-051)', () => {
  const run = (speeds) => {
    const race = createRace(CONFIG, undefined, 'llanura', speeds.length);
    const { player } = race;
    for (let i = 0; i < 60 * 600 && !player.finished; i++) {
      const topSpeed = speeds[Math.min(player.progress.laps, speeds.length - 1)];
      stepRace(race, { [player.id]: autopilot(race, player, { topSpeed, cornerSpeed: 10 }) }, DT, CONFIG);
    }
    assert.ok(player.finished);
    assert.equal(player.score.accidents, 0);
    return race;
  };

  const faster = run([14, 20, 28]);
  assertBonus(faster.player, 2);
  const shown = hudTexts(buildHudData(faster, CONFIG.race.countdown), CONFIG.ui.hud).points;
  const total = SCORING.positionPoints[0] + 2 * BONUS;
  assert.equal(shown, CONFIG.ui.hud.pointsFormat.replace('{points}', total), 'el HUD suma la bonificación una vez');

  assertBonus(run([28, 20, 14]).player, 0);
});

test('en una carrera completa cada participante suma una vez por cada mejora de sus vueltas', () => {
  const race = createRaceFromSetup(CONFIG, { carModelId: 'rayo', trackId: 'llanura', laps: 5 }, createSeededRandom(4));
  const drive = playerPilot(race, 4, DT);
  const lapStarts = {};
  const times = Object.fromEntries(race.participants.map((p) => [p.id, []]));
  for (let i = 0; i < 60 * 900 && !race.participants.every((p) => p.finished); i++) {
    const before = race.participants.map((p) => ({ started: p.progress.started, laps: p.progress.laps }));
    stepRace(race, { [race.player.id]: drive() }, DT, CONFIG);
    race.participants.forEach((p, index) => {
      const completed = p.progress.laps > before[index].laps;
      if (completed) times[p.id].push(race.clock.raceTime - lapStarts[p.id]);
      if (completed || p.progress.started !== before[index].started) lapStarts[p.id] = race.clock.raceTime;
    });
  }
  let awarded = 0;
  for (const participant of race.participants) {
    const laps = times[participant.id];
    assert.equal(laps.length, 5, participant.id);
    const improvements = laps.filter((time, i) => i > 0 && Math.min(...laps.slice(0, i)) - time >= SCORING.fastLapMinImprovement - 1e-9);
    assertBonus(participant, improvements.length);
    assert.ok(Math.abs(participant.lapTimes.best - Math.min(...laps)) < 1e-9, participant.id);
    awarded += improvements.length;
  }
  assert.ok(awarded > 0, 'hay vueltas rápidas');
});

test('una carrera nueva empieza sin tiempos ni vueltas rápidas', () => {
  const race = createRaceFromSetup(CONFIG, { carModelId: 'rayo', trackId: 'llanura', laps: 3 }, createSeededRandom(1));
  for (const participant of race.participants) {
    assert.deepEqual({ ...participant.lapTimes }, { lapStart: null, best: null }, participant.id);
    assertBonus(participant, 0);
  }
});
