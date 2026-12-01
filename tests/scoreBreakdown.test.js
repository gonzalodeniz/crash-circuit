// Desglose de la puntuación del jugador en la pantalla de resultados (RF-051, RF-047, RF-057, RN-06).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { CONFIG } from '../src/config/config.js';
import { GameState, GameStateMachine } from '../src/logic/gameState.js';
import { buildHudData, hudTexts } from '../src/logic/hudData.js';
import { createRace, stepRace } from '../src/logic/race.js';
import { buildRaceResults, resultsTexts } from '../src/logic/raceResults.js';
import { RaceSession } from '../src/logic/raceSession.js';
import { createSeededRandom } from '../src/logic/random.js';
import { awardFastLap, awardOvertake, createScore, penalizeAccident, scorePosition } from '../src/logic/scoring.js';
import { ResultsScreen } from '../src/ui/resultsScreen.js';
import { autopilot } from './helpers/autopilot.js';
import { DT } from './helpers/accidents.js';
import { playerPilot } from './helpers/playerPilot.js';

const SCORING = CONFIG.scoring;
const RESULTS = CONFIG.ui.results;
const TEXTS = RESULTS.score;
const MAX_STEPS = 60 * 900;

/** Carrera de una vuelta con el jugador solo, ya terminada. */
function finishedRace() {
  const race = createRace(CONFIG);
  for (let i = 0; i < MAX_STEPS && !race.player.finished; i++) {
    stepRace(race, { [race.player.id]: autopilot(race) }, DT, CONFIG);
  }
  assert.ok(race.player.finished);
  return race;
}

/** Textos del desglose de una puntuación cualquiera, con el resto de resultados de una carrera real. */
const race = finishedRace();
const breakdown = (score, config = RESULTS) => resultsTexts({ ...buildRaceResults(race), score }, config).score;

const label = (text, count) => TEXTS.countFormat.replace('{label}', text).replace('{count}', count);
const values = (view) => view.rows.map((row) => row.valueText);

function sampleScore() {
  let score = awardOvertake(awardOvertake(createScore(), SCORING), SCORING);
  score = awardFastLap(score, SCORING);
  score = penalizeAccident(score, SCORING);
  return scorePosition(score, 3, true, SCORING);
}

test('los resultados llevan la puntuación del jugador, la misma que muestra el HUD (RF-047, RF-051)', () => {
  const results = buildRaceResults(race);
  assert.equal(results.score, race.player.score);
  assert.equal(results.score.closed, true);
  assert.equal(results.score.position, results.player.position, 'puntos del puesto de llegada real');
  assert.equal(results.score.positionPoints, SCORING.positionPoints[results.player.position - 1]);
  const hud = hudTexts(buildHudData(race, CONFIG.race.countdown), CONFIG.ui.hud);
  const view = resultsTexts(results, RESULTS).score;
  assert.equal(hud.points, CONFIG.ui.hud.pointsFormat.replace('{points}', view.totalText));
});

test('el desglose tiene las cuatro partes y el total cumple la fórmula de RN-06', () => {
  const score = sampleScore();
  const view = breakdown(score);
  assert.deepEqual(
    view.rows.map((row) => row.label),
    [TEXTS.positionLabel, label(TEXTS.overtakesLabel, 2), label(TEXTS.fastLapsLabel, 1), label(TEXTS.accidentsLabel, 1)],
  );
  const position = SCORING.positionPoints[2];
  assert.deepEqual(values(view), [
    `+${position}`,
    `+${2 * SCORING.overtakeBonus}`,
    `+${SCORING.fastLapBonus}`,
    `-${SCORING.accidentPenalty}`,
  ]);
  assert.equal(Number(view.totalText), position + 2 * SCORING.overtakeBonus + SCORING.fastLapBonus - SCORING.accidentPenalty);
});

test('lo que vale cero aparece sin signo y el total puede ser negativo, como en el HUD', () => {
  const view = breakdown(penalizeAccident(createScore(), SCORING));
  assert.deepEqual(values(view), ['0', '0', '0', `-${SCORING.accidentPenalty}`]);
  assert.equal(view.totalText, String(-SCORING.accidentPenalty));
  assert.equal(view.rows[1].label, label(TEXTS.overtakesLabel, 0));
});

test('los textos del desglose salen de CONFIG.ui.results y no están fijos fuera', async () => {
  const keys = ['title', 'positionLabel', 'overtakesLabel', 'fastLapsLabel', 'accidentsLabel', 'totalLabel'];
  for (const key of [...keys, 'countFormat', 'bonusFormat', 'penaltyFormat']) {
    assert.equal(typeof TEXTS[key], 'string', key);
    assert.ok(TEXTS[key].length > 0, key);
  }
  for (const file of ['ui/resultsScreen.js', 'logic/raceResults.js']) {
    const source = await readFile(new URL(`../src/${file}`, import.meta.url), 'utf8');
    for (const key of keys) assert.ok(!source.includes(`'${TEXTS[key]}'`), `«${TEXTS[key]}» no está fijo en ${file}`);
  }
  const other = {
    ...RESULTS,
    score: { ...TEXTS, positionLabel: 'Puesto', countFormat: '{count}x {label}', bonusFormat: '{points} más' },
  };
  const view = breakdown(sampleScore(), other);
  assert.equal(view.rows[0].label, 'Puesto');
  assert.equal(view.rows[1].label, `2x ${TEXTS.overtakesLabel}`);
  assert.equal(view.rows[2].valueText, `${SCORING.fastLapBonus} más`);
});

/** DOM mínimo: lo que usa `ResultsScreen`. */
function fakeElement() {
  return {
    children: [],
    textContent: '',
    className: '',
    append(...nodes) {
      this.children.push(...nodes);
    },
    replaceChildren(...nodes) {
      this.children = nodes;
    },
    setAttribute() {},
    addEventListener() {},
    removeEventListener() {},
    focus() {},
    remove() {},
  };
}

test('la pantalla pinta el desglose que recibe y lo sustituye entero en la carrera siguiente', () => {
  const previous = globalThis.document;
  globalThis.document = { createElement: fakeElement };
  try {
    const container = fakeElement();
    const screen = new ResultsScreen(container, RESULTS, { onRepeat() {}, onMenu() {} });
    const all = (node) => [node, ...node.children.flatMap(all)];
    const find = (className) => all(container).filter((node) => node.className.split(' ').includes(className));
    const rows = () => find('results__score-row').map((row) => row.children.map((cell) => cell.textContent));
    const total = () => find('results__total')[0].children.map((cell) => cell.textContent);

    for (const score of [sampleScore(), createScore()]) {
      const view = resultsTexts({ ...buildRaceResults(race), score }, RESULTS);
      screen.show(view);
      assert.deepEqual(rows(), view.score.rows.map((row) => [row.label, row.valueText]));
      assert.deepEqual(total(), [TEXTS.totalLabel, view.score.totalText]);
    }
    assert.equal(rows().length, 4);
    assert.ok(all(container).some((node) => node.textContent === TEXTS.title));
  } finally {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  }
});

test('al volver al menú, la carrera siguiente empieza con los puntos y el desglose a cero (RF-057)', () => {
  const machine = new GameStateMachine();
  const session = new RaceSession(machine, CONFIG, { random: createSeededRandom(5) });
  machine.openSelection();
  machine.startRace();
  const first = session.race;
  const drive = playerPilot(first, 5, DT);
  for (let i = 0; i < MAX_STEPS && machine.state !== GameState.RESULTADOS; i++) {
    session.step(DT, { [first.player.id]: drive() });
  }
  assert.equal(machine.state, GameState.RESULTADOS);
  assert.notEqual(first.player.score.positionPoints, 0);

  machine.backToMenu();
  assert.equal(session.race, null);
  machine.openSelection();
  machine.startRace();
  assert.notEqual(session.race, first);
  assert.deepEqual(session.race.player.score, createScore());
  assert.throws(() => buildRaceResults(session.race), /solo existen cuando el jugador ha terminado/);
});
