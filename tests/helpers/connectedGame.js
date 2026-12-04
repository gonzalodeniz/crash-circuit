// El juego conectado como en `game.js`, para las pruebas de extremo a extremo: sesión, menús, pausa,
// resultados, HUD, minimapa, teclado, sonido y escena reales, con un DOM, una ventana, un audio y un
// renderizador falsos. Cada fotograma hace lo mismo que `frame` de `game.js`, también dibujar (el renderizador
// falso lleva la cuenta de la memoria de la GPU) y dejar pasar el tiempo del audio (así terminan los sonidos).
// Hay que llamarlo dentro de `withFakeDocument` y `withFakeWindow`. No es una prueba (no termina en `.test.js`).
import assert from 'node:assert/strict';
import { GameAudio } from '../../src/audio/gameAudio.js';
import { CONFIG } from '../../src/config/config.js';
import { computeChaseCamera } from '../../src/logic/chaseCamera.js';
import { GameState, GameStateMachine } from '../../src/logic/gameState.js';
import { GameMode } from '../../src/logic/gameMode.js';
import { raceHudTexts } from '../../src/logic/hudData.js';
import { buildMinimapLayout, minimapMarkers } from '../../src/logic/minimap.js';
import { buildRaceResults, resultsTexts } from '../../src/logic/raceResults.js';
import { buildTimeTrialResults, timeTrialResultsTexts } from '../../src/logic/timeTrialResults.js';
import { RaceSession, SelectionStep } from '../../src/logic/raceSession.js';
import { createRaceFromSetup } from '../../src/logic/raceSetup.js';
import { RaceSoundCues } from '../../src/logic/raceSoundCues.js';
import { createSpeedFeel } from '../../src/render/speedFeel.js';
import { createSeededRandom } from '../../src/logic/random.js';
import { KeyboardInput } from '../../src/ui/keyboardInput.js';
import { MainMenu } from '../../src/ui/mainMenu.js';
import { PauseMenu } from '../../src/ui/pauseMenu.js';
import { RaceHud } from '../../src/ui/raceHud.js';
import { RaceMinimap } from '../../src/ui/raceMinimap.js';
import { ResultsScreen } from '../../src/ui/resultsScreen.js';
import { DT, NONE } from './accidents.js';
import { createFakeAudioContext } from './fakeAudioContext.js';
import { allElements, findByClass } from './fakeDocument.js';
import { playerPilot } from './playerPilot.js';
import { allDisposed, createHarness, noneDisposed, raceGroups, resourcesOf, trackDisposals } from './sceneHarness.js';

const MAX_STEPS = 60 * 900;
const RESULTS = CONFIG.ui.results;

/**
 * @param {object} container elemento falso donde se insertan las pantallas (el `document.body` de `game.js`)
 * @param {{seed: number, onFrame?: () => void}} options `seed`: semilla de la fuente de azar de los rivales y
 *   del piloto del jugador; `onFrame`: se llama al final de cada fotograma
 */
export function openGame(container, { seed, onFrame = () => {} }) {
  const machine = new GameStateMachine();
  // La fuente de azar se vuelve a sembrar antes de cada carrera para poder compararla con una recién creada.
  let source = createSeededRandom(seed);
  const session = new RaceSession(machine, CONFIG, { random: () => source() });
  const context = createFakeAudioContext();
  const audio = new GameAudio(CONFIG.audio, { createContext: () => context });
  for (const type of ['pointerdown', 'keydown']) window.addEventListener(type, () => audio.unlock(), { capture: true });
  document.addEventListener('visibilitychange', () => audio.setHidden(document.hidden));
  machine.onChange((from, to) => audio.handleStateChange(to));
  const cues = new RaceSoundCues(CONFIG);
  const harness = createHarness();
  const { sceneRenderer, scene } = harness;
  const speedFeel = createSpeedFeel(CONFIG.render.speedFeel, CONFIG.carPerformance.maxSpeed);
  const keyboard = new KeyboardInput(CONFIG.controls, { onPause: () => session.togglePause() });
  const hud = new RaceHud(container);
  const minimap = new RaceMinimap(container, CONFIG.ui.minimap);
  let minimapLayout = null;
  let resources = null; // recursos de la escena de la carrera en curso, con sus liberaciones

  const pauseMenu = new PauseMenu(container, CONFIG.ui.pause, {
    onResume: () => session.resume(),
    onRestart: () => session.restart(),
    onAbandon: () => session.abandon(),
  });
  const mainMenu = new MainMenu(container, CONFIG.ui.menu, () => machine.openSelection());
  const resultsScreen = new ResultsScreen(container, RESULTS, {
    onRepeat: () => machine.repeatRace(),
    onNewRace: () => machine.chooseAnotherRace(),
    onMenu: () => machine.backToMenu(),
  });

  machine.onChange((from, to) => {
    if (from === GameState.PAUSA) {
      pauseMenu.hide();
      hud.setPaused(false);
      keyboard.setPaused(false);
    }
    if (to === GameState.PAUSA) {
      keyboard.setPaused(true);
      hud.setPaused(true);
      pauseMenu.show();
      return;
    }
    if (to === GameState.RESULTADOS) {
      keyboard.setEnabled(false);
      hud.hide();
      minimap.hide();
      if (session.race.mode === GameMode.CONTRARRELOJ) {
        resultsScreen.showTimeTrial(timeTrialResultsTexts(buildTimeTrialResults(session.race), CONFIG.ui.timeTrialResults));
      } else {
        resultsScreen.show(resultsTexts(buildRaceResults(session.race), RESULTS));
      }
      return;
    }
    if (![GameState.PARRILLA, GameState.MENU, GameState.SELECCION].includes(to)) return;
    // Carrera nueva o salida de la carrera: no queda ningún sonido ni recurso de la anterior (RNF-04).
    assert.equal(context.playing.length, 0, `sin sonidos al entrar en ${to}`);
    const previous = resources;
    resultsScreen.hide();
    if (to === GameState.PARRILLA) {
      sceneRenderer.disposePreview();
      sceneRenderer.buildRace(session.race);
      speedFeel.reset();
      assert.equal(raceGroups(scene).length, 1, 'una sola escena de carrera');
      resources = trackDisposals(resourcesOf(raceGroups(scene)[0]));
      assert.ok(resources.size > 0 && noneDisposed(resources));
      // Como en game.js: el minimapa, en los dos modos.
      minimapLayout = buildMinimapLayout(session.race, CONFIG.ui.minimap);
      minimap.setLayout(minimapLayout);
      minimap.show();
      keyboard.setEnabled(true);
      hud.show();
    } else {
      keyboard.setEnabled(false);
      hud.hide();
      minimap.hide();
      sceneRenderer.disposeRace();
      resources = null;
      assert.equal(raceGroups(scene).length, 0, 'sin escena de carrera');
      if (to === GameState.MENU) {
        sceneRenderer.disposePreview();
        mainMenu.show();
      } else {
        mainMenu.hide();
        sceneRenderer.showCarPreview(CONFIG.race.car, session.selectedCarModelId);
      }
    }
    if (previous) assert.ok(allDisposed(previous), `recursos liberados al entrar en ${to}`);
  });

  const click = (className, label) => {
    const button = findByClass(container, className).find((element) => element.textContent === label);
    assert.ok(button, `hay un botón «${label}»`);
    button.dispatch('click');
  };

  /** Pulsa la primera tecla de pausa de la configuración, como el jugador. */
  const pressPause = () => {
    const code = CONFIG.controls.pause[0];
    window.dispatch('keydown', { code, repeat: false, preventDefault() {} });
    window.dispatch('keyup', { code, preventDefault() {} });
  };

  /** Un fotograma, como `frame` de `game.js`, de `DT` segundos. */
  const step = (input = NONE) => {
    session.step(DT, { player: input });
    const { race } = session;
    if (race) {
      hud.update(raceHudTexts(race, CONFIG));
      if (minimapLayout) minimap.update(minimapMarkers(race, minimapLayout.transform));
      for (const participant of race.participants) sceneRenderer.updateCar(participant);
      if (race.traffic) sceneRenderer.updateTraffic(race.traffic);
      const cameraDt = machine.state === GameState.PAUSA ? 0 : DT;
      sceneRenderer.setCamera(speedFeel.frame(computeChaseCamera(race.player, CONFIG.render.chaseCamera), race.player, cameraDt));
    } else if (machine.state === GameState.SELECCION) {
      sceneRenderer.spinCarPreview(DT);
    }
    audio.update(cues.update(machine.state, session.race));
    sceneRenderer.render();
    context.advance(DT);
    onFrame();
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
  const expectNewRace = (raceSeed, setup, act) => {
    source = createSeededRandom(raceSeed);
    act();
    assert.equal(machine.state, GameState.PARRILLA);
    assert.deepEqual(session.confirmedSetup, setup);
    assert.deepStrictEqual(session.race, createRaceFromSetup(CONFIG, setup, createSeededRandom(raceSeed)));
  };

  /**
   * Recorre la selección (modo, coche, circuito con vueltas o ruta y resumen) y empieza la partida. `setup` es una
   * configuración confirmada (con su `mode`).
   */
  const startFromSelection = (raceSeed, setup) => {
    assert.equal(machine.state, GameState.SELECCION);
    assert.equal(session.selectionStep, SelectionStep.MODE);
    session.selectMode(setup.mode);
    session.confirmSelection();
    session.selectCarModel(setup.carModelId);
    sceneRenderer.showCarPreview(CONFIG.race.car, session.selectedCarModelId);
    step();
    session.confirmSelection();
    if (setup.mode === GameMode.CONTRARRELOJ) {
      session.selectRoute(setup.routeId);
    } else {
      session.selectTrack(setup.trackId);
      session.selectLaps(setup.laps);
    }
    session.confirmSelection();
    expectNewRace(raceSeed, setup, () => session.confirmSelection());
  };

  /** Piloto del jugador para la carrera en curso. */
  const pilot = () => playerPilot(session.race, seed, DT);

  /** De la parrilla a la carrera en marcha, con el motor sonando. */
  const drive = (seconds) => {
    const driver = pilot();
    stepUntil(() => machine.state === GameState.EN_CARRERA);
    stepUntil(() => session.race.clock.raceTime >= seconds, driver);
    assert.ok(context.playing.length > 0, 'suena la carrera');
  };

  const finish = () => {
    const driver = pilot();
    stepUntil(() => machine.state === GameState.RESULTADOS, driver);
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

  /**
   * Lo que el juego tiene vivo ahora: recursos en la GPU, nodos de sonido, elementos de la interfaz y escuchas
   * de la ventana, del documento y de los elementos.
   */
  const footprint = () => {
    const elements = allElements(container);
    return {
      gpu: harness.log.memory.counts(),
      soundNodes: context.live.length,
      elements: elements.length,
      elementListeners: elements.reduce((total, element) => total + element.listenerCount(), 0),
      windowListeners: window.listenerCount(),
      documentListeners: document.listenerCount(),
      resizeListeners: harness.log.listeners.size,
    };
  };

  audio.unlock(); // la primera interacción del jugador (RNF-09)
  return {
    container,
    machine,
    session,
    context,
    scene,
    camera: () => harness.log.camera,
    speedFeel,
    click,
    pressPause,
    step,
    stepUntil,
    expectNewRace,
    startFromSelection,
    pilot,
    drive,
    finish,
    checkResults,
    expectNoRace,
    footprint,
  };
}
