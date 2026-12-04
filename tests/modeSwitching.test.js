// Cambiar de modo muchas veces sin recargar (CA-16, RF-061, RNF-04, RNF-10; #164): con el juego conectado como en
// `game.js` (`tests/helpers/connectedGame.js`), una sola sesión alterna tres veces Circuito → Contrarreloj →
// Contrarreloj en otra ruta → Circuito. En cada partida hay choques de verdad (destrucciones con su efecto y sus
// sonidos), checkpoints cruzados, puntos y tráfico, y se termina de formas distintas: llegando a los resultados,
// abandonando desde la pausa y reiniciando. Se comprueba que:
// - ninguna partida nueva hereda nada de la anterior (reloj, tramos, tráfico, rivales, puntos, clasificación): es
//   igual a una recién creada con su configuración, y su HUD es el de su modo;
// - al cambiar de ruta o de modo, y al reiniciar, se libera todo: al volver al menú, los objetos de la escena, la
//   memoria de la GPU (geometrías, materiales, texturas y mallas instanciadas, entre ellas el tráfico, el paisaje,
//   la decoración y las partículas), los nodos de sonido, los elementos y las escuchas son los mismos tras cada
//   vuelta; y en la parrilla, una partida repetida ocupa lo mismo que la primera vez.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config/config.js';
import { createRoutePilot } from '../src/dev/perfScenario.js';
import { carModels } from '../src/logic/carModels.js';
import { GameMode } from '../src/logic/gameMode.js';
import { GameState } from '../src/logic/gameState.js';
import { raceHudTexts } from '../src/logic/hudData.js';
import { ParticipantStatus } from '../src/logic/race.js';
import { ClockPhase } from '../src/logic/raceClock.js';
import { routeDefinitions } from '../src/logic/routeCatalog.js';
import { routeTimes } from '../src/logic/timeTrialClock.js';
import { trackDefinitions } from '../src/logic/trackCatalog.js';
import { crashIntoRocks } from './helpers/accidents.js';
import { openGame } from './helpers/connectedGame.js';
import { withFakeDocument, withFakeWindow } from './helpers/fakeDocument.js';

const CYCLES = 4;
const MODELS = carModels(CONFIG);
const TRACKS = trackDefinitions(CONFIG);
const ROUTES = routeDefinitions(CONFIG);
const NO_GPU = Object.freeze({ geometries: 0, materials: 0, textures: 0, instancedMeshes: 0 });

// Las partidas de cada vuelta. Los circuitos se repiten cada dos vueltas y la segunda ruta de una vuelta es la
// primera de la siguiente (con el mismo coche), para comparar lo que ocupa una partida repetida. En cuatro vueltas
// se pasa por las cuatro rutas y los cuatro coches.
const circuitOf = (cycle) =>
  Object.freeze({ mode: GameMode.CIRCUITO, carModelId: MODELS[cycle % 2].id, trackId: TRACKS[cycle % 2].id, laps: 1 });
const routeOf = (cycle, index) => {
  const at = (cycle + index) % ROUTES.length;
  return Object.freeze({ mode: GameMode.CONTRARRELOJ, carModelId: MODELS[at % MODELS.length].id, routeId: ROUTES[at].id });
};

/** Objetos 3D que hay en la escena. */
function sceneObjects(scene) {
  let count = 0;
  scene.traverse(() => count++);
  return count;
}

/** Una carrera del modo Circuito recién empezada: diez participantes a cero y nada de la contrarreloj. */
function checkFreshCircuit(race, setup, label) {
  assert.equal(race.mode, GameMode.CIRCUITO, label);
  assert.equal(race.track.id, setup.trackId, label);
  assert.equal(race.participants.length, CONFIG.race.maxParticipants, `${label}: los diez participantes`);
  for (const key of ['timer', 'traffic', 'trafficHits', 'distance', 'gates']) assert.equal(race[key], undefined, `${label}: sin ${key}`);
  assert.equal(race.winner, null, `${label}: sin ganador`);
  assert.equal(race.finalClassification, null, `${label}: sin clasificación final`);
  assert.equal(race.clock.phase, ClockPhase.COUNTDOWN, label);
  for (const participant of race.participants) {
    const who = `${label}: ${participant.name}`;
    assert.equal(participant.status, ParticipantStatus.PARRILLA, who);
    assert.equal(participant.score.points, 0, `${who}: puntos a cero`);
    assert.equal(participant.score.accidents, 0, who);
    assert.equal(participant.progress.laps, 0, who);
    assert.equal(participant.progress.checkpointIndex, 0, who);
    assert.equal(participant.protection, null, who);
    assert.equal(participant.finished, false, who);
  }
  const texts = raceHudTexts(race, CONFIG);
  assert.match(texts.position, /\/10$/, `${label}: HUD del circuito`);
  assert.equal(texts.remaining, '', `${label}: sin tiempo restante`);
}

/** Una contrarreloj recién empezada: solo el jugador, reloj de la ruta, tráfico nuevo y todo a cero. */
function checkFreshTimeTrial(trial, setup, label) {
  assert.equal(trial.mode, GameMode.CONTRARRELOJ, label);
  assert.equal(trial.track.id, setup.routeId, label);
  assert.equal(trial.participants.length, 1, `${label}: sin rivales`);
  assert.deepEqual(trial.drivers, {}, label);
  for (const key of ['standings', 'winner', 'finalClassification', 'totalLaps', 'leaderGap']) {
    assert.equal(trial[key], undefined, `${label}: sin ${key}`);
  }
  const { initialTime } = routeTimes(CONFIG.timeTrial, setup.routeId);
  assert.equal(trial.timer.remaining, Math.min(initialTime, CONFIG.timeTrial.maxRemainingTime), `${label}: reloj de la ruta`);
  assert.equal(trial.timer.elapsed, 0, label);
  assert.equal(trial.timer.sections, 0, `${label}: sin tramos`);
  assert.equal(trial.timer.outcome, null, label);
  assert.equal(trial.score.points, 0, `${label}: puntos a cero`);
  assert.equal(trial.distance, 0, label);
  assert.equal(trial.traffic.density, CONFIG.timeTrial.traffic.density[setup.routeId], `${label}: tráfico de su ruta`);
  assert.deepEqual(trial.traffic.wrecks, [], `${label}: sin restos`);
  assert.equal(trial.player.status, ParticipantStatus.PARRILLA, label);
  assert.equal(trial.player.score.accidents, 0, label);
  const texts = raceHudTexts(trial, CONFIG);
  assert.notEqual(texts.remaining, '', `${label}: HUD de la contrarreloj`);
  assert.equal(texts.position, '', `${label}: sin posición`);
}

test('CA-16: se alterna Circuito → Contrarreloj → Circuito varias veces sin recargar, sin arrastrar estado ni recursos (RNF-04, RNF-10)', () => {
  withFakeWindow(() => withFakeDocument((container) => {
    const game = openGame(container, { seed: 31 });
    const { machine, session, click, scene } = game;
    let seed = 100;
    const atStart = { footprint: game.footprint(), objects: sceneObjects(scene) };
    assert.deepEqual(atStart.footprint.gpu, NO_GPU);
    const atGrid = new Map(); // lo que ocupa cada partida en la parrilla, la primera vez
    let repeated = 0; // partidas comparadas con la primera de su configuración
    // Lo vivo en el menú tras cada salida de la segunda vuelta. La interfaz crea sus elementos la primera vez que los
    // necesita y después los reutiliza (el minimapa guarda ocultas las puertas de las rutas para la siguiente), y
    // algunos dependen del modo de la última partida (un marcador por coche: diez en Circuito, uno en Contrarreloj),
    // así que desde la segunda vuelta cada salida se compara con la misma de esa vuelta.
    const atMenu = new Map();
    let reference = false; // si esta vuelta es la de referencia
    let previous = null; // la partida anterior

    /** Empieza una partida desde la selección y comprueba que es nueva y que ocupa lo mismo que la vez anterior. */
    const start = (setup, label, fromMenu = true) => {
      if (fromMenu) click('menu__start', CONFIG.ui.menu.startLabel);
      game.startFromSelection(seed++, setup); // igual que una recién creada con esa configuración y semilla
      enter(setup, label);
    };
    const enter = (setup, label) => {
      const race = session.race;
      if (setup.mode === GameMode.CIRCUITO) checkFreshCircuit(race, setup, label);
      else checkFreshTimeTrial(race, setup, label);
      if (previous) {
        assert.notEqual(race, previous, label);
        for (const participant of race.participants) assert.ok(!previous.participants.includes(participant), `${label}: sin participantes de la anterior`);
      }
      previous = race;
      const key = JSON.stringify(setup);
      const occupied = { gpu: game.footprint().gpu, objects: sceneObjects(scene) };
      if (atGrid.has(key)) {
        assert.deepEqual(occupied, atGrid.get(key), `${label}: ocupa lo mismo que la primera vez`);
        repeated += 1;
      } else {
        atGrid.set(key, occupied);
      }
    };
    /** Vuelve al menú y comprueba que no queda nada de la partida. */
    const backAtMenu = (stage, label) => {
      game.expectNoRace(GameState.MENU);
      const footprint = game.footprint();
      assert.deepEqual(footprint.gpu, NO_GPU, `${label}: nada en la GPU`);
      assert.equal(sceneObjects(scene), atStart.objects, `${label}: la escena como al empezar`);
      // Sin interfaz (que crea sus elementos una vez y los reutiliza), lo vivo es lo mismo que antes de jugar.
      const withoutUi = ({ elements, elementListeners, ...rest }) => rest;
      assert.deepEqual(withoutUi(footprint), withoutUi(atStart.footprint), `${label}: GPU, sonidos y escuchas como al empezar`);
      if (reference) atMenu.set(stage, footprint);
      else if (atMenu.has(stage)) assert.deepEqual(footprint, atMenu.get(stage), `${label}: lo mismo que en la segunda vuelta`);
    };
    const abandon = (stage, label) => {
      game.pressPause();
      click('pause__button', CONFIG.ui.pause.abandonLabel);
      backAtMenu(stage, label);
    };
    /** Estrella al jugador (y a quien se indique) contra una roca en plena partida y deja ver el efecto un segundo. */
    const crash = (cars) => {
      crashIntoRocks(session.race, cars, () => game.step());
      for (let i = 0; i < 60; i++) game.step();
      assert.ok(game.context.playing.length > 0, 'suena la partida');
    };

    for (let cycle = 0; cycle < CYCLES; cycle++) {
      reference = cycle === 1;
      // Circuito: una carrera con rivales, destrucciones y puntos.
      const circuit = circuitOf(cycle);
      const circuitLabel = `vuelta ${cycle + 1}, circuito ${circuit.trackId}`;
      start(circuit, circuitLabel);
      game.drive(4);
      const race = session.race;
      const rival = race.participants.find((p) => !p.isPlayer && p.status === ParticipantStatus.EN_CARRERA && p.protection === null);
      crash([race.player, rival]);
      assert.equal(race.player.score.accidents, 1);
      if (cycle === 1) {
        // Reiniciar desde la pausa: la misma carrera desde cero.
        game.pressPause();
        game.expectNewRace(seed++, circuit, () => click('pause__button', CONFIG.ui.pause.restartLabel));
        enter(circuit, `${circuitLabel}, reiniciada`);
        game.drive(2);
      }
      if (cycle === 0) {
        game.finish();
        assert.equal(machine.state, GameState.RESULTADOS);
        click('results__button', CONFIG.ui.results.menuLabel);
        backAtMenu('circuit', circuitLabel);
      } else {
        abandon('circuit', circuitLabel);
      }

      // Contrarreloj: tráfico, un checkpoint (tiempo y tramo), una destrucción y el reinicio desde la pausa.
      const route = routeOf(cycle, 0);
      const routeLabel = `vuelta ${cycle + 1}, ruta ${route.routeId}`;
      start(route, routeLabel);
      game.stepUntil(() => machine.state === GameState.EN_CARRERA);
      const trial = session.race;
      const pilot = createRoutePilot(trial, CONFIG.performance.scenario.timeTrial.pilot);
      game.stepUntil(() => trial.player.progress.checkpointIndex >= 1, pilot);
      assert.equal(trial.timer.sections, 1, 'un tramo completado');
      assert.ok(trial.score.points > 0, 'con puntos');
      crash([trial.player]);
      game.pressPause();
      game.expectNewRace(seed++, route, () => click('pause__button', CONFIG.ui.pause.restartLabel));
      enter(route, `${routeLabel}, reiniciada`);
      game.stepUntil(() => machine.state === GameState.EN_CARRERA);
      game.stepUntil(() => session.race.clock.raceTime >= 3, createRoutePilot(session.race, CONFIG.performance.scenario.timeTrial.pilot));
      abandon('route', routeLabel);

      // Otra ruta, y vuelta al menú.
      const other = routeOf(cycle, 1);
      const otherLabel = `vuelta ${cycle + 1}, ruta ${other.routeId}`;
      start(other, otherLabel);
      game.stepUntil(() => machine.state === GameState.EN_CARRERA);
      game.stepUntil(() => session.race.clock.raceTime >= 5, createRoutePilot(session.race, CONFIG.performance.scenario.timeTrial.pilot));
      crash([session.race.player]);
      abandon('other', otherLabel);
    }
    // Se han repetido configuraciones de los dos modos: los dos circuitos, las rutas que se vuelven a jugar en la
    // vuelta siguiente y todos los reinicios.
    assert.deepEqual(new Set([...atGrid.keys()].map((key) => JSON.parse(key).mode)), new Set([GameMode.CIRCUITO, GameMode.CONTRARRELOJ]));
    assert.ok(repeated >= 2 * CYCLES, `${repeated} partidas repetidas`);

    // Y después de todo, otra carrera del modo Circuito empieza igual que la primera.
    start(circuitOf(0), 'circuito final');
    game.stepUntil(() => machine.state === GameState.EN_CARRERA);
    abandon('circuit', 'circuito final');
  }));
});
