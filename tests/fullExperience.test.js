// Criterio de entrega de E7, de extremo a extremo y con semilla fija: toda la experiencia, desde la selección
// hasta los resultados y nuevas partidas, funciona sin interrupciones y sin arrastrar nada de una carrera a la
// siguiente (RF-008, RF-026, RF-054, RF-055, RF-057, RF-058, RF-059, CA-06, CA-08). Sesión, menús, resultados,
// sonido y escena reales, con un DOM, un audio y un renderizador falsos, conectados como en `main.js`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GameAudio } from '../src/audio/gameAudio.js';
import { CONFIG } from '../src/config/config.js';
import { GameState, GameStateMachine } from '../src/logic/gameState.js';
import { buildRaceResults, resultsTexts } from '../src/logic/raceResults.js';
import { RaceSession, SelectionStep } from '../src/logic/raceSession.js';
import { createRaceFromSetup, defaultRaceSetup } from '../src/logic/raceSetup.js';
import { RaceSoundCues } from '../src/logic/raceSoundCues.js';
import { createSeededRandom } from '../src/logic/random.js';
import { MainMenu } from '../src/ui/mainMenu.js';
import { PauseMenu } from '../src/ui/pauseMenu.js';
import { ResultsScreen } from '../src/ui/resultsScreen.js';
import { DT, NONE } from './helpers/accidents.js';
import { createFakeAudioContext } from './helpers/fakeAudioContext.js';
import { findByClass, withFakeDocument } from './helpers/fakeDocument.js';
import { playerPilot } from './helpers/playerPilot.js';
import { allDisposed, createHarness, noneDisposed, raceGroups, resourcesOf, trackDisposals } from './helpers/sceneHarness.js';

const SEED = 3;
const MAX_STEPS = 60 * 900;
const RESULTS = CONFIG.ui.results;
const FIRST = Object.freeze({ carModelId: CONFIG.cars.models[1].id, trackId: 'ribera', laps: 1 });
const SECOND = Object.freeze({ carModelId: CONFIG.cars.models[3].id, trackId: 'sierra', laps: 3 });

/** El juego conectado como en `main.js`, sin dibujar: solo lo que hace falta para jugarlo desde una prueba. */
function openGame(container) {
  const machine = new GameStateMachine();
  // La fuente de azar se vuelve a sembrar antes de cada carrera para poder compararla con una recién creada.
  let source = createSeededRandom(SEED);
  const session = new RaceSession(machine, CONFIG, { random: () => source() });
  const context = createFakeAudioContext();
  const audio = new GameAudio(CONFIG.audio, { createContext: () => context });
  const cues = new RaceSoundCues(CONFIG);
  const { sceneRenderer, scene } = createHarness();
  let resources = null; // recursos de la escena de la carrera en curso, con sus liberaciones

  new MainMenu(container, CONFIG.ui.menu, () => machine.openSelection());
  new PauseMenu(container, CONFIG.ui.pause, {
    onResume: () => session.resume(),
    onRestart: () => session.restart(),
    onAbandon: () => session.abandon(),
  });
  const resultsScreen = new ResultsScreen(container, RESULTS, {
    onRepeat: () => machine.repeatRace(),
    onNewRace: () => machine.chooseAnotherRace(),
    onMenu: () => machine.backToMenu(),
  });

  machine.onChange((from, to) => {
    audio.handleStateChange(to);
    if (to === GameState.RESULTADOS) {
      resultsScreen.show(resultsTexts(buildRaceResults(session.race), RESULTS));
      return;
    }
    if (![GameState.PARRILLA, GameState.MENU, GameState.SELECCION].includes(to)) return;
    // Carrera nueva o salida de la carrera: no queda ningún sonido ni recurso de la anterior (RNF-04).
    assert.equal(context.playing.length, 0, `sin sonidos al entrar en ${to}`);
    const previous = resources;
    if (to === GameState.PARRILLA) {
      sceneRenderer.buildRace(session.race);
      resources = trackDisposals(resourcesOf(raceGroups(scene).at(-1)));
      assert.ok(resources.size > 0 && noneDisposed(resources));
    } else {
      sceneRenderer.disposeRace();
      resources = null;
      assert.equal(raceGroups(scene).length, 0);
    }
    if (previous) assert.ok(allDisposed(previous), `recursos liberados al entrar en ${to}`);
  });

  const click = (className, label) => {
    const button = findByClass(container, className).find((element) => element.textContent === label);
    assert.ok(button, `hay un botón «${label}»`);
    button.dispatch('click');
  };

  const step = (input = NONE) => {
    session.step(DT, { player: input });
    audio.update(cues.update(machine.state, session.race));
  };

  /** Avanza con el piloto indicado hasta que se cumple la condición. */
  const stepUntil = (done, drive = () => NONE) => {
    for (let i = 0; i < MAX_STEPS; i++) {
      if (done()) return;
      step(drive());
    }
    assert.fail('no se ha llegado a la situación esperada');
  };

  /** Hace algo que crea una carrera y comprueba que es igual que una recién creada (RF-057). */
  const expectNewRace = (seed, setup, act) => {
    source = createSeededRandom(seed);
    act();
    assert.equal(machine.state, GameState.PARRILLA);
    assert.deepEqual(session.confirmedSetup, setup);
    assert.deepStrictEqual(session.race, createRaceFromSetup(CONFIG, setup, createSeededRandom(seed)));
  };

  /** Recorre la selección (coche, circuito con vueltas y resumen) y empieza la carrera. */
  const startFromSelection = (seed, setup) => {
    assert.equal(machine.state, GameState.SELECCION);
    assert.equal(session.selectionStep, SelectionStep.CAR);
    session.selectCarModel(setup.carModelId);
    session.confirmSelection();
    session.selectTrack(setup.trackId);
    session.selectLaps(setup.laps);
    session.confirmSelection();
    expectNewRace(seed, setup, () => session.confirmSelection());
  };

  /** De la parrilla a la carrera en marcha, con el motor sonando. */
  const drive = (seconds) => {
    const pilot = playerPilot(session.race, SEED, DT);
    stepUntil(() => machine.state === GameState.EN_CARRERA);
    stepUntil(() => session.race.clock.raceTime >= seconds, pilot);
    assert.ok(context.playing.length > 0, 'suena la carrera');
  };

  const finish = () => {
    const pilot = playerPilot(session.race, SEED, DT);
    stepUntil(() => machine.state === GameState.RESULTADOS, pilot);
  };

  /** Los resultados muestran a los diez de esta carrera, con reales y estimados (CA-08). */
  const checkResults = () => {
    const { race } = session;
    const rows = findByClass(container, 'results__row');
    assert.equal(rows.length, 10);
    assert.deepEqual(
      rows.map((row) => row.children.map((cell) => cell.textContent)[1]),
      race.finalClassification.map((row) => row.name),
    );
    const estimated = race.finalClassification.filter((row) => row.estimated);
    assert.ok(estimated.length > 0, 'quedan rivales en pista');
    assert.equal(findByClass(container, 'results__row--estimated').length, estimated.length);
    assert.equal(race.totalLaps, session.confirmedSetup.laps);
  };

  const expectNoRace = (state) => {
    assert.equal(machine.state, state);
    assert.equal(session.race, null);
    assert.equal(session.confirmedSetup, null);
  };

  audio.unlock(); // la primera interacción del jugador (RNF-09)
  return { machine, session, click, step, expectNewRace, startFromSelection, drive, finish, checkResults, expectNoRace };
}

test('menú, carreras, pausa, repetir, reiniciar, abandonar y elegir otra carrera, sin arrastrar nada (E7)', () => {
  withFakeDocument((container) => {
    const game = openGame(container);
    const { machine, session, click } = game;

    // Menú -> selección -> carrera de una vuelta.
    game.expectNoRace(GameState.MENU);
    click('menu__start', CONFIG.ui.menu.startLabel);
    assert.equal(machine.state, GameState.SELECCION);
    game.startFromSelection(11, FIRST);
    game.drive(2);

    // Pausa y reanudación sin saltos (CA-06).
    assert.equal(session.togglePause(), true);
    assert.equal(machine.state, GameState.PAUSA);
    const frozen = structuredClone(session.race.participants);
    const { raceTime } = session.race.clock;
    for (let i = 0; i < 120; i++) game.step();
    assert.deepEqual(session.race.participants, frozen);
    assert.equal(session.race.clock.raceTime, raceTime);
    click('pause__button', CONFIG.ui.pause.resumeLabel);
    assert.equal(machine.state, GameState.EN_CARRERA);
    assert.equal(session.race.clock.raceTime, raceTime);

    // Resultados con los diez pilotos y estimaciones.
    game.finish();
    game.checkResults();

    // «Repetir»: la misma configuración y todo de cero.
    game.expectNewRace(12, FIRST, () => click('results__button', RESULTS.repeatLabel));
    game.drive(3);

    // Reinicio desde la pausa.
    session.togglePause();
    game.expectNewRace(13, FIRST, () => click('pause__button', CONFIG.ui.pause.restartLabel));
    game.drive(3);

    // Abandono -> menú.
    session.togglePause();
    click('pause__button', CONFIG.ui.pause.abandonLabel);
    game.expectNoRace(GameState.MENU);

    // Selección de otro coche, circuito y vueltas, que parte de las opciones por defecto.
    click('menu__start', CONFIG.ui.menu.startLabel);
    assert.deepEqual(session.pendingSetup, defaultRaceSetup(CONFIG));
    game.startFromSelection(14, SECOND);
    game.drive(2);
    game.finish();
    game.checkResults();

    // «Elegir otra carrera»: a la selección, sin pasar por el menú y con lo elegido marcado.
    click('results__button', RESULTS.newRaceLabel);
    game.expectNoRace(GameState.SELECCION);
    assert.deepEqual(session.pendingSetup, SECOND);

    // Y otra partida más, hasta volver al menú desde sus resultados (RF-008).
    game.startFromSelection(15, FIRST);
    game.drive(2);
    game.finish();
    game.checkResults();
    click('results__button', RESULTS.menuLabel);
    game.expectNoRace(GameState.MENU);
  });
});
