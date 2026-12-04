// Cableado del juego: conecta la lógica con el renderizado, la interfaz y el sonido. Lo arranca `main.js` solo
// cuando el navegador ha podido crear el renderizador WebGL (RNF-01).
import { CONFIG } from './config/config.js';
import { GameState, GameStateMachine } from './logic/gameState.js';
import { raceHudTexts } from './logic/hudData.js';
import { buildRaceResults, resultsTexts } from './logic/raceResults.js';
import { buildTimeTrialResults, timeTrialResultsTexts } from './logic/timeTrialResults.js';
import { RaceSession, SelectionStep } from './logic/raceSession.js';
import { trackSummaries } from './logic/trackCatalog.js';
import { routeSummaries } from './logic/routeCatalog.js';
import { GAME_MODES, GameMode } from './logic/gameMode.js';
import { lapOptions } from './logic/lapOptions.js';
import { raceSetupSummary } from './logic/raceSetup.js';
import { computeChaseCamera } from './logic/chaseCamera.js';
import { inputFromKeys } from './logic/driving.js';
import { buildMinimapLayout, minimapMarkers } from './logic/minimap.js';
import { RaceSoundCues } from './logic/raceSoundCues.js';
import { GameAudio } from './audio/gameAudio.js';
import { createCarSelectionScreen } from './ui/carSelectionScreen.js';
import { createModeSelectionScreen } from './ui/modeSelectionScreen.js';
import { createRouteSelectionScreen } from './ui/routeSelectionScreen.js';
import { KeyboardInput } from './ui/keyboardInput.js';
import { MainMenu } from './ui/mainMenu.js';
import { PauseMenu } from './ui/pauseMenu.js';
import { RaceHud } from './ui/raceHud.js';
import { RaceMinimap } from './ui/raceMinimap.js';
import { ResultsScreen } from './ui/resultsScreen.js';
import { SummaryScreen } from './ui/summaryScreen.js';
import { createTrackSelectionScreen } from './ui/trackSelectionScreen.js';
import { SceneRenderer } from './render/sceneRenderer.js';
import { createSpeedFeel } from './render/speedFeel.js';
import { createPerfMode } from './dev/perfMode.js';

/**
 * Crea las pantallas, el teclado, el sonido y la escena, y arranca el bucle de juego.
 * @param {import('three').WebGLRenderer} webglRenderer renderizador ya creado sobre el lienzo del juego
 */
export function startGame(webglRenderer) {
  const stateMachine = new GameStateMachine();
  // Modo de medición del rendimiento (RNF-03): solo con `npm run dev` y `?medicion` en la dirección. En el build
  // `import.meta.env.DEV` vale `false` y Vite deja fuera `dev/`: el jugador nunca ve el panel de medición.
  const perf = import.meta.env.DEV ? createPerfMode(window.location.search, CONFIG, document.body) : null;
  // La ventana se describe aquí y el renderizador WebGL lo crea `main.js`; `SceneRenderer` no toca el DOM (así se
  // prueba sin navegador).
  const viewport = {
    width: () => window.innerWidth,
    height: () => window.innerHeight,
    pixelRatio: () => window.devicePixelRatio,
    onResize: (listener) => {
      window.addEventListener('resize', listener);
      return () => window.removeEventListener('resize', listener);
    },
  };
  const sceneRenderer = new SceneRenderer(
    webglRenderer,
    viewport,
    CONFIG.render,
    CONFIG.cars.models,
  );
  // Debe crearse antes que los demás oyentes: crea y descarta la carrera y encadena los estados (RNF-05).
  const session = new RaceSession(stateMachine, CONFIG, perf ? { random: perf.random } : {});
  let lastTime = null;
  // Campo de visión y vibración de la cámara según la velocidad (RF-075): solo dibujo, la partida no lo conoce.
  const speedFeel = createSpeedFeel(CONFIG.render.speedFeel, CONFIG.carPerformance.maxSpeed);
  // Sonido: la lógica dice qué se oye (`soundCues`) y `audio` lo reproduce (RF-059, RNF-05).
  const soundCues = new RaceSoundCues(CONFIG);
  const audio = new GameAudio(CONFIG.audio);
  // El navegador solo deja sonar tras una interacción del jugador (RNF-09). En captura, para activarlo antes de
  // que la tecla o el clic hagan su efecto.
  for (const type of ['pointerdown', 'keydown']) window.addEventListener(type, () => audio.unlock(), { capture: true });
  document.addEventListener('visibilitychange', () => audio.setHidden(document.hidden));
  stateMachine.onChange((from, to) => audio.handleStateChange(to));
  // La tecla de pausa solo avisa; la sesión decide si se puede pausar o reanudar (RF-026).
  const keyboard = new KeyboardInput(CONFIG.controls, { onPause: () => session.togglePause() });
  const hud = new RaceHud(document.body);
  const minimap = new RaceMinimap(document.body, CONFIG.ui.minimap);
  let minimapLayout = null; // trazado y transformación del minimapa de la carrera en curso
  // Se crea después del HUD y del minimapa para quedar por encima de ellos.
  const pauseMenu = new PauseMenu(document.body, CONFIG.ui.pause, {
    onResume: () => session.resume(),
    onRestart: () => session.restart(),
    onAbandon: () => session.abandon(),
  });

  // El menú solo avisa; la máquina de estados decide (RNF-05).
  const mainMenu = new MainMenu(document.body, CONFIG.ui.menu, () => stateMachine.openSelection());

  // La selección tiene cuatro pasos: modo, coche, circuito con vueltas (o ruta, en Contrarreloj) y resumen (RF-061, RF-002, RF-004,
  // RF-062, RF-007). Las pantallas solo avisan; la sesión guarda lo elegido y decide el paso siguiente, y la máquina de estados decide
  // los estados.
  const onConfirm = () => {
    session.confirmSelection();
    showSelectionStep();
  };
  const onBack = () => {
    session.backSelection();
    showSelectionStep();
  };
  const modeSelectionScreen = createModeSelectionScreen(document.body, CONFIG.ui.modeSelection, GAME_MODES, {
    onSelect: (mode) => {
      session.selectMode(mode);
      modeSelectionScreen.setSelected(session.selectedMode);
    },
    onConfirm,
    onBack,
  });
  const selectionScreen = createCarSelectionScreen(document.body, CONFIG.ui.selection, CONFIG.cars.models, {
    onSelect: (id) => {
      session.selectCarModel(id);
      selectionScreen.setSelected(session.selectedCarModelId);
      sceneRenderer.showCarPreview(CONFIG.race.car, session.selectedCarModelId);
    },
    onConfirm,
    onBack,
  });
  const trackSelectionScreen = createTrackSelectionScreen(document.body, CONFIG.ui.trackSelection, trackSummaries(CONFIG), lapOptions(CONFIG), {
    onSelect: (id) => {
      session.selectTrack(id);
      trackSelectionScreen.setSelected(session.selectedTrackId);
    },
    onSelectLaps: (laps) => {
      session.selectLaps(laps);
      trackSelectionScreen.setSecondarySelected(session.selectedLaps);
    },
    onConfirm,
    onBack,
  });

  const routeSelectionScreen = createRouteSelectionScreen(
    document.body,
    CONFIG.ui.routeSelection,
    CONFIG.ui.trackSelection.difficultyLabels,
    routeSummaries(CONFIG),
    {
      onSelect: (id) => {
        session.selectRoute(id);
        routeSelectionScreen.setSelected(session.selectedRouteId);
      },
      onConfirm,
      onBack,
    },
  );

  const summaryScreen = new SummaryScreen(document.body, CONFIG.ui.summary, CONFIG.ui.trackSelection.difficultyLabels, {
    onConfirm,
    onBack,
  }, CONFIG.ui.modeSelection.modes);
  const selectionScreens = [modeSelectionScreen, selectionScreen, trackSelectionScreen, routeSelectionScreen, summaryScreen];

  // Muestra la pantalla del paso en curso de la selección (la vista previa del coche sigue de fondo).
  function showSelectionStep() {
    if (stateMachine.state !== GameState.SELECCION) return; // al confirmar el resumen o volver al menú, cambia de estado
    for (const screen of selectionScreens) screen.hide();
    const step = session.selectionStep;
    if (step === SelectionStep.MODE) modeSelectionScreen.show(session.selectedMode);
    else if (step === SelectionStep.CAR) selectionScreen.show(session.selectedCarModelId);
    else if (step === SelectionStep.TRACK) trackSelectionScreen.show(session.selectedTrackId, session.selectedLaps);
    else if (step === SelectionStep.ROUTE) routeSelectionScreen.show(session.selectedRouteId);
    else summaryScreen.show(raceSetupSummary(CONFIG, session.pendingSetup));
  }

  // Igual que el menú: la pantalla de resultados solo avisa y la máquina de estados decide (RF-057, RF-058, RF-008).
  const resultsScreen = new ResultsScreen(document.body, CONFIG.ui.results, {
    onRepeat: () => stateMachine.repeatRace(),
    onNewRace: () => stateMachine.chooseAnotherRace(),
    onMenu: () => stateMachine.backToMenu(),
  });

  // Solo muestra u oculta pantallas y crea o libera la escena; la lógica decide los estados (RNF-04, RNF-05).
  stateMachine.onChange((from, to) => {
    if (from === GameState.PAUSA) {
      pauseMenu.hide();
      hud.setPaused(false);
      keyboard.setPaused(false);
      lastTime = null; // el primer fotograma no avanza: nada del tiempo en pausa llega a la simulación
    }
    if (to === GameState.PAUSA) {
      keyboard.setPaused(true);
      hud.setPaused(true); // la señal de salida no queda debajo del menú de pausa
      pauseMenu.show();
    } else if (to === GameState.PARRILLA) {
      // También al repetir desde resultados (RF-057) o reiniciar desde la pausa (RF-026): la sesión ya ha creado
      // una carrera nueva y `buildRace` libera la escena anterior (RNF-04).
      for (const screen of selectionScreens) screen.hide();
      sceneRenderer.disposePreview();
      resultsScreen.hide();
      sceneRenderer.buildRace(session.race);
      speedFeel.reset(); // la cámara empieza como con el coche parado
      // El minimapa, en los dos modos: el circuito con los diez o la ruta con sus puertas y el jugador (RF-071).
      minimapLayout = buildMinimapLayout(session.race, CONFIG.ui.minimap);
      minimap.setLayout(minimapLayout);
      minimap.show();
      lastTime = null;
      keyboard.setEnabled(true); // las flechas conducen y no actúan sobre el navegador (RF-010)
      hud.show();
    } else if (to === GameState.RESULTADOS) {
      keyboard.setEnabled(false); // los controles del jugador se detienen (RF-025)
      hud.hide();
      minimap.hide();
      const { race } = session;
      // En contrarreloj, sin clasificación, estimaciones ni puntos provisionales (RF-072; RN-02, RN-03 y RN-05 son
      // solo del modo Circuito).
      if (race.mode === GameMode.CONTRARRELOJ) {
        resultsScreen.showTimeTrial(timeTrialResultsTexts(buildTimeTrialResults(race), CONFIG.ui.timeTrialResults));
      } else {
        resultsScreen.show(resultsTexts(buildRaceResults(race), CONFIG.ui.results));
      }
    } else if (to === GameState.MENU || to === GameState.SELECCION) {
      // También al elegir otra carrera desde resultados (RF-058): se libera la escena de la anterior (RNF-04).
      keyboard.setEnabled(false);
      hud.hide();
      minimap.hide();
      resultsScreen.hide();
      sceneRenderer.disposeRace();
      if (to === GameState.MENU) {
        for (const screen of selectionScreens) screen.hide();
        sceneRenderer.disposePreview();
        mainMenu.show();
      } else {
        mainMenu.hide();
        showSelectionStep();
        sceneRenderer.showCarPreview(CONFIG.race.car, session.selectedCarModelId);
      }
    }
  });

  function frame(time) {
    perf?.beginFrame(time);
    const dt = lastTime === null ? 0 : (time - lastTime) / 1000;
    lastTime = time;
    // La sesión avanza la carrera y cambia de estado (salida, resultados); aquí solo se traducen las teclas.
    const race = session.race;
    if (race) {
      // En el modo de medición conduce el piloto automático y el escenario provoca las destrucciones.
      const input = perf ? perf.playerInput(race, dt) : inputFromKeys(keyboard.pressedKeys, CONFIG.controls);
      const advance = () => session.step(dt, { [race.player.id]: input });
      if (perf) perf.step(race, advance);
      else advance();
      hud.update(raceHudTexts(race, CONFIG));
      if (minimapLayout) minimap.update(minimapMarkers(race, minimapLayout.transform));
      for (const participant of race.participants) sceneRenderer.updateCar(participant);
      if (race.traffic) sceneRenderer.updateTraffic(race.traffic); // el tráfico de una ruta (RF-068)
      // En la pausa la cámara no avanza: ni se abre ni vibra.
      const cameraDt = stateMachine.state === GameState.PAUSA ? 0 : dt;
      sceneRenderer.setCamera(speedFeel.frame(computeChaseCamera(race.player, CONFIG.render.chaseCamera), race.player, cameraDt));
    } else if (stateMachine.state === GameState.SELECCION) {
      sceneRenderer.spinCarPreview(dt);
    }
    // Fuera del `if`: sin carrera también calla el motor y se olvida la carrera descartada.
    audio.update(soundCues.update(stateMachine.state, session.race));
    sceneRenderer.render();
    perf?.endFrame(webglRenderer.info.render, session.race);
    requestAnimationFrame(frame);
  }

  console.info(`Crash Circuit: estado inicial ${stateMachine.state}`);
  perf?.start(session, stateMachine);
  requestAnimationFrame(frame);
}
