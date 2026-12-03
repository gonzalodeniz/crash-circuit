// Claridad de la clasificación, los puntos y los tiempos estimados (RF-054, RF-055, RF-047, RF-027, RN-05,
// RN-06): marcas con símbolo, leyenda, desglose que suma y formatos coherentes entre el HUD y los resultados.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { CONFIG } from '../src/config/config.js';
import { buildHudData, hudTexts } from '../src/logic/hudData.js';
import { buildRaceResults, resultsTexts } from '../src/logic/raceResults.js';
import { awardFastLap, awardOvertake, createScore, penalizeAccident, scorePosition } from '../src/logic/scoring.js';
import { ResultsScreen } from '../src/ui/resultsScreen.js';
import { allElements, findByClass, withFakeDocument } from './helpers/fakeDocument.js';
import { finishedSession } from './helpers/finishedSession.js';

const RESULTS = CONFIG.ui.results;
const MARKS = RESULTS.classification;
const LEGEND = RESULTS.legend;
const TIME_FORMAT = /^\d{2}:\d{2}\.\d{2}$/;
const ESTIMATED_MARK = `${MARKS.estimatedSymbol} ${MARKS.estimatedLabel}`;
const PROVISIONAL_MARK = `${MARKS.provisionalSymbol} ${MARKS.provisionalLabel}`;

const { race } = finishedSession();
const results = buildRaceResults(race);
const view = resultsTexts(results, RESULTS);
assert.ok(view.classification.some((row) => row.estimated), 'la carrera de la prueba deja rivales en pista');
assert.ok(view.classification.some((row) => !row.estimated), 'y también llegados');

/** La misma clasificación con todos los tiempos reales (el jugador llega el último). */
function allRealResults() {
  const classification = results.classification.map((row) => ({ ...row, estimated: false }));
  return { ...results, classification };
}

/** Pantalla con los resultados mostrados y su contenedor. */
function withScreen(data, config, run) {
  withFakeDocument((container) => {
    const screen = new ResultsScreen(container, config, { onRepeat() {}, onNewRace() {}, onMenu() {} });
    screen.show(resultsTexts(data, config));
    run(container);
  });
}

/** Líneas de la leyenda que se ven: las sobrantes se ocultan en vez de borrarse. */
const shownLegendLines = (container) =>
  findByClass(container, 'results__legend-list')[0].children.filter((item) => !item.hidden).map((item) => item.textContent);

test('un tiempo estimado lleva símbolo y la palabra «estimado»; uno real no lleva ninguna marca (RF-055, RF-027)', () => {
  for (const row of view.classification) {
    assert.equal(row.estimatedMarkText, row.estimated ? ESTIMATED_MARK : '', row.name);
    assert.equal(row.provisionalMarkText, row.estimated ? PROVISIONAL_MARK : '', row.name);
    assert.ok(!row.timeText.includes(MARKS.estimatedSymbol), 'el tiempo en sí no cambia de formato');
  }
  assert.ok(ESTIMATED_MARK.length > MARKS.estimatedLabel.length, 'más que la palabra: también un símbolo');
  assert.notEqual(MARKS.estimatedSymbol, MARKS.provisionalSymbol, 'cada marca tiene su símbolo');
});

test('la pantalla pone la marca junto a cada tiempo estimado y a sus puntos, y no junto a los reales', () => {
  withScreen(results, RESULTS, (container) => {
    const rows = findByClass(container, 'results__row');
    for (const [index, row] of rows.entries()) {
      const cells = row.children.map((cell) => cell.textContent);
      const expected = view.classification[index];
      assert.equal(cells[3], expected.estimated ? ESTIMATED_MARK : '', expected.name);
      assert.equal(cells[5], expected.estimated ? PROVISIONAL_MARK : '', expected.name);
      assert.equal(row.className.includes('results__row--estimated'), expected.estimated, 'y también el estilo');
    }
  });
});

test('los tiempos reales llegan antes que los estimados y ninguno estimado pierde su marca (RF-027, RN-02)', () => {
  const firstEstimated = view.classification.findIndex((row) => row.estimated);
  assert.ok(view.classification.slice(firstEstimated).every((row) => row.estimated));
  assert.ok(view.classification.slice(0, firstEstimated).every((row) => !row.estimated && row.estimatedMarkText === ''));
  const player = view.classification.find((row) => row.isPlayer);
  assert.equal(player.estimated, false, 'el jugador siempre tiene tiempo real');
  assert.equal(player.provisionalMarkText, '');
});

test('la leyenda explica «estimado» y «provisional» con sus símbolos, y está en la pantalla (RF-054, RN-05)', () => {
  assert.equal(view.legend.title, LEGEND.title);
  assert.equal(view.legend.lines.length, 2);
  assert.ok(view.legend.lines[0].startsWith(ESTIMATED_MARK));
  assert.ok(view.legend.lines[0].includes(LEGEND.estimatedText));
  assert.ok(view.legend.lines[1].startsWith(PROVISIONAL_MARK));
  assert.ok(view.legend.lines[1].includes(LEGEND.provisionalText));
  withScreen(results, RESULTS, (container) => {
    const [legend] = findByClass(container, 'results__legend');
    assert.ok(legend, 'la leyenda existe');
    const texts = allElements(legend).map((element) => element.textContent);
    assert.ok(texts.includes(LEGEND.title));
    for (const line of view.legend.lines) assert.ok(texts.includes(line), line);
    assert.deepEqual(shownLegendLines(container), view.legend.lines);
  });
});

test('con todos los tiempos reales, la leyenda lo dice y no hay marcas', () => {
  const data = allRealResults();
  const texts = resultsTexts(data, RESULTS);
  assert.deepEqual(texts.legend.lines, [LEGEND.allRealText]);
  assert.ok(texts.classification.every((row) => row.estimatedMarkText === '' && row.provisionalMarkText === ''));
  withScreen(data, RESULTS, (container) => {
    assert.deepEqual(shownLegendLines(container), [LEGEND.allRealText]);
  });
});

test('los símbolos, las palabras y la leyenda salen de la configuración', () => {
  const config = {
    ...RESULTS,
    classification: { ...MARKS, estimatedSymbol: '~', estimatedLabel: 'aprox.', provisionalSymbol: '?', provisionalLabel: 'sin cerrar' },
    legend: { ...LEGEND, title: 'Leyenda', format: '{mark} = {text}' },
  };
  const texts = resultsTexts(results, config);
  const estimated = texts.classification.find((row) => row.estimated);
  assert.equal(estimated.estimatedMarkText, '~ aprox.');
  assert.equal(estimated.provisionalMarkText, '? sin cerrar');
  assert.equal(texts.legend.title, 'Leyenda');
  assert.equal(texts.legend.lines[0], `~ aprox. = ${LEGEND.estimatedText}`);
  assert.equal(texts.legend.lines[1], `? sin cerrar = ${LEGEND.provisionalText}`);
});

// Valor numérico de un texto con signo («+15», «-20», «0», «55»).
const numeric = (text) => Number(text.replace('+', ''));

test('el desglose suma exactamente el total mostrado, con signo en bonificaciones y penalizaciones (RF-051, RN-06)', () => {
  const scores = [
    race.player.score,
    scorePosition(createScore(), 1, true, CONFIG.scoring),
    scorePosition(awardFastLap(awardOvertake(createScore(), CONFIG.scoring), CONFIG.scoring), 4, true, CONFIG.scoring),
    penalizeAccident(penalizeAccident(scorePosition(createScore(), 10, true, CONFIG.scoring), CONFIG.scoring), CONFIG.scoring),
  ];
  for (const score of scores) {
    const { score: texts } = resultsTexts({ ...results, score }, RESULTS);
    assert.equal(texts.rows.length, 4);
    const [position, overtakes, fastLaps, accidents] = texts.rows.map((row) => row.valueText);
    for (const bonus of [position, overtakes, fastLaps]) assert.match(bonus, /^(\+\d+|0)$/);
    assert.match(accidents, /^(-\d+|0)$/);
    const sum = numeric(position) + numeric(overtakes) + numeric(fastLaps) + numeric(accidents);
    assert.equal(String(sum), texts.totalText, JSON.stringify(score));
    assert.equal(texts.totalText, String(score.points));
  }
});

test('los nombres del desglose son los del manual de usuario', async () => {
  const manual = await readFile(new URL('../docs/user/MANUAL_USUARIO.md', import.meta.url), 'utf8');
  const names = view.score.rows.map((row) => row.label.replace(/ \(\d+\)$/, ''));
  assert.deepEqual(names, [
    RESULTS.score.positionLabel,
    RESULTS.score.overtakesLabel,
    RESULTS.score.fastLapsLabel,
    RESULTS.score.accidentsLabel,
  ]);
  for (const name of [...names, RESULTS.score.title, RESULTS.score.totalLabel, MARKS.estimatedLabel, MARKS.provisionalLabel]) {
    assert.ok(manual.includes(name), `el manual usa «${name}»`);
  }
});

test('todos los tiempos de los resultados tienen el formato mm:ss.cc (RF-045, RF-054)', () => {
  assert.match(view.timeText, TIME_FORMAT);
  assert.match(view.winnerTime, TIME_FORMAT);
  for (const row of view.classification) assert.match(row.timeText, TIME_FORMAT, row.name);
  assert.match(hudTexts(buildHudData(race, CONFIG.race.countdown), CONFIG.ui.hud).time, TIME_FORMAT);
});

test('la posición se escribe igual en el HUD y en los resultados: puesto/total (RF-043, RF-056)', () => {
  const hud = hudTexts(buildHudData(race, CONFIG.race.countdown), CONFIG.ui.hud);
  const shared = /(\d+)\/(\d+)$/;
  assert.match(hud.position, shared);
  assert.match(view.positionText, /^(\d+)\/(\d+)$/);
  assert.equal(view.positionText, `${results.player.position}/${results.player.total}`);
  assert.equal(CONFIG.ui.hud.positionFormat.endsWith(RESULTS.positionFormat), true, 'mismo formato de número');
});

test('los puntos del HUD avisan de que son provisionales y los de los resultados, según su tabla (RF-047, RN-06)', () => {
  const hud = hudTexts(buildHudData(race, CONFIG.race.countdown), CONFIG.ui.hud);
  assert.match(hud.points, /provisional/);
  assert.match(hud.points, /^Puntos -?\d+ /);
  const own = view.classification.find((row) => row.isPlayer);
  assert.equal(own.pointsText, view.score.totalText, 'tus puntos en la tabla son el total del desglose');
  assert.equal(own.provisionalMarkText, '', 'los tuyos son definitivos');
});

test('el HUD no cambia lo que cuenta: la posición y los puntos salen de la misma carrera', () => {
  const hudData = buildHudData(race, CONFIG.race.countdown);
  assert.equal(hudData.points, race.player.score.points);
  assert.equal(hudTexts(hudData, CONFIG.ui.hud).points, CONFIG.ui.hud.pointsFormat.replace('{points}', hudData.points));
});

test('la leyenda reutiliza sus elementos entre carreras, con o sin estimados (RNF-04)', () => {
  withFakeDocument((container) => {
    const screen = new ResultsScreen(container, RESULTS, { onRepeat() {}, onNewRace() {}, onMenu() {} });
    const count = () => allElements(container).length;
    screen.show(view);
    const withEstimated = count();
    screen.show(resultsTexts(allRealResults(), RESULTS));
    assert.equal(count(), withEstimated);
    assert.deepEqual(shownLegendLines(container), [LEGEND.allRealText]);
    screen.show(view);
    assert.equal(count(), withEstimated);
    assert.deepEqual(shownLegendLines(container), view.legend.lines);
  });
});
