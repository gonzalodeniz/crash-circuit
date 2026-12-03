// Elegir otra carrera o repetirla desde los resultados (RF-057, RF-058, RF-008): lo que queda de la carrera
// anterior y las opciones de la pantalla.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { CONFIG } from '../src/config/config.js';
import { GameState, GameStateMachine } from '../src/logic/gameState.js';
import { ParticipantStatus } from '../src/logic/race.js';
import { countdownSignal } from '../src/logic/raceClock.js';
import { RaceSession, SelectionStep } from '../src/logic/raceSession.js';
import { createRaceFromSetup } from '../src/logic/raceSetup.js';
import { RaceSoundCues, SoundCue } from '../src/logic/raceSoundCues.js';
import { createSeededRandom } from '../src/logic/random.js';
import { MainMenu } from '../src/ui/mainMenu.js';
import { ResultsScreen } from '../src/ui/resultsScreen.js';
import { SummaryScreen } from '../src/ui/summaryScreen.js';
import { DT, LOCK_STEPS, NONE, wreck } from './helpers/accidents.js';
import { findByClass, withFakeDocument } from './helpers/fakeDocument.js';
import { finishedSession } from './helpers/finishedSession.js';

const RESULTS = CONFIG.ui.results;
const SEED = 7;
// Ningún valor es el preseleccionado: tienen que conservarse.
const OPTIONS = Object.freeze({ seed: SEED, trackId: 'sierra', laps: 3 });

/** La segunda carrera que saca de la fuente de aleatoriedad con la semilla: la que debe salir al repetir. */
function secondRace(setup) {
  const random = createSeededRandom(SEED);
  createRaceFromSetup(CONFIG, setup, random);
  return createRaceFromSetup(CONFIG, setup, random);
}

/** Resultados con la carrera aún en marcha de fondo y, además, un coche protegido y otro destruido. */
function finishedWithAccidents() {
  const ctx = finishedSession(OPTIONS);
  const { session, race } = ctx;
  const [first, second] = race.participants.filter((participant) => !participant.isPlayer);
  wreck(first);
  for (let i = 0; i <= LOCK_STEPS; i++) session.step(DT, { player: NONE });
  wreck(second);
  session.step(DT, { player: NONE });
  assert.ok(first.protection, 'hay un coche protegido');
  assert.equal(second.status, ParticipantStatus.DESTRUIDO);
  assert.ok(race.winner && race.finalClassification);
  assert.ok(race.participants.some((participant) => participant.finished));
  assert.ok(race.participants.some((participant) => participant.score.points !== 0));
  assert.ok(race.participants.some((participant) => participant.lapTimes.best !== null));
  return ctx;
}

test('«Elegir otra carrera» lleva a la selección sin estado competitivo y con lo elegido marcado (RF-058, RF-008)', () => {
  const { machine, session, race } = finishedWithAccidents();
  const setup = session.confirmedSetup;

  assert.equal(machine.chooseAnotherRace(), GameState.SELECCION);
  assert.equal(session.race, null);
  assert.equal(session.confirmedSetup, null);
  assert.equal(session.selectionStep, SelectionStep.MODE);
  assert.deepEqual(session.pendingSetup, setup);
  assert.deepEqual(session.step(DT, { player: NONE }), { started: false, finished: [], playerFinished: false });

  session.confirmSelection(); // modo Circuito, el elegido antes
  session.confirmSelection();
  session.confirmSelection();
  session.confirmSelection();
  assert.equal(machine.state, GameState.PARRILLA);
  assert.notEqual(session.race, race);
  assert.deepStrictEqual(session.race, secondRace(setup));
});

test('solo se puede elegir otra carrera desde los resultados', () => {
  const machine = new GameStateMachine();
  const session = new RaceSession(machine, CONFIG, { random: createSeededRandom(SEED) });
  const refused = () => assert.throws(() => machine.chooseAnotherRace(), /Solo se puede elegir otra carrera/);
  refused();
  machine.openSelection();
  refused();
  machine.startRace();
  refused();
  session.step(DT, {});
  refused();
  while (machine.state === GameState.CUENTA_ATRAS) session.step(DT, {});
  refused();
  session.pause();
  refused();
  assert.equal(machine.state, GameState.PAUSA);
});

test('«Repetir» deja una carrera igual que una nueva con la misma configuración y con el sonido de cero (RF-057)', () => {
  const { machine, session, race } = finishedWithAccidents();
  const setup = session.confirmedSetup;
  const cues = new RaceSoundCues(CONFIG);
  cues.update(GameState.CUENTA_ATRAS, race);

  machine.repeatRace();
  assert.equal(session.confirmedSetup, setup);
  assert.notEqual(session.race, race);
  assert.deepStrictEqual(session.race, secondRace(setup));

  assert.deepEqual(cues.update(machine.state, session.race), { events: [], engine: null });
  session.step(DT, {});
  const { events } = cues.update(machine.state, session.race);
  assert.deepEqual(events, [{ type: SoundCue.COUNTDOWN, value: countdownSignal(session.race.clock, CONFIG.race.countdown) }]);
});

test('la pantalla de resultados ofrece «Repetir», «Elegir otra carrera» y «Menú», cada una con su acción', () => {
  assert.equal(RESULTS.newRaceLabel, 'Elegir otra carrera');
  withFakeDocument((container) => {
    const chosen = [];
    const texts = { ...RESULTS, newRaceLabel: 'Otra distinta' };
    const screen = new ResultsScreen(container, texts, {
      onRepeat: () => chosen.push('repeat'),
      onNewRace: () => chosen.push('newRace'),
      onMenu: () => chosen.push('menu'),
    });
    const buttons = findByClass(container, 'results__button');
    assert.deepEqual(buttons.map((button) => button.textContent), [RESULTS.repeatLabel, 'Otra distinta', RESULTS.menuLabel]);
    // Botones nativos: el navegador los activa con el ratón y con Intro o Espacio.
    assert.ok(buttons.every((button) => button.tagName === 'button' && button.type === 'button'));
    for (const button of buttons) button.dispatch('click');
    assert.deepEqual(chosen, ['repeat', 'newRace', 'menu']);

    screen.dispose();
    for (const button of buttons) button.dispatch('click');
    assert.equal(chosen.length, 3, 'sin escuchas tras quitar la pantalla');
  });
});

test('game.js conecta «Elegir otra carrera» con la máquina de estados y el texto sale de la configuración', async () => {
  const main = await readFile(new URL('../src/game.js', import.meta.url), 'utf8');
  assert.match(main, /onNewRace: \(\) => stateMachine\.chooseAnotherRace\(\)/);
  const screen = await readFile(new URL('../src/ui/resultsScreen.js', import.meta.url), 'utf8');
  assert.ok(!screen.includes(`'${RESULTS.newRaceLabel}'`));
});

test('mantener Intro no activa los botones de la pantalla a la que se llega (menú principal y resumen)', () => {
  withFakeDocument((container) => {
    new MainMenu(container, CONFIG.ui.menu, () => {});
    new SummaryScreen(container, CONFIG.ui.summary, CONFIG.ui.trackSelection.difficultyLabels, {
      onConfirm() {},
      onBack() {},
    });
    for (const root of container.children) {
      const prevented = (event) => {
        let count = 0;
        root.dispatch('keydown', { ...event, preventDefault: () => count++ });
        return count > 0;
      };
      assert.equal(prevented({ key: 'Enter', repeat: true }), true, root.id);
      assert.equal(prevented({ key: 'Enter', repeat: false }), false, 'la primera pulsación actúa');
      assert.equal(prevented({ key: 'Tab', repeat: true }), false);
    }
    assert.equal(container.children.length, 2);
  });
});
