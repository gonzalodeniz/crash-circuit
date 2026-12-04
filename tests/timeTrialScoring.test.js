// Puntuación y resultados de la contrarreloj (E9, #158; RF-072, RF-070 parcial, RN-10, CA-11, CA-12): la fórmula
// `points = sectionPoints + remainingTimeBonus - accidentPenalty` con los valores de la configuración, la
// bonificación por tiempo restante solo al completar la ruta (segundos enteros), los accidentes, el tráfico que no
// puntúa, los puntos del HUD durante la partida, la distancia válida recorrida (no crece al retroceder ni al atajar),
// la pantalla de resultados sin clasificación ni estimaciones, y repetir o elegir otra partida desde los resultados
// sin arrastrar nada. Sin navegador.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config/config.js';
import { crashIntoRocks } from '../src/dev/perfScenario.js';
import { GameMode } from '../src/logic/gameMode.js';
import { GameState, GameStateMachine } from '../src/logic/gameState.js';
import { buildTimeTrialHudData, raceHudTexts } from '../src/logic/hudData.js';
import { createProgress } from '../src/logic/progress.js';
import { ParticipantStatus } from '../src/logic/race.js';
import { ClockPhase, formatRaceTime } from '../src/logic/raceClock.js';
import { buildRaceResults, resultsTexts } from '../src/logic/raceResults.js';
import { RaceSession, SelectionStep } from '../src/logic/raceSession.js';
import { createSeededRandom } from '../src/logic/random.js';
import { createTimeTrial, routeDistance, stepTimeTrial } from '../src/logic/timeTrial.js';
import { TimeTrialOutcome } from '../src/logic/timeTrialClock.js';
import { buildTimeTrialResults, timeTrialResultsTexts } from '../src/logic/timeTrialResults.js';
import { scoreTimeTrial, timeTrialScore, wholeSeconds } from '../src/logic/timeTrialScoring.js';
import { pointAtDistance, routeSectionCount } from '../src/logic/track.js';
import { ResultsScreen } from '../src/ui/resultsScreen.js';
import { DT, NONE } from './helpers/accidents.js';
import { autopilot } from './helpers/autopilot.js';
import { openGame } from './helpers/connectedGame.js';
import { finishedSession } from './helpers/finishedSession.js';
import { findByClass, withFakeDocument, withFakeWindow } from './helpers/fakeDocument.js';

const SCORING = CONFIG.timeTrial.scoring;
const TEXTS = CONFIG.ui.timeTrialResults;
const COUNTDOWN_STEPS = Math.ceil((CONFIG.race.countdown.steps * CONFIG.race.countdown.stepDuration) / DT) + 1;
const SECTIONS = CONFIG.timeTrial.sectionCount;

/** Contrarreloj sin sesión, ya con la salida dada y sin tráfico (sus choques se prueban aparte). */
function runningTrial(routeId = 'acantilado') {
  const trial = createTimeTrial(CONFIG, 'trueno', routeId, createSeededRandom(4));
  for (let i = 0; i < COUNTDOWN_STEPS; i++) stepTimeTrial(trial, { player: NONE }, DT, CONFIG);
  assert.equal(trial.clock.phase, ClockPhase.RUNNING);
  trial.traffic.vehicles = [];
  trial.traffic.density = 0;
  return trial;
}

/** Coloca al jugador a `along` metros de la ruta, mirando hacia la meta (`reverse`: hacia la salida). */
function placePlayer(trial, along, { reverse = false } = {}) {
  const center = pointAtDistance(trial.track, along);
  Object.assign(trial.player, {
    x: center.x, z: center.z, heading: center.heading + (reverse ? Math.PI : 0), speed: 1, surfaceSample: null,
  });
}

const stepOnce = (trial) => stepTimeTrial(trial, { player: NONE }, DT, CONFIG);

/** Lleva al jugador metro a metro de `from` a `to` (hacia atrás si `to < from`), un paso por metro. */
function drive(trial, from, to, step = stepOnce) {
  const sign = Math.sign(to - from);
  for (let d = from; sign * (to - d) >= 0 && !trial.player.finished; d += sign) {
    placePlayer(trial, d, { reverse: sign < 0 });
    step(trial);
  }
}

/** Puntos que debe mostrar el HUD durante la partida: tramos menos accidentes (RN-10). */
const livePoints = (trial) => trial.timer.sections * SCORING.sectionPoints - trial.player.score.accidents * SCORING.accidentPenalty;

/** Destruye al jugador contra una roca y espera a que reaparezca. */
function crashAndRespawn(trial, step = stepOnce) {
  crashIntoRocks(trial, [trial.player], () => step(trial), CONFIG);
  assert.equal(trial.player.status, ParticipantStatus.DESTRUIDO);
  for (let i = 0; i < 600 && trial.player.status === ParticipantStatus.DESTRUIDO; i++) step(trial);
  assert.equal(trial.player.status, ParticipantStatus.EN_CARRERA);
}

/** Texto de lo que se ve: sin los elementos ocultos ni lo que contienen. */
function visibleText(element) {
  if (element.hidden) return '';
  if (element.children.length === 0) return element.textContent ?? '';
  return element.children.map(visibleText).join(' ');
}

// ---------------------------------------------------------------------------------------------------------
// La fórmula (RN-10).

test('los tres componentes están en la configuración con las propuestas de la sección 4', () => {
  assert.deepEqual({ ...SCORING }, { sectionPoints: 100, remainingTimeBonus: 5, accidentPenalty: 10 });
});

test('ruta completada: tramos + segundos enteros restantes - accidentes, con cada componente por separado', () => {
  const facts = { sections: 5, accidents: 2, outcome: TimeTrialOutcome.ROUTE_COMPLETED, remaining: 12.7 };
  assert.deepEqual(timeTrialScore(facts, SCORING), {
    sections: 5, sectionPoints: 500, bonusSeconds: 12, remainingTimeBonus: 60, accidents: 2, accidentPenalty: 20, points: 540,
  });
});

test('la bonificación por tiempo restante solo existe al completar la ruta: con «Tiempo agotado» o en marcha vale 0', () => {
  const base = { sections: 2, accidents: 1, remaining: 7.5 };
  for (const outcome of [TimeTrialOutcome.TIME_UP, null]) {
    const score = timeTrialScore({ ...base, outcome }, SCORING);
    assert.equal(score.bonusSeconds, 0);
    assert.equal(score.remainingTimeBonus, 0);
    assert.equal(score.points, 2 * 100 - 10);
  }
});

test('tiempo restante con decimales: se cuentan los segundos enteros, redondeando hacia abajo', () => {
  const completed = (remaining) => timeTrialScore({ sections: 5, accidents: 0, outcome: TimeTrialOutcome.ROUTE_COMPLETED, remaining }, SCORING);
  assert.equal(completed(12.999).bonusSeconds, 12);
  assert.equal(completed(12).bonusSeconds, 12);
  assert.equal(completed(0.4).remainingTimeBonus, 0, 'menos de un segundo no puntúa');
  assert.equal(completed(99).remainingTimeBonus, 99 * 5, 'el tope del reloj');
  // Un 12 guardado como 11,999… por la suma de pasos sigue siendo 12 s, como lo muestra el HUD.
  assert.equal(wholeSeconds(12 - 1e-9), 12);
  assert.equal(wholeSeconds(-0.5), 0);
  for (const points of [completed(12.999).points, completed(3.25).points]) assert.ok(Number.isInteger(points));
});

test('varios accidentes restan cada uno una vez y el total puede quedar en negativo', () => {
  const score = timeTrialScore({ sections: 0, accidents: 3, outcome: TimeTrialOutcome.TIME_UP, remaining: 0 }, SCORING);
  assert.equal(score.accidentPenalty, 30);
  assert.equal(score.points, -30);
});

test('los valores salen de la configuración: con otros, otra puntuación', () => {
  const params = { sectionPoints: 7, remainingTimeBonus: 3, accidentPenalty: 2 };
  const score = timeTrialScore({ sections: 4, accidents: 1, outcome: TimeTrialOutcome.ROUTE_COMPLETED, remaining: 10.2 }, params);
  assert.equal(score.points, 4 * 7 + 10 * 3 - 2);
  // Y la partida usa los de `timeTrial.scoring`.
  const config = structuredClone(CONFIG);
  config.timeTrial.scoring.sectionPoints = 7;
  const trial = createTimeTrial(config, 'rayo', 'bahia', createSeededRandom(1));
  for (let i = 0; i < COUNTDOWN_STEPS; i++) stepTimeTrial(trial, { player: NONE }, DT, config);
  trial.traffic.vehicles = [];
  trial.traffic.density = 0;
  const gate = trial.track.checkpoints[0].distance;
  drive(trial, gate - 5, gate + 3, (t) => stepTimeTrial(t, { player: NONE }, DT, config));
  assert.equal(trial.score.sectionPoints, 7);
});

// ---------------------------------------------------------------------------------------------------------
// La partida: HUD en vivo, accidentes, tráfico y final.

test('durante la partida el HUD muestra tramos menos accidentes, una vez por tramo y por destrucción', () => {
  const trial = runningTrial();
  const { checkpoints, start } = trial.track;
  assert.equal(buildTimeTrialHudData(trial, CONFIG).points, 0, 'a cero al empezar');
  const seen = [];
  const record = (t) => {
    stepOnce(t);
    const { points } = buildTimeTrialHudData(t, CONFIG);
    assert.equal(points, livePoints(t), 'el HUD coincide con tramos y accidentes');
    assert.equal(raceHudTexts(t, CONFIG).points, CONFIG.ui.hud.pointsFormat.replace('{points}', String(points)));
    if (seen.at(-1) !== points) seen.push(points);
  };
  // Primer tramo; vuelta atrás y otra vez adelante sobre el mismo checkpoint: no suma dos veces.
  const first = checkpoints[0].distance;
  drive(trial, start.distance, first + 5, record);
  drive(trial, first + 4, first - 5, record);
  drive(trial, first - 4, first + 5, record);
  assert.deepEqual(seen, [0, 100]);
  // Un accidente grave resta una vez, aunque dure el bloqueo.
  crashAndRespawn(trial, record);
  assert.deepEqual(seen, [0, 100, 90]);
  assert.equal(trial.score.accidents, 1);
  // Segundo tramo.
  const second = checkpoints[1].distance;
  drive(trial, trial.player.progress.lapDistance, second + 3, record);
  assert.deepEqual(seen, [0, 100, 90, 190]);
  assert.equal(trial.score.remainingTimeBonus, 0, 'la bonificación por tiempo no llega hasta completar la ruta');
});

test('CA-11: al completar la ruta se suma la bonificación por los segundos enteros que quedan y la puntuación queda fija', () => {
  const trial = runningTrial();
  const { checkpoints, start, finish } = trial.track;
  drive(trial, start.distance, checkpoints[0].distance + 20);
  crashAndRespawn(trial);
  drive(trial, trial.player.progress.lapDistance, finish.distance + 5);
  assert.equal(trial.timer.outcome, TimeTrialOutcome.ROUTE_COMPLETED);
  const { remaining } = trial.timer;
  assert.ok(remaining > 1, 'con tiempo de sobra');
  const expected = SECTIONS * SCORING.sectionPoints + Math.floor(remaining) * SCORING.remainingTimeBonus - SCORING.accidentPenalty;
  assert.equal(trial.score.points, expected);
  assert.equal(trial.score.sections, SECTIONS);
  assert.equal(trial.score.bonusSeconds, Math.floor(remaining));
  assert.equal(trial.score.accidents, 1);
  assert.equal(trial.distance, finish.distance - start.distance, 'toda la ruta');
  // Fija aunque el coche siga rodando por inercia y vuelva a chocar.
  const frozen = { score: trial.score, distance: trial.distance };
  crashIntoRocks(trial, [trial.player], () => stepOnce(trial), CONFIG);
  for (let i = 0; i < 120; i++) stepOnce(trial);
  assert.deepEqual({ score: trial.score, distance: trial.distance }, frozen);
  assert.deepEqual(buildTimeTrialResults(trial).score, frozen.score);
});

test('CA-12: con «Tiempo agotado» no hay bonificación por tiempo; cuentan los tramos completados y los accidentes', () => {
  const trial = runningTrial('cumbre');
  const gate = trial.track.checkpoints[0].distance;
  drive(trial, trial.track.start.distance, gate + 10);
  crashAndRespawn(trial);
  for (let i = 0; i < 60 * 200 && trial.timer.outcome === null; i++) stepOnce(trial);
  assert.equal(trial.timer.outcome, TimeTrialOutcome.TIME_UP);
  assert.deepEqual(trial.score, timeTrialScore({ sections: 1, accidents: 1, outcome: TimeTrialOutcome.TIME_UP, remaining: 0 }, SCORING));
  assert.equal(trial.score.points, 100 - 10);
  assert.equal(trial.score.remainingTimeBonus, 0);
});

test('esquivar o golpear tráfico no da puntos: solo cuentan tramos, reloj y destrucciones', () => {
  // La puntuación no lee nada del tráfico: con o sin coches alrededor, y con golpes registrados, es la misma.
  const trial = runningTrial();
  drive(trial, trial.track.start.distance, trial.track.checkpoints[0].distance + 5);
  const score = scoreTimeTrial(trial, SCORING);
  const withTraffic = { ...trial, trafficHits: [{ id: 'traffic-1', severity: 'STRONG', destroyed: true }], traffic: { ...trial.traffic, vehicles: [{}, {}], wrecks: [{}] } };
  assert.deepEqual(scoreTimeTrial(withTraffic, SCORING), score);
  // Una partida con tráfico real, conducida con piloto automático: los puntos son siempre los tramos menos las
  // destrucciones. Los choques forzados con el tráfico están en `trafficCollisions.test.js`.
  const busy = createTimeTrial(CONFIG, 'rayo', 'cumbre', createSeededRandom(9));
  for (let i = 0; i < 60 * 40 && busy.timer.outcome === null; i++) {
    stepTimeTrial(busy, { player: autopilot(busy, busy.player, { lookahead: 12, topSpeed: 20, cornerSpeed: 10 }) }, DT, CONFIG);
    assert.equal(busy.score.points, livePoints(busy));
  }
  assert.ok(busy.traffic.vehicles.length > 0, 'hay tráfico en la ruta');
  assert.ok(busy.timer.sections > 0, 'ha completado algún tramo');
});

// ---------------------------------------------------------------------------------------------------------
// Distancia válida recorrida (RF-072).

test('la distancia recorrida crece al avanzar y no aumenta al retroceder ni al volver a pasar por lo recorrido', () => {
  const trial = runningTrial();
  const { start, checkpoints } = trial.track;
  assert.ok(trial.distance < 1e-6, 'cero en la salida');
  assert.ok(checkpoints[0].distance > start.distance + 200);
  drive(trial, start.distance, start.distance + 200);
  const ahead = trial.distance;
  assert.ok(Math.abs(ahead - 200) < 2, `unos 200 m (${ahead})`);
  // Marcha atrás: no aumenta ni disminuye.
  drive(trial, start.distance + 199, start.distance + 120);
  assert.equal(trial.distance, ahead);
  // Volver a avanzar por lo ya recorrido no suma de nuevo.
  drive(trial, start.distance + 121, start.distance + 200);
  assert.ok(Math.abs(trial.distance - ahead) < 1, 'sin contar dos veces el mismo tramo');
  // La distancia es la del progreso válido (RN-08): cruzar en orden el primer checkpoint la lleva hasta él.
  drive(trial, start.distance + 200, checkpoints[0].distance + 10);
  assert.ok(trial.distance >= checkpoints[0].distance - start.distance);
});

test('la distancia nunca pasa de la longitud de la salida a la meta y queda fija al terminar', () => {
  const trial = runningTrial('cumbre');
  const { start, finish } = trial.track;
  assert.equal(routeDistance(trial.track, { progress: start.distance - 50 }), 0);
  assert.equal(routeDistance(trial.track, { progress: trial.track.length }), finish.distance - start.distance);
  drive(trial, start.distance, start.distance + 300);
  trial.timer = { ...trial.timer, remaining: DT / 2 };
  stepOnce(trial);
  assert.equal(trial.timer.outcome, TimeTrialOutcome.TIME_UP);
  const distance = trial.distance;
  // Tras el final el coche rueda por inercia: la distancia de los resultados no cambia.
  Object.assign(trial.player, { speed: 20 });
  for (let i = 0; i < 120; i++) stepOnce(trial);
  assert.equal(trial.distance, distance);
  assert.equal(buildTimeTrialResults(trial).distance, distance);
});

// ---------------------------------------------------------------------------------------------------------
// Resultados (RF-072).

test('los resultados tienen estado, tiempo total, tramos sobre el total, distancia con su unidad y el desglose', () => {
  const trial = runningTrial();
  drive(trial, trial.track.start.distance, trial.track.finish.distance + 5);
  const results = buildTimeTrialResults(trial);
  assert.equal(results.totalSections, routeSectionCount(trial.track));
  const view = timeTrialResultsTexts(results, TEXTS);
  const { score } = trial;
  const km = ((trial.track.finish.distance - trial.track.start.distance) / 1000).toFixed(2).replace('.', ',');
  assert.deepEqual(view, {
    title: TEXTS.title,
    outcomeText: 'Ruta completada',
    timeLabel: TEXTS.timeLabel,
    timeText: formatRaceTime(trial.timer.elapsed),
    sectionsLabel: 'Tramos completados',
    sectionsText: `${SECTIONS}/${SECTIONS}`,
    distanceLabel: 'Distancia recorrida',
    distanceText: `${km} km`,
    score: {
      title: TEXTS.score.title,
      rows: [
        { label: `Tramos (${SECTIONS})`, valueText: `+${SECTIONS * 100}` },
        { label: `Tiempo restante (${score.bonusSeconds} s)`, valueText: `+${score.bonusSeconds * 5}` },
        { label: 'Accidentes (0)', valueText: '0' },
      ],
      totalLabel: TEXTS.score.totalLabel,
      totalText: String(score.points),
    },
  });
  // Sin nada propio del modo Circuito: ni clasificación, ni estimados, ni provisionales (RN-02, RN-03, RN-05).
  const flat = JSON.stringify(view);
  for (const word of ['classification', 'estimated', 'provisional', 'legend', 'winner', 'position']) {
    assert.ok(!flat.toLowerCase().includes(word), `sin «${word}»`);
  }
});

test('«Tiempo agotado»: tramos completados, distancia y bonificación a 0 en los textos', () => {
  const trial = runningTrial('cumbre');
  const gate = trial.track.checkpoints[0].distance;
  drive(trial, trial.track.start.distance, gate + 40);
  trial.timer = { ...trial.timer, remaining: DT / 2 };
  stepOnce(trial);
  const view = timeTrialResultsTexts(buildTimeTrialResults(trial), TEXTS);
  assert.equal(view.outcomeText, 'Tiempo agotado');
  assert.equal(view.sectionsText, `1/${SECTIONS}`);
  assert.equal(view.distanceText, `${(trial.distance / 1000).toFixed(2).replace('.', ',')} km`);
  assert.deepEqual(view.score.rows.map((row) => row.valueText), ['+100', '0', '0']);
  assert.equal(view.score.rows[1].label, 'Tiempo restante (0 s)');
  assert.equal(view.score.totalText, '100');
});

test('la pantalla muestra los datos de la contrarreloj sin clasificación ni leyenda, y los de un circuito siguen igual', () => {
  const trial = runningTrial();
  drive(trial, trial.track.start.distance, trial.track.checkpoints[0].distance + 30);
  crashAndRespawn(trial);
  trial.timer = { ...trial.timer, remaining: DT / 2 };
  stepOnce(trial);
  const view = timeTrialResultsTexts(buildTimeTrialResults(trial), TEXTS);
  const { race } = finishedSession({ seed: 2, trackId: 'llanura', laps: 1 });
  const circuitView = resultsTexts(buildRaceResults(race), CONFIG.ui.results);

  withFakeDocument((container) => {
    const screen = new ResultsScreen(container, CONFIG.ui.results, { onRepeat() {}, onNewRace() {}, onMenu() {} });
    const shown = (element) => !element.hidden;
    const lines = () => findByClass(container, 'results__line').filter(shown).map((line) => line.children.map((c) => c.textContent));
    const scoreRows = () => findByClass(container, 'results__score-row').map((row) => row.children.map((c) => c.textContent));
    const [classification] = findByClass(container, 'results__classification');
    const [legend] = findByClass(container, 'results__legend');
    const [scoreTitle] = findByClass(container, 'results__score')[0].children;

    screen.showTimeTrial(view);
    assert.deepEqual(lines(), [
      ['Tramos completados', `1/${SECTIONS}`],
      ['Distancia recorrida', view.distanceText],
      [TEXTS.score.totalLabel, '90'],
    ]);
    assert.deepEqual(scoreRows(), [['Tramos (1)', '+100'], ['Tiempo restante (0 s)', '0'], ['Accidentes (1)', '-10']]);
    assert.equal(scoreTitle.textContent, TEXTS.score.title);
    assert.equal(classification.hidden, true, 'sin clasificación de pilotos');
    assert.equal(legend.hidden, true, 'sin leyenda de estimados y provisionales');
    const text = visibleText(container);
    for (const word of ['estimado', 'provisional', CONFIG.ui.results.winnerLabel, CONFIG.ui.results.positionLabel]) {
      assert.ok(!text.includes(word), `no se ve «${word}»`);
    }

    // Después, una carrera del modo Circuito: su pantalla de siempre, sin los datos de la contrarreloj.
    screen.show(circuitView);
    assert.equal(classification.hidden, false);
    assert.equal(legend.hidden, false);
    assert.equal(findByClass(container, 'results__row').length, 10);
    const labels = lines().map(([label]) => label);
    assert.ok(labels.includes(CONFIG.ui.results.winnerLabel) && labels.includes(CONFIG.ui.results.positionLabel));
    assert.ok(!labels.includes('Tramos completados') && !labels.includes('Distancia recorrida'));
    assert.deepEqual(scoreRows(), circuitView.score.rows.map((row) => [row.label, row.valueText]));
    assert.equal(scoreTitle.textContent, CONFIG.ui.results.score.title);
    assert.equal(lines().at(-1)[0], CONFIG.ui.results.score.totalLabel);
  });
});

// ---------------------------------------------------------------------------------------------------------
// De extremo a extremo: resultados, repetir y elegir otra partida (RF-072, RF-057, RF-058).

const TIME_TRIAL = Object.freeze({ mode: GameMode.CONTRARRELOJ, carModelId: CONFIG.cars.models[1].id, routeId: 'cumbre' });

test('desde los resultados se repite la misma ruta desde cero o se elige otra partida empezando por el modo', () => {
  withFakeWindow(() => withFakeDocument((container) => {
    const game = openGame(container, { seed: 6 });
    const { machine, session, click } = game;
    const text = (className) => findByClass(container, className)[0].textContent;
    const pilot = () => autopilot(session.race, session.race.player, { lookahead: 12, topSpeed: 18, cornerSpeed: 10 });
    // Agota el reloj de la partida en curso con lo que haya conseguido.
    const runOut = () => {
      session.race.timer = { ...session.race.timer, remaining: DT / 2 };
      game.stepUntil(() => machine.state === GameState.RESULTADOS);
    };

    click('menu__start', CONFIG.ui.menu.startLabel);
    game.startFromSelection(31, TIME_TRIAL);
    game.stepUntil(() => machine.state === GameState.EN_CARRERA);
    game.stepUntil(() => session.race.timer.sections >= 1, pilot);
    game.step();
    const trial = session.race;
    assert.equal(text('hud__points'), CONFIG.ui.hud.pointsFormat.replace('{points}', String(livePoints(trial))));
    runOut();

    // Resultados de la contrarreloj en la pantalla.
    assert.equal(text('results__banner'), 'Tiempo agotado');
    const values = findByClass(container, 'results__line').filter((line) => !line.hidden)
      .map((line) => line.children.map((cell) => cell.textContent));
    assert.deepEqual(values[0], ['Tramos completados', `${trial.timer.sections}/${SECTIONS}`]);
    assert.equal(values[1][0], 'Distancia recorrida');
    assert.match(values[1][1], /^\d+,\d{2} km$/);
    assert.ok(trial.distance > 0);
    assert.deepEqual(values.at(-1), [TEXTS.score.totalLabel, String(trial.score.points)]);
    assert.equal(findByClass(container, 'results__classification')[0].hidden, true);

    // Repetir: la misma ruta y el mismo coche, con reloj, tramos, tiempo, distancia, daños, tráfico y puntos nuevos.
    game.expectNewRace(32, TIME_TRIAL, () => click('results__button', CONFIG.ui.results.repeatLabel));
    const again = session.race;
    assert.notEqual(again, trial);
    assert.equal(again.score.points, 0);
    assert.equal(again.distance, 0);
    assert.equal(again.timer.sections, 0);
    assert.equal(again.timer.elapsed, 0);
    assert.equal(again.timer.outcome, null);
    assert.equal(again.player.damage.level, 0);
    assert.equal(again.player.score.accidents, 0);
    game.step();
    assert.equal(text('hud__points'), CONFIG.ui.hud.pointsFormat.replace('{points}', '0'));
    assert.equal(findByClass(container, 'results')[0].hidden, true);
    game.stepUntil(() => machine.state === GameState.EN_CARRERA);
    runOut();
    assert.equal(again.score.points, 0, 'sin tramos ni accidentes');

    // Elegir otra partida: de vuelta a la elección de modo, sin partida ni configuración anterior.
    click('results__button', CONFIG.ui.results.newRaceLabel);
    game.expectNoRace(GameState.SELECCION);
    assert.equal(session.selectionStep, SelectionStep.MODE);
  }));
});
