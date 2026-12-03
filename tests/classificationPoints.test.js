// Puntos de cada piloto en la clasificación final, con los provisionales señalados (RF-054, RF-051, RF-056,
// RN-05, RN-06, CA-08).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config/config.js';
import { buildFinalClassification } from '../src/logic/estimation.js';
import { buildHudData, hudTexts } from '../src/logic/hudData.js';
import { buildRaceResults, resultsTexts } from '../src/logic/raceResults.js';
import { awardFastLap, awardOvertake, createScore, penalizeAccident, scorePosition } from '../src/logic/scoring.js';
import { ResultsScreen } from '../src/ui/resultsScreen.js';
import { DT, NONE } from './helpers/accidents.js';
import { findByClass, withFakeDocument } from './helpers/fakeDocument.js';
import { finishedSession } from './helpers/finishedSession.js';

const SCORING = CONFIG.scoring;
const RESULTS = CONFIG.ui.results;
const PROVISIONAL = RESULTS.classification.provisionalLabel;
const TABLE = SCORING.positionPoints;

/** Puntuación con los eventos indicados, en vivo en `position` o cerrada si ha llegado. */
function scored({ position, overtakes = 0, fastLaps = 0, accidents = 0, finished = false }) {
  let score = createScore();
  for (let i = 0; i < overtakes; i++) score = awardOvertake(score, SCORING);
  for (let i = 0; i < fastLaps; i++) score = awardFastLap(score, SCORING);
  for (let i = 0; i < accidents; i++) score = penalizeAccident(score, SCORING);
  return scorePosition(score, position, finished, SCORING);
}

/** Participante mínimo para clasificar: `speed` es su ritmo reciente. */
const entry = (id, gridIndex, score, { progress = 0, speed = 20, finishTime = null } = {}) => ({
  id,
  name: id,
  isPlayer: id === 'player',
  gridIndex,
  finished: finishTime !== null,
  finishTime,
  progress: { progress },
  pace: { speed },
  score,
});

const fakeRace = (participants) => ({
  participants,
  totalLaps: 2,
  track: { length: 1000 },
  clock: { raceTime: 100 },
});

/** Puntos de RN-06 a partir de las veces que ha ocurrido cada evento y del puesto de la tabla. */
const formula = (position, { overtakes, fastLaps, accidents }) =>
  (TABLE[position - 1] ?? 0) +
  overtakes * SCORING.overtakeBonus +
  fastLaps * SCORING.fastLapBonus -
  accidents * SCORING.accidentPenalty;

test('un piloto llegado tiene los puntos de su puesto más bonificaciones menos penalizaciones (RN-06)', () => {
  const events = { overtakes: 3, fastLaps: 1, accidents: 2 };
  const winner = scored({ position: 1, finished: true, ...events });
  const rows = buildFinalClassification(
    fakeRace([entry('player', 0, winner, { finishTime: 90 })]),
    CONFIG.estimation,
    SCORING,
  );
  assert.equal(rows[0].points, formula(1, events));
  assert.equal(rows[0].points, winner.points);
});

test('un piloto estimado recibe los puntos de su puesto proyectado, no los del puesto en vivo', () => {
  const events = { overtakes: 2, fastLaps: 1, accidents: 1 };
  // En vivo va 2.º por progreso, pero por ritmo se proyecta 3.º; el otro, al revés.
  const slow = scored({ position: 2, ...events });
  const fast = scored({ position: 3, accidents: 20 });
  const participants = [
    entry('player', 0, scored({ position: 1, finished: true }), { finishTime: 100, progress: 2000 }),
    entry('slow', 1, slow, { progress: 1500, speed: 10 }), // 100 + 500 / 10 = 150
    entry('fast', 2, fast, { progress: 1000, speed: 40 }), // 100 + 1000 / 40 = 125
  ];
  const rows = buildFinalClassification(fakeRace(participants), CONFIG.estimation, SCORING);
  assert.deepEqual(
    rows.map((row) => [row.id, row.estimated, row.points]),
    [
      ['player', false, formula(1, { overtakes: 0, fastLaps: 0, accidents: 0 })],
      ['fast', true, formula(2, { overtakes: 0, fastLaps: 0, accidents: 20 })],
      ['slow', true, formula(3, events)],
    ],
  );
  assert.ok(rows[1].points < 0, 'los puntos pueden quedar en negativo');
  assert.equal(participants[1].score, slow, 'la proyección no toca la puntuación del participante');
  assert.equal(participants[2].score, fast);

  const other = { ...SCORING, positionPoints: [7, 6, 5] };
  const changed = buildFinalClassification(fakeRace(participants), CONFIG.estimation, other);
  assert.equal(changed[1].points, 6 - 20 * SCORING.accidentPenalty, 'la tabla de puntos sale de la configuración');
});

test('CA-08 de extremo a extremo: los diez tienen puntos, los estimados son provisionales y la tabla no cambia', () => {
  const { race, session } = finishedSession({ trackId: 'sierra' });
  const results = buildRaceResults(race);
  const rows = results.classification;
  const view = resultsTexts(results, RESULTS);
  assert.equal(rows.length, 10);
  assert.ok(rows.some((row) => row.estimated), 'hay rivales aún en pista');
  assert.ok(rows.some((row) => !row.estimated && !row.isPlayer), 'algún rival ha llegado');
  assert.ok(race.participants.some((p) => p.score.overtakes + p.score.fastLaps > 0), 'hay bonificaciones');

  for (const [index, row] of rows.entries()) {
    const participant = race.participants.find((p) => p.id === row.id);
    assert.equal(row.points, formula(row.position, participant.score), row.id);
    assert.equal(participant.finished, !row.estimated);
    assert.equal(view.classification[index].pointsText, String(row.points));
    assert.equal(view.classification[index].provisionalText, row.estimated ? PROVISIONAL : '', row.id);
  }

  // El total del jugador coincide con su desglose y con el valor del HUD (RF-056).
  const own = view.classification.find((row) => row.isPlayer);
  assert.equal(own.provisionalText, '');
  assert.equal(own.pointsText, view.score.totalText);
  const hudPoints = () => hudTexts(buildHudData(race, CONFIG.race.countdown), CONFIG.ui.hud).points;
  const expectedHud = CONFIG.ui.hud.pointsFormat.replace('{points}', own.pointsText);
  assert.equal(hudPoints(), expectedHud);

  // Los rivales siguen corriendo de fondo: su puntuación cambia, pero la de la tabla ya está fijada.
  const points = rows.map((row) => row.points);
  const pending = rows.filter((row) => row.estimated).map((row) => race.participants.find((p) => p.id === row.id));
  const before = pending.map((participant) => participant.score);
  for (let i = 0; i < 60 * 60; i++) session.step(DT, { player: NONE });
  assert.ok(pending.some((participant, index) => participant.score !== before[index]), 'su puntuación en vivo cambia');
  assert.deepEqual(buildRaceResults(race).classification.map((row) => row.points), points);
  assert.deepEqual(resultsTexts(buildRaceResults(race), RESULTS), view);
  assert.equal(hudPoints(), expectedHud);
});

test('al repetir o volver al menú, los puntos empiezan de cero', () => {
  const { machine, session, race } = finishedSession();
  assert.ok(race.finalClassification.some((row) => row.points !== 0));
  machine.repeatRace();
  assert.equal(session.race.finalClassification, null);
  assert.ok(session.race.participants.every((participant) => participant.score.points === 0));

  const again = finishedSession();
  again.machine.backToMenu();
  again.machine.openSelection();
  again.machine.startRace();
  assert.equal(again.session.race.finalClassification, null);
  assert.ok(again.session.race.participants.every((participant) => participant.score.points === 0));
});

test('la pantalla muestra los puntos de cada fila y la marca de provisional, con textos de la configuración', () => {
  const labels = { pointsHeader: 'Pts', provisionalLabel: 'sin confirmar' };
  const config = { ...RESULTS, classification: { ...RESULTS.classification, ...labels } };
  const results = buildRaceResults(finishedSession().race);
  const view = resultsTexts(results, config);
  withFakeDocument((container) => {
    const screen = new ResultsScreen(container, config, { onRepeat() {}, onMenu() {} });
    screen.show(view);
    const headings = findByClass(container, 'results__headings')[0].children.map((cell) => cell.textContent);
    assert.equal(headings[4], labels.pointsHeader);
    const cells = findByClass(container, 'results__row').map((row) => row.children.map((cell) => cell.textContent));
    assert.deepEqual(
      cells.map((row) => row.slice(4)),
      results.classification.map((row) => [String(row.points), row.estimated ? `${RESULTS.classification.provisionalSymbol} ${labels.provisionalLabel}` : '']),
    );
    assert.ok(cells.every((row) => row.length === headings.length));
  });
});
