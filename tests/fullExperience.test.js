// Criterio de entrega de E7, de extremo a extremo y con semilla fija: toda la experiencia, desde la selección
// hasta los resultados y nuevas partidas, funciona sin interrupciones y sin arrastrar nada de una carrera a la
// siguiente (RF-008, RF-026, RF-054, RF-055, RF-057, RF-058, RF-059, CA-06, CA-08). Sesión, menús, resultados,
// sonido y escena reales, con un DOM, un audio y un renderizador falsos, conectados como en `game.js`
// (`tests/helpers/connectedGame.js`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config/config.js';
import { GameState } from '../src/logic/gameState.js';
import { defaultRaceSetup } from '../src/logic/raceSetup.js';
import { GameMode } from '../src/logic/gameMode.js';
import { openGame } from './helpers/connectedGame.js';
import { withFakeDocument, withFakeWindow } from './helpers/fakeDocument.js';

const SEED = 3;
const RESULTS = CONFIG.ui.results;
const FIRST = Object.freeze({ mode: GameMode.CIRCUITO, carModelId: CONFIG.cars.models[1].id, trackId: 'ribera', laps: 1 });
const SECOND = Object.freeze({ mode: GameMode.CIRCUITO, carModelId: CONFIG.cars.models[3].id, trackId: 'sierra', laps: 3 });

test('menú, carreras, pausa, repetir, reiniciar, abandonar y elegir otra carrera, sin arrastrar nada (E7)', () => {
  withFakeWindow(() => withFakeDocument((container) => {
    const game = openGame(container, { seed: SEED });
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
  }));
});
