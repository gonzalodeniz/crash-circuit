// Bonificación por adelantamientos válidos y regla antiabuso (RF-047, RF-051, RF-052, RN-01, RN-02, RN-06).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config/config.js';
import { buildHudData, hudTexts } from '../src/logic/hudData.js';
import { createOvertakeTracker } from '../src/logic/overtakes.js';
import { ParticipantStatus, stepRace } from '../src/logic/race.js';
import { createRaceFromSetup } from '../src/logic/raceSetup.js';
import { createSeededRandom } from '../src/logic/random.js';
import { awardOvertake, createScore, scorePosition } from '../src/logic/scoring.js';
import { positionOf } from '../src/logic/standings.js';
import { pointAtDistance } from '../src/logic/track.js';
import { DT, held, openRace, place, rockAhead, step, waitRespawn } from './helpers/accidents.js';
import { playerPilot } from './helpers/playerPilot.js';

const SCORING = CONFIG.scoring;
const BONUS = SCORING.overtakeBonus;
const HOLD_STEPS = Math.round(SCORING.overtakeHoldTime / DT);
const GAS = Object.freeze({ accelerate: true, brake: false, left: false, right: false });
const BRAKE = Object.freeze({ accelerate: false, brake: true, left: false, right: false });
const CRASH_SPEED = CONFIG.impact.strongSpeed + 10;

const run = (race, steps, inputs = {}, config = CONFIG) => {
  for (let i = 0; i < steps; i++) step(race, inputs, config);
};

/** Deja pasar de sobra el intervalo que hay que mantener el puesto. */
const hold = (race, config = CONFIG) => run(race, Math.round(config.scoring.overtakeHoldTime / DT) + 2, {}, config);

/** Los rivales, en el orden de la parrilla. */
const rivalsOf = (race) => race.participants.filter((p) => !p.isPlayer);

/** Da por consolidado el orden que hay ahora: lo anterior (colocar coches a mano) no cuenta. */
function settle(race, config = CONFIG) {
  step(race, {}, config);
  race.overtakes = createOvertakeTracker(race.standings);
}

/**
 * Jugador detrás de un rival, cada uno a un lado de la calzada; los demás aparcados fuera, por detrás de
 * los dos en la clasificación.
 */
function duel(config = CONFIG, laps = 3) {
  const race = openRace('llanura', config, laps);
  const player = race.player;
  const [rival, other] = rivalsOf(race);
  place(race, player, 40, { lateral: -4 });
  place(race, rival, 50, { lateral: 4 });
  settle(race, config);
  assert.ok(positionOf(race, rival.id) < positionOf(race, player.id));
  return { race, player, rival, other };
}

const assertBonus = (car, count, label = car.id, bonus = BONUS) => {
  assert.equal(car.score.overtakes, count, label);
  assert.equal(car.score.overtakeBonus, count * bonus, label);
  assert.equal(
    car.score.points,
    car.score.positionPoints + car.score.overtakeBonus + car.score.fastLapBonus - car.score.accidentPenalty,
    label,
  );
};

test('cada adelantamiento suma la bonificación una vez y una puntuación cerrada no cambia', () => {
  const score = awardOvertake(createScore(), SCORING);
  assert.equal(score.overtakes, 1);
  assert.equal(score.overtakeBonus, BONUS);
  assert.equal(score.points, BONUS);
  const closed = scorePosition(score, 1, true, SCORING);
  assert.equal(awardOvertake(closed, SCORING), closed);
});

test('un adelantamiento mantenido suma una sola vez, cuando se cumple el intervalo (RF-052)', () => {
  const { race, player, rival } = duel();
  place(race, player, 60, { lateral: -4 });
  run(race, HOLD_STEPS); // el paso del cruce no cuenta: falta uno
  assertBonus(player, 0, 'antes de cumplir el intervalo');
  step(race);
  assertBonus(player, 1, 'al cumplirlo');
  run(race, 3 * HOLD_STEPS);
  assertBonus(player, 1, 'mucho después');
  assertBonus(rival, 0);
});

test('un adelantamiento que no se mantiene el intervalo no suma a ninguno de los dos', () => {
  const { race, player, rival } = duel();
  place(race, player, 60, { lateral: -4 });
  run(race, HOLD_STEPS - 5);
  place(race, rival, 70, { lateral: 4 });
  run(race, 3 * HOLD_STEPS);
  assertBonus(player, 0);
  assertBonus(rival, 0);
});

test('el intercambio repetido con el mismo rival no suma más de una vez a cada uno (RF-052)', () => {
  const { race, player, rival } = duel();
  let along = 60;
  // Cruces rápidos: nadie llega a mantener el puesto.
  for (let i = 0; i < 10; i++, along += 10) {
    const car = i % 2 === 0 ? player : rival;
    place(race, car, along, { lateral: car === player ? -4 : 4 });
    run(race, 10);
  }
  assertBonus(player, 0, 'cruces rápidos');
  assertBonus(rival, 0, 'cruces rápidos');
  // Cruces lentos, todos mantenidos.
  for (let i = 0; i < 6; i++, along += 10) {
    const car = i % 2 === 0 ? player : rival;
    place(race, car, along, { lateral: car === player ? -4 : 4 });
    hold(race);
  }
  assertBonus(player, 1);
  assertBonus(rival, 1);
});

test('adelantar a dos rivales distintos suma dos veces, también de golpe', () => {
  const { race, player, other } = duel();
  place(race, other, 70);
  settle(race);
  place(race, player, 60, { lateral: -4 });
  hold(race);
  assertBonus(player, 1, 'primer rival');
  place(race, player, 80, { lateral: -4 });
  hold(race);
  assertBonus(player, 2, 'segundo rival');

  const both = duel();
  place(both.race, both.other, 55);
  settle(both.race);
  place(both.race, both.player, 80, { lateral: -4 });
  hold(both.race);
  assertBonus(both.player, 2, 'dos a la vez');
});

test('las reglas valen igual para los diez participantes (RN-06)', () => {
  for (let index = 0; index < 10; index++) {
    const race = openRace();
    const car = race.participants[index];
    const rival = race.participants[(index + 1) % 10];
    place(race, car, 40, { lateral: -4 });
    place(race, rival, 50, { lateral: 4 });
    settle(race);
    place(race, car, 60, { lateral: -4 });
    hold(race);
    for (const participant of race.participants) assertBonus(participant, participant === car ? 1 : 0);
  }
});

test('la marcha atrás no suma adelantamientos (RN-01)', () => {
  const { race, player, rival } = duel();
  place(race, player, 60, { lateral: -4 });
  hold(race);
  assertBonus(player, 1);
  // El jugador retrocede hasta quedar por detrás del rival y vuelve a pasarlo: no ha perdido el puesto.
  const start = { x: player.x, z: player.z };
  run(race, 4 * 60, { [player.id]: BRAKE });
  assert.ok(Math.hypot(player.x - start.x, player.z - start.z) > 20, 'ha retrocedido');
  assert.ok(positionOf(race, player.id) < positionOf(race, rival.id));
  run(race, 6 * 60, { [player.id]: GAS });
  hold(race);
  assertBonus(player, 1, 'sin puntos nuevos');
  assertBonus(rival, 0, 'el rival no ha avanzado');
});

test('saltarse un checkpoint no suma adelantamientos (RN-01)', () => {
  const { race, player, rival } = duel();
  const { track } = race;
  const gate = track.checkpoints[0].distance;
  place(race, rival, gate + 40);
  settle(race);
  // El jugador aparece más allá del rival sin haber cruzado el checkpoint.
  const beyond = pointAtDistance(track, gate + 80);
  Object.assign(player, { x: beyond.x, z: beyond.z, heading: beyond.heading, speed: 0 });
  hold(race);
  run(race, 60, { [player.id]: GAS });
  hold(race);
  assert.equal(player.progress.checkpointIndex, 0);
  assert.ok(positionOf(race, player.id) > positionOf(race, rival.id));
  assertBonus(player, 0);
});

test('destruirse antes de cumplir el intervalo no suma, tampoco al reaparecer (RN-04)', () => {
  const { race, player } = duel();
  place(race, player, 120, { lateral: -4, speed: CRASH_SPEED });
  rockAhead(race, player);
  for (let i = 0; i < 10 && player.status !== ParticipantStatus.DESTRUIDO; i++) step(race, { [player.id]: GAS });
  assert.equal(player.status, ParticipantStatus.DESTRUIDO);
  hold(race);
  assertBonus(player, 0, 'destruido');
  waitRespawn(race, player);
  hold(race);
  assert.equal(positionOf(race, player.id), 1, 'conserva el puesto');
  assertBonus(player, 0, 'tras reaparecer');
});

test('reaparecer no es un adelantamiento y pasar a un coche destruido sí (RN-04)', () => {
  const { race, player, rival } = duel();
  // El rival va por detrás del jugador, se estrella y reaparece: sigue por detrás.
  place(race, player, 140, { lateral: -4 });
  place(race, rival, 120, { lateral: 4, speed: CRASH_SPEED });
  rockAhead(race, rival);
  settle(race);
  for (let i = 0; i < 10 && rival.status !== ParticipantStatus.DESTRUIDO; i++) step(race, { [rival.id]: GAS });
  assert.equal(rival.status, ParticipantStatus.DESTRUIDO);
  waitRespawn(race, rival);
  hold(race);
  assert.ok(positionOf(race, rival.id) > positionOf(race, player.id));
  assertBonus(rival, 0, 'al reaparecer');
  assertBonus(player, 0, 'el otro tampoco');

  const second = duel();
  place(second.race, second.rival, 120, { lateral: 4, speed: CRASH_SPEED });
  rockAhead(second.race, second.rival);
  settle(second.race);
  for (let i = 0; i < 10 && second.rival.status !== ParticipantStatus.DESTRUIDO; i++) {
    step(second.race, { [second.rival.id]: GAS });
  }
  place(second.race, second.player, 160, { lateral: -4 });
  hold(second.race);
  assertBonus(second.player, 1, 'pasa a los restos');
});

test('pasar a un coche doblado no suma: no se gana puesto (RN-02)', () => {
  const { race, player, rival } = duel();
  place(race, player, 40, { lateral: -4, laps: 1 });
  settle(race);
  place(race, player, 60, { lateral: -4, laps: 1 });
  hold(race);
  assertBonus(player, 0);
  assertBonus(rival, 0);
});

test('quien cruza la meta final antes de cumplir el intervalo ya no suma (puntuación cerrada)', () => {
  const { race, player, rival } = duel(CONFIG, 1);
  place(race, rival, race.track.length - 30, { lateral: 4 });
  place(race, player, race.track.length - 40, { lateral: -4 });
  settle(race);
  place(race, player, race.track.length - 3, { lateral: -4, speed: 30 });
  for (let i = 0; i < 120 && !player.finished; i++) step(race, { [player.id]: GAS });
  assert.ok(player.finished);
  const closed = player.score;
  hold(race);
  assert.equal(player.score, closed);
  assertBonus(player, 0);
  assertBonus(rival, 0);
});

test('el intervalo solo avanza con la simulación y no depende de los FPS', () => {
  const { race, player } = duel();
  place(race, player, 60, { lateral: -4 });
  step(race);
  for (let i = 0; i < 3 * HOLD_STEPS; i++) step(race, {}, CONFIG, 0);
  assertBonus(player, 0, 'sin tiempo simulado');
  const dt = 2 * DT;
  for (let i = 0; i < HOLD_STEPS / 2 - 1; i++) step(race, {}, CONFIG, dt);
  assertBonus(player, 0, 'antes del intervalo a 30 FPS');
  step(race, {}, CONFIG, dt);
  assertBonus(player, 1, 'al cumplirlo a 30 FPS');
});

test('en la parrilla y la cuenta atrás no hay adelantamientos', () => {
  const race = createRaceFromSetup(CONFIG, { carModelId: 'rayo', trackId: 'llanura', laps: 3 }, createSeededRandom(1));
  for (let i = 0; i < 100; i++) stepRace(race, held(race), DT, CONFIG);
  while (!stepRace(race, held(race), DT, CONFIG).started);
  for (let i = 0; i < 2 * HOLD_STEPS; i++) stepRace(race, held(race), DT, CONFIG);
  for (const participant of race.participants) assertBonus(participant, 0);
});

test('la bonificación, el intervalo y el máximo por rival salen de la configuración', () => {
  const config = { ...CONFIG, scoring: { ...SCORING, overtakeBonus: 7, overtakeHoldTime: 0.5, overtakeMaxPerRival: 2 } };
  const { race, player, rival } = duel(config);
  let along = 60;
  for (let i = 0; i < 6; i++, along += 10) {
    const car = i % 2 === 0 ? player : rival;
    place(race, car, along, { lateral: car === player ? -4 : 4 });
    hold(race, config);
  }
  assertBonus(player, 2, 'jugador', 7);
  assertBonus(rival, 2, 'rival', 7);
});

test('el HUD suma la bonificación una sola vez a los puntos del jugador (RF-047)', () => {
  const { race, player } = duel();
  const shown = () => hudTexts(buildHudData(race, CONFIG.race.countdown), CONFIG.ui.hud).points;
  const text = (points) => CONFIG.ui.hud.pointsFormat.replace('{points}', points);
  place(race, player, 60, { lateral: -4 });
  step(race);
  const positionPoints = SCORING.positionPoints[positionOf(race, player.id) - 1];
  assert.equal(shown(), text(positionPoints));
  hold(race);
  assert.equal(shown(), text(positionPoints + BONUS));
  run(race, HOLD_STEPS);
  assert.equal(shown(), text(positionPoints + BONUS));
});

test('en carreras completas hay adelantamientos y nadie supera el máximo por rival', () => {
  for (const [trackId, seed] of [['llanura', 1], ['ribera', 2]]) {
    const race = createRaceFromSetup(CONFIG, { carModelId: 'rayo', trackId, laps: 3 }, createSeededRandom(seed));
    const drive = playerPilot(race, seed, DT);
    for (let i = 0; i < 60 * 600 && !race.participants.every((p) => p.finished); i++) {
      stepRace(race, { [race.player.id]: drive() }, DT, CONFIG);
    }
    assert.ok(race.participants.every((p) => p.finished), `${trackId}: todos llegan`);
    assert.ok(race.participants.some((p) => p.score.overtakes > 0), `${trackId}: hay adelantamientos`);
    for (const participant of race.participants) {
      assertBonus(participant, participant.score.overtakes);
      assert.ok(participant.score.overtakes <= 9 * SCORING.overtakeMaxPerRival, participant.id);
    }
  }
});
