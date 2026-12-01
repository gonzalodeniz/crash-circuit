// Puntuación por posición y penalización por accidentes (RF-047, RF-051, RF-053, RN-04, RN-06).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config/config.js';
import { GameState, GameStateMachine } from '../src/logic/gameState.js';
import { buildHudData, hudTexts } from '../src/logic/hudData.js';
import { ParticipantStatus, stepRace } from '../src/logic/race.js';
import { createRaceFromSetup } from '../src/logic/raceSetup.js';
import { RaceSession } from '../src/logic/raceSession.js';
import { createSeededRandom } from '../src/logic/random.js';
import { createScore, penalizeAccident, positionPointsFor, scorePosition } from '../src/logic/scoring.js';
import { positionOf } from '../src/logic/standings.js';
import { DT, PROTECTION_STEPS, held, openRace, place, rockAhead, step, waitRespawn } from './helpers/accidents.js';
import { playerPilot } from './helpers/playerPilot.js';

const SCORING = CONFIG.scoring;
const PENALTY = SCORING.accidentPenalty;
const GAS = Object.freeze({ accelerate: true, brake: false, left: false, right: false });
const CRASH_SPEED = CONFIG.impact.strongSpeed + 10;

/** La fórmula de RN-06 se cumple con los componentes registrados. */
function assertFormula(score, label) {
  assert.equal(
    score.points,
    score.positionPoints + score.overtakeBonus + score.fastLapBonus - score.accidentPenalty,
    label,
  );
}

/** Estrella un coche contra una roca a `along` metros de la meta con un golpe fuerte de verdad. */
function crash(race, car, along = 60, config = CONFIG) {
  place(race, car, along, { speed: CRASH_SPEED });
  rockAhead(race, car);
  for (let i = 0; i < 10 && car.status !== ParticipantStatus.DESTRUIDO; i++) step(race, { [car.id]: GAS }, config);
  assert.equal(car.status, ParticipantStatus.DESTRUIDO, `${car.id} se ha destruido`);
}

const newSetup = { carModelId: 'rayo', trackId: 'llanura', laps: 3 };

test('cada puesto da los puntos de la tabla de la configuración (RN-06)', () => {
  SCORING.positionPoints.forEach((points, index) => {
    assert.equal(positionPointsFor(index + 1, SCORING), points);
    const score = scorePosition(createScore(), index + 1, false, SCORING);
    assert.equal(score.positionPoints, points);
    assert.equal(score.points, points);
  });
});

test('la puntuación registra cada componente por separado y cumple la fórmula de RN-06', () => {
  const score = penalizeAccident(scorePosition(createScore(), 3, false, SCORING), SCORING);
  assert.deepEqual(
    { ...score },
    {
      position: 3,
      positionPoints: SCORING.positionPoints[2],
      overtakes: 0,
      overtakeBonus: 0,
      fastLaps: 0,
      fastLapBonus: 0,
      accidents: 1,
      accidentPenalty: PENALTY,
      closed: false,
      points: SCORING.positionPoints[2] - PENALTY,
    },
  );
  assert.ok(Object.isFrozen(score));
});

test('una puntuación cerrada no cambia y puede quedar en negativo', () => {
  const closed = scorePosition(createScore(), 2, true, SCORING);
  assert.equal(closed.closed, true);
  assert.equal(scorePosition(closed, 1, false, SCORING), closed);
  assert.equal(penalizeAccident(closed, SCORING), closed);

  let score = scorePosition(createScore(), 10, false, SCORING);
  score = penalizeAccident(penalizeAccident(score, SCORING), SCORING);
  assert.equal(score.points, SCORING.positionPoints[9] - 2 * PENALTY);
  assert.ok(score.points < 0);
});

test('antes de la salida los diez están a cero y desde la salida puntúa su puesto (RN-06)', () => {
  const race = createRaceFromSetup(CONFIG, newSetup, createSeededRandom(1));
  const zero = () => race.participants.every((p) => p.score.points === 0 && p.score.accidents === 0);
  assert.ok(zero());
  for (let i = 0; i < 30; i++) stepRace(race, held(race), DT, CONFIG);
  assert.ok(zero(), 'en la cuenta atrás no se puntúa');

  while (!stepRace(race, held(race), DT, CONFIG).started);
  assert.equal(race.participants.length, 10);
  for (const participant of race.participants) {
    const position = positionOf(race, participant.id);
    assert.equal(participant.score.position, position, participant.id);
    assert.equal(participant.score.points, SCORING.positionPoints[position - 1], participant.id);
  }
});

test('los puntos cambian al adelantar y al ser adelantado (RF-047)', () => {
  const race = openRace();
  const player = race.player;
  const rival = race.participants.find((p) => !p.isPlayer);
  place(race, player, 40, { lateral: -4 });
  place(race, rival, 50, { lateral: 4 });
  step(race);
  assert.equal(player.score.points, SCORING.positionPoints[1]);
  assert.equal(rival.score.points, SCORING.positionPoints[0]);

  place(race, player, 60, { lateral: -4 });
  step(race);
  assert.equal(player.score.points, SCORING.positionPoints[0]);
  assert.equal(rival.score.points, SCORING.positionPoints[1]);

  place(race, rival, 70, { lateral: 4 });
  step(race);
  assert.equal(player.score.points, SCORING.positionPoints[1]);
});

test('una destrucción resta una sola vez, aunque dure y reaparezca como siempre (RF-053, RN-04)', () => {
  const race = openRace();
  const player = race.player;
  place(race, player, 60);
  step(race);
  crash(race, player);
  assert.equal(player.score.accidents, 1);
  assert.equal(player.score.accidentPenalty, PENALTY);

  // Sigue pisando el acelerador contra la roca durante el bloqueo, la reaparición y la protección.
  waitRespawn(race, player);
  for (let i = 0; i < PROTECTION_STEPS; i++) step(race, { [player.id]: GAS });
  assert.equal(player.score.accidents, 1);
  assert.equal(player.score.accidentPenalty, PENALTY);
  assertFormula(player.score);
});

test('un choque de frente que dura varios pasos resta una vez a cada coche (RF-053)', () => {
  const race = openRace();
  const player = race.player;
  const rival = race.participants.find((p) => !p.isPlayer);
  place(race, player, 60, { speed: CRASH_SPEED });
  place(race, rival, 60 + race.car.length + 0.2, { speed: CRASH_SPEED });
  rival.heading += Math.PI;
  // Los dos siguen acelerando durante todo el accidente y el bloqueo.
  for (let i = 0; i < 120; i++) step(race, { [player.id]: GAS, [rival.id]: GAS });
  for (const car of [player, rival]) {
    assert.equal(car.status, ParticipantStatus.DESTRUIDO, car.id);
    assert.equal(car.score.accidents, 1, car.id);
    assert.equal(car.score.accidentPenalty, PENALTY, car.id);
  }
});

test('dos destrucciones restan dos veces (RF-053)', () => {
  const race = openRace();
  const player = race.player;
  crash(race, player);
  waitRespawn(race, player);
  for (let i = 0; i <= PROTECTION_STEPS; i++) step(race);
  assert.equal(player.protection, null);
  crash(race, player, 120);
  assert.equal(player.score.accidents, 2);
  assert.equal(player.score.accidentPenalty, 2 * PENALTY);
  assertFormula(player.score);
});

test('la penalización es la misma para los diez participantes (RN-06)', () => {
  for (let index = 0; index < 10; index++) {
    const race = openRace();
    const car = race.participants[index];
    crash(race, car);
    for (const participant of race.participants) {
      const expected = participant === car ? PENALTY : 0;
      assert.equal(participant.score.accidentPenalty, expected, `${car.id} / ${participant.id}`);
      assert.equal(
        participant.score.points,
        SCORING.positionPoints[positionOf(race, participant.id) - 1] - expected,
        `${car.id} / ${participant.id}`,
      );
    }
  }
});

test('la penalización no cambia vueltas, checkpoints ni la reaparición (RN-04)', () => {
  const free = { ...CONFIG, scoring: { ...SCORING, accidentPenalty: 0 } };
  const run = (config) => {
    const race = openRace('llanura', config);
    const player = race.player;
    place(race, player, 60, { laps: 1 });
    crash(race, player, 200, config);
    waitRespawn(race, player, config);
    return player;
  };
  const { score, ...penalized } = run(CONFIG);
  const { score: freeScore, ...unpenalized } = run(free);
  assert.deepEqual(penalized, unpenalized);
  assert.equal(freeScore.points - score.points, PENALTY);
});

test('al llegar queda fijo el puesto de llegada y una destrucción posterior no resta', () => {
  const race = openRace('llanura', CONFIG, 1);
  const player = race.player;
  const rival = race.participants.find((p) => !p.isPlayer);
  place(race, player, race.track.length - 40, { lateral: -4 });
  place(race, rival, race.track.length - 3, { lateral: 4, speed: 30 });
  for (let i = 0; i < 120 && !rival.finished; i++) step(race, { [rival.id]: GAS });
  assert.ok(rival.finished);
  assert.equal(rival.score.closed, true);
  assert.equal(rival.score.points, SCORING.positionPoints[0]);

  for (let i = 0; i < 600 && !player.finished; i++) step(race, { [player.id]: GAS });
  assert.ok(player.finished);
  assert.equal(player.score.closed, true);
  assert.equal(player.score.position, 2);
  // Solo los del puesto: al colocar los coches a mano también suma adelantamientos (`overtakes.test.js`).
  assert.equal(player.score.positionPoints, SCORING.positionPoints[1]);

  const closed = player.score;
  crash(race, player, 60);
  for (let i = 0; i < 30; i++) step(race);
  assert.equal(player.score, closed);
});

test('en carreras completas los diez puntúan con las mismas reglas y llegan a su puesto (RN-06)', () => {
  // Semillas con accidentes sin forzarlos.
  for (const [trackId, seed] of [['ribera', 1], ['sierra', 2], ['sierra', 3]]) {
    const race = createRaceFromSetup(CONFIG, { carModelId: 'rayo', trackId, laps: 3 }, createSeededRandom(seed));
    const drive = playerPilot(race, seed, DT);
    const destructions = Object.fromEntries(race.participants.map((p) => [p.id, 0]));
    for (let i = 0; i < 60 * 600 && !race.participants.every((p) => p.finished); i++) {
      const before = race.participants.map((p) => ({ status: p.status, finished: p.finished }));
      stepRace(race, { [race.player.id]: drive() }, DT, CONFIG);
      race.participants.forEach((p, index) => {
        const { status, finished } = before[index];
        if (!finished && status !== ParticipantStatus.DESTRUIDO && p.status === ParticipantStatus.DESTRUIDO) {
          destructions[p.id]++;
        }
        assertFormula(p.score, p.id);
      });
    }
    assert.ok(race.participants.every((p) => p.finished), `${trackId} ${seed}: todos llegan`);
    assert.ok(Object.values(destructions).some((count) => count > 0), `${trackId} ${seed}: hay accidentes`);
    race.standings.forEach((id, index) => {
      const { score } = race.participants.find((p) => p.id === id);
      assert.equal(score.position, index + 1, id);
      assert.equal(score.positionPoints, SCORING.positionPoints[index], id);
      assert.equal(score.accidents, destructions[id], id);
      assert.equal(score.accidentPenalty, destructions[id] * PENALTY, id);
    });
  }
});

test('la tabla y la penalización salen de la configuración', () => {
  const positionPoints = [10, 9, 8, 7, 6, 5, 4, 3, 2, 1];
  const config = { ...CONFIG, scoring: { ...SCORING, positionPoints, accidentPenalty: 3 } };
  const race = openRace('llanura', config);
  const player = race.player;
  crash(race, player, 60, config);
  assert.equal(player.score.points, positionPoints[positionOf(race, player.id) - 1] - 3);
});

test('el HUD muestra los puntos del jugador y se actualiza al destruirse (RF-047)', () => {
  const race = openRace();
  const player = race.player;
  const shown = () => hudTexts(buildHudData(race, CONFIG.race.countdown), CONFIG.ui.hud).points;
  const text = (points) => CONFIG.ui.hud.pointsFormat.replace('{points}', points);
  place(race, player, 60);
  step(race);
  const before = player.score.points;
  assert.equal(shown(), text(before));
  crash(race, player);
  assert.equal(shown(), text(before - PENALTY));
});

test('al repetir o elegir otra carrera la puntuación empieza de cero', () => {
  const stateMachine = new GameStateMachine();
  const session = new RaceSession(stateMachine, CONFIG, { random: createSeededRandom(1) });
  const assertZero = (label) => {
    for (const participant of session.race.participants) {
      assert.deepEqual({ ...participant.score }, { ...createScore() }, `${label}: ${participant.id}`);
    }
  };
  const dirty = () => {
    while (stateMachine.state !== GameState.EN_CARRERA) session.step(DT, {});
    session.race.player.score = penalizeAccident(session.race.player.score, SCORING);
    stateMachine.finishRace();
  };
  stateMachine.openSelection();
  stateMachine.startRace();
  assertZero('primera carrera');

  dirty();
  stateMachine.repeatRace();
  assertZero('repetir');

  dirty();
  stateMachine.backToMenu();
  stateMachine.openSelection();
  stateMachine.startRace();
  assertZero('otra carrera');
});
