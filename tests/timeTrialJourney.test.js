// Modo Contrarreloj de extremo a extremo (E9, #153; RF-061, RF-062, RF-063 parcial): del menú a una ruta, cuenta
// atrás, conducción, pausa, reinicio y abandono al menú, y después una carrera del modo Circuito como siempre.
// Sesión, menús, HUD, sonido y escena reales, con un DOM, un audio y un renderizador falsos, conectados como en
// `game.js` (`tests/helpers/connectedGame.js`). Al salir no queda nada de la contrarreloj (RNF-04, RNF-10 parcial).
// Desde #155, también el HUD (tiempo restante y tramo, RF-070) y el minimapa de la ruta (RF-071); desde #156, el
// tráfico de la ruta (RF-068), que se congela en la pausa y no existe en el modo Circuito.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config/config.js';
import { GameMode } from '../src/logic/gameMode.js';
import { GameState } from '../src/logic/gameState.js';
import { defaultRaceSetup } from '../src/logic/raceSetup.js';
import { autopilot } from './helpers/autopilot.js';
import { openGame } from './helpers/connectedGame.js';
import { allElements, findByClass, withFakeDocument, withFakeWindow } from './helpers/fakeDocument.js';

const SEED = 5;
const TIME_TRIAL = Object.freeze({ mode: GameMode.CONTRARRELOJ, carModelId: CONFIG.cars.models[2].id, routeId: 'pinar' });
const CIRCUIT = Object.freeze({ mode: GameMode.CIRCUITO, carModelId: CONFIG.cars.models[0].id, trackId: 'llanura', laps: 1 });
const NO_GPU = Object.freeze({ geometries: 0, materials: 0, textures: 0, instancedMeshes: 0 });

/** Rayas visibles del minimapa con esa clase (las que sobran de una ruta anterior quedan ocultas para reutilizarse). */
const visible = (container, className) =>
  findByClass(container, className).filter((element) => element.attributes.display !== 'none');

test('contrarreloj: menú, ruta, cuenta atrás, pausa, reinicio y abandono; después el modo Circuito sigue igual', () => {
  withFakeWindow(() => withFakeDocument((container) => {
    const game = openGame(container, { seed: SEED });
    const { machine, session, click } = game;
    const atMenu = game.footprint();
    assert.deepEqual(atMenu.gpu, NO_GPU);

    // Menú -> selección del modo, con Circuito marcado por defecto, y la ruta elegida.
    click('menu__start', CONFIG.ui.menu.startLabel);
    assert.equal(session.selectedMode, GameMode.CIRCUITO);
    game.startFromSelection(21, TIME_TRIAL);
    const trial = session.race;
    assert.equal(trial.mode, GameMode.CONTRARRELOJ);
    assert.equal(trial.participants.length, 1, 'solo el coche del jugador');
    assert.equal(trial.track.closed, false, 'la ruta es abierta');
    assert.ok(trial.traffic.vehicles.length > 0, 'con tráfico en la ruta');
    assert.ok(game.scene.getObjectByName('traffic'), 'y se dibuja');
    // Minimapa de la ruta (RF-071): visible, con los checkpoints y la meta y solo el marcador del jugador.
    const [minimapRoot] = findByClass(container, 'minimap');
    assert.equal(minimapRoot.hidden, false, 'con minimapa en la contrarreloj');
    assert.equal(visible(container, 'minimap__gate--checkpoint').length, trial.track.checkpoints.length);
    assert.equal(visible(container, 'minimap__gate--finish').length, 1);
    // Tiempo restante y tramo en el HUD (RF-070).
    const [remaining] = findByClass(container, 'hud__remaining');
    const [section] = findByClass(container, 'hud__section');
    game.step();
    assert.notEqual(remaining.textContent, '', 'se ve el tiempo restante');
    assert.equal(section.textContent, `Tramo 1/${trial.track.checkpoints.length + 1}`);
    assert.equal(findByClass(container, 'minimap__marker--player').length, 1);

    // Cuenta atrás sin moverse, aunque se acelere.
    const start = { x: trial.player.x, z: trial.player.z };
    // (El fotograma que da la salida ya puede mover el coche con el tiempo que sobra de la cuenta atrás.)
    let countdownFrames = 0;
    game.stepUntil(() => machine.state === GameState.EN_CARRERA, () => {
      assert.deepEqual({ x: trial.player.x, z: trial.player.z }, start, 'quieto en la cuenta atrás');
      countdownFrames += 1;
      return { accelerate: true, brake: false, left: false, right: false };
    });
    assert.ok(countdownFrames > 60, 'hay cuenta atrás');

    // Conducción: se avanza por la ruta, se cruzan checkpoints en orden y suena la partida.
    const drive = () => autopilot(session.race, session.race.player, { lookahead: 12, topSpeed: 18, cornerSpeed: 10 });
    game.stepUntil(() => session.race.player.progress.checkpointIndex >= 1, drive);
    game.step();
    assert.equal(section.textContent, `Tramo 2/${trial.track.checkpoints.length + 1}`, 'el tramo sube con el checkpoint');
    assert.ok(game.context.playing.length > 0, 'suena la partida');
    assert.equal(session.race.player.progress.laps, 0, 'sin vueltas');

    // Pausa: todo congelado.
    game.pressPause();
    assert.equal(machine.state, GameState.PAUSA);
    const frozen = structuredClone(session.race.participants);
    const frozenTraffic = structuredClone(session.race.traffic);
    for (let i = 0; i < 60; i++) game.step();
    assert.deepEqual(session.race.participants, frozen);
    assert.deepEqual(session.race.traffic, frozenTraffic, 'también el tráfico (RF-073)');

    // Reinicio desde la pausa: la misma ruta desde cero.
    game.expectNewRace(22, TIME_TRIAL, () => click('pause__button', CONFIG.ui.pause.restartLabel));
    game.stepUntil(() => machine.state === GameState.EN_CARRERA);
    game.stepUntil(() => session.race.clock.raceTime >= 2, drive);

    // Abandono -> menú, sin restos de la contrarreloj.
    game.pressPause();
    click('pause__button', CONFIG.ui.pause.abandonLabel);
    game.expectNoRace(GameState.MENU);
    // El minimapa conserva, oculto, sus elementos para la partida siguiente (se reutilizan, RNF-04).
    const afterTimeTrial = game.footprint();
    assert.deepEqual(
      { ...afterTimeTrial, elements: 0, soundNodes: 0 },
      { ...atMenu, elements: 0, soundNodes: 0 },
    );
    assert.equal(minimapRoot.hidden, true);
    const minimapElements = allElements(minimapRoot).length;
    assert.deepEqual(game.footprint().gpu, NO_GPU);

    // El modo Circuito, como siempre: diez participantes, minimapa y resultados.
    click('menu__start', CONFIG.ui.menu.startLabel);
    assert.deepEqual(session.pendingSetup, defaultRaceSetup(CONFIG));
    game.startFromSelection(23, CIRCUIT);
    assert.equal(session.race.mode, GameMode.CIRCUITO);
    assert.equal(session.race.participants.length, 10);
    assert.equal(session.race.traffic, undefined, 'sin tráfico en el circuito');
    assert.equal(game.scene.getObjectByName('traffic'), undefined);
    game.drive(2);
    game.finish();
    game.checkResults();
    assert.equal(visible(container, 'minimap__gate').length, 0, 'en el circuito no hay puertas');
    click('results__button', CONFIG.ui.results.menuLabel);
    game.expectNoRace(GameState.MENU);
    assert.deepEqual(game.footprint().gpu, NO_GPU);

    // Otra contrarreloj: el minimapa vuelve a la ruta reutilizando sus elementos, sin acumular.
    click('menu__start', CONFIG.ui.menu.startLabel);
    game.startFromSelection(24, TIME_TRIAL);
    game.stepUntil(() => machine.state === GameState.EN_CARRERA);
    assert.equal(visible(container, 'minimap__gate').length, session.race.track.checkpoints.length + 1);
    game.pressPause();
    click('pause__button', CONFIG.ui.pause.abandonLabel);
    game.expectNoRace(GameState.MENU);
    assert.equal(allElements(minimapRoot).length, minimapElements, 'el minimapa no acumula elementos');
    assert.deepEqual(game.footprint().gpu, NO_GPU);
  }));
});
