// Pausa, reanudar, reiniciar y abandonar en contrarreloj (E9, #159; RF-073, RN-09 parcial, CA-15; RNF-04 y RNF-10
// parcial), con el juego conectado como en `game.js` (`tests/helpers/connectedGame.js`): las teclas de pausa de la
// configuración funcionan igual que en el modo Circuito; en pausa se congelan el coche, el tráfico, el tiempo
// restante, el tiempo total, el bloqueo del coche destruido y su protección, y al reanudar todo sigue sin saltos;
// reiniciar devuelve la misma ruta y el mismo coche a su estado inicial, con nueva cuenta atrás; abandonar vuelve al
// menú sin recargar; y las dos opciones liberan el tráfico, los efectos y el paisaje de la partida anterior.
// Sin navegador. Cómo se ve y cómo suena se comprueba jugando.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config/config.js';
import { GameMode } from '../src/logic/gameMode.js';
import { GameState } from '../src/logic/gameState.js';
import { createDamage } from '../src/logic/impact.js';
import { ParticipantStatus } from '../src/logic/race.js';
import { ClockPhase } from '../src/logic/raceClock.js';
import { routeTimes } from '../src/logic/timeTrialClock.js';
import { pointAtDistance, rightOf, routeSectionCount } from '../src/logic/track.js';
import { DT, LOCK_STEPS, NONE, PROTECTION_STEPS, wreck } from './helpers/accidents.js';
import { autopilot } from './helpers/autopilot.js';
import { openGame } from './helpers/connectedGame.js';
import { findByClass, withFakeDocument, withFakeWindow } from './helpers/fakeDocument.js';
import { raceGroups } from './helpers/sceneHarness.js';

const ROUTE_ID = 'pinar';
const TIME_TRIAL = Object.freeze({ mode: GameMode.CONTRARRELOJ, carModelId: CONFIG.cars.models[2].id, routeId: ROUTE_ID });
const CIRCUIT = Object.freeze({ mode: GameMode.CIRCUITO, carModelId: CONFIG.cars.models[0].id, trackId: 'llanura', laps: 1 });
const PAUSE_FRAMES = Math.round(10 / DT); // diez segundos de reloj de pared en pausa
const ALL_ARROWS = Object.freeze({ accelerate: true, brake: true, left: true, right: true });
const EPS = 1e-9;
const NO_GPU = Object.freeze({ geometries: 0, materials: 0, textures: 0, instancedMeshes: 0 });
const HUD_FIELDS = Object.freeze(['hud__remaining', 'hud__section', 'hud__timer', 'hud__speed', 'hud__points']);
const { car } = CONFIG.race;
const STRONG_CLOSING = CONFIG.impact.strongSpeed + 8; // m/s de acercamiento: por encima del umbral de golpe fuerte

/** Pulsa y suelta una tecla, como el jugador. */
function pressKey(code) {
  window.dispatch('keydown', { code, repeat: false, ctrlKey: false, metaKey: false, altKey: false, preventDefault() {} });
  window.dispatch('keyup', { code, preventDefault() {} });
}

/** Textos que muestra ahora el HUD de la contrarreloj. */
const hudTextsIn = (container) =>
  Object.fromEntries(HUD_FIELDS.map((className) => [className, findByClass(container, className)[0].textContent]));

const pauseMenuHidden = (container) => findByClass(container, 'pause')[0].hidden;

/** Conduce por la ruta con el piloto automático de las pruebas. */
const driver = (session) => () =>
  autopilot(session.race, session.race.player, { lookahead: 12, topSpeed: 18, cornerSpeed: 10 });

/**
 * Del menú a una contrarreloj en marcha, pasado el primer checkpoint (con tiempo sumado y tramo 2). Guarda en
 * `game.startHud` lo que mostraba el HUD en el primer fotograma de la cuenta atrás.
 */
function playTimeTrial(game, seed) {
  const { machine, session, click } = game;
  click('menu__start', CONFIG.ui.menu.startLabel);
  game.startFromSelection(seed, TIME_TRIAL);
  game.step(NONE);
  assert.equal(machine.state, GameState.CUENTA_ATRAS);
  game.startHud = hudTextsIn(game.container);
  game.stepUntil(() => machine.state === GameState.EN_CARRERA);
  game.stepUntil(() => session.race.player.progress.checkpointIndex >= 1, driver(session));
  game.step(driver(session)());
  assert.equal(session.race.timer.checkpoints, 1);
  return session.race;
}

/**
 * Pone un coche de tráfico delante del jugador, en su carril, y al jugador lanzado contra él por encima del umbral
 * de golpe fuerte; avanza hasta que se destruye (los dos quedan destruidos, como en `trafficCollisions.test.js`).
 */
function crashIntoTraffic(game) {
  const trial = game.session.race;
  const { track, traffic, player } = trial;
  const along = player.progress.progress + 40;
  const lane = Math.floor(traffic.lanes.length / 2);
  const offset = traffic.lanes[lane];
  const speed = CONFIG.timeTrial.traffic.speed.min;
  // Pose en el carril del coche de tráfico, a `distance` metros de la ruta y mirando hacia la meta.
  const pose = (distance) => {
    const point = pointAtDistance(track, distance);
    const side = rightOf(point.heading);
    return { x: point.x + side.x * offset, z: point.z + side.z * offset, heading: point.heading };
  };
  traffic.vehicles.push({
    id: 9000, along, lane, targetLane: null, offset, lateralSpeed: 0, speed, cruiseSpeed: speed, laneChangeIn: 1000,
    look: 0.3, ...pose(along),
  });
  Object.assign(player, {
    ...pose(along - car.length - 0.5), speed: speed + STRONG_CLOSING, slideX: 0, slideZ: 0, surfaceSample: null,
  });
  game.stepUntil(() => player.status === ParticipantStatus.DESTRUIDO);
  assert.ok(traffic.wrecks.length > 0, 'el coche de tráfico también queda destruido');
  assert.equal(player.score.accidents, 1);
}

/** Pausa con la tecla indicada, deja pasar diez segundos con todas las flechas y comprueba que nada cambia. */
function pauseAndCheckFrozen(game, code = CONFIG.controls.pause[0]) {
  const { machine, session, container, context } = game;
  pressKey(code);
  assert.equal(machine.state, GameState.PAUSA);
  assert.equal(pauseMenuHidden(container), false, 'se ve el menú de pausa');
  const before = structuredClone(session.race);
  const hud = hudTextsIn(container);
  for (let i = 0; i < PAUSE_FRAMES; i++) game.step(ALL_ARROWS);
  // Toda la partida: coche, progreso, tramos, tiempo restante y total, puntos, distancia, bloqueo, protección y
  // tráfico (con sus restos y su azar).
  assert.deepStrictEqual(structuredClone(session.race), before, 'en pausa no cambia nada');
  assert.deepEqual(hudTextsIn(container), hud, 'el HUD marca lo mismo');
  assert.equal(context.state, 'suspended', 'el sonido está en pausa');
  return before;
}

/** Reanuda con la tecla indicada. */
function resumeWith(game, code = CONFIG.controls.pause[0]) {
  pressKey(code);
  assert.equal(game.machine.state, GameState.EN_CARRERA);
  assert.equal(pauseMenuHidden(game.container), true);
  assert.equal(game.context.state, 'running', 'vuelve a sonar');
}

test('las teclas de pausa de la configuración pausan y reanudan la contrarreloj igual que una carrera (RF-073)', () => {
  assert.ok(CONFIG.controls.pause.length > 0);
  withFakeWindow(() => withFakeDocument((container) => {
    const game = openGame(container, { seed: 3 });
    const { machine, click } = game;
    for (const [seed, setup] of [[31, TIME_TRIAL], [32, CIRCUIT]]) {
      click('menu__start', CONFIG.ui.menu.startLabel);
      game.startFromSelection(seed, setup);
      game.stepUntil(() => machine.state === GameState.EN_CARRERA);
      for (const code of CONFIG.controls.pause) {
        pressKey(code);
        assert.equal(machine.state, GameState.PAUSA, `${setup.mode}: ${code} pausa`);
        assert.equal(pauseMenuHidden(container), false);
        pressKey(code);
        assert.equal(machine.state, GameState.EN_CARRERA, `${setup.mode}: ${code} reanuda`);
        assert.equal(pauseMenuHidden(container), true);
      }
      // Desde el menú de pausa también se reanuda.
      pressKey(CONFIG.controls.pause[0]);
      click('pause__button', CONFIG.ui.pause.resumeLabel);
      assert.equal(machine.state, GameState.EN_CARRERA);
      pressKey(CONFIG.controls.pause[0]);
      click('pause__button', CONFIG.ui.pause.abandonLabel);
      game.expectNoRace(GameState.MENU);
    }
  }));
});

test('CA-15: en pausa se congelan el coche, el tráfico, el tiempo restante y el tiempo total; al reanudar siguen sin saltos', () => {
  withFakeWindow(() => withFakeDocument((container) => {
    const game = openGame(container, { seed: 5 });
    const trial = playTimeTrial(game, 21);
    assert.ok(trial.traffic.vehicles.length > 0, 'en mitad de una ruta con tráfico');
    assert.ok(trial.player.speed > 1, 'el coche va lanzado');
    const before = pauseAndCheckFrozen(game);
    // Se reanuda con la otra tecla de pausa (si la hay).
    resumeWith(game, CONFIG.controls.pause.at(-1));

    game.step(driver(game.session)());
    const { timer, player, traffic } = game.session.race;
    assert.equal(timer.checkpoints, before.timer.checkpoints);
    assert.ok(Math.abs(before.timer.remaining - timer.remaining - DT) < EPS, 'el tiempo restante sigue desde el mismo valor');
    assert.ok(Math.abs(timer.elapsed - before.timer.elapsed - DT) < EPS, 'y el tiempo total también');
    const moved = Math.hypot(player.x - before.participants[0].x, player.z - before.participants[0].z);
    assert.ok(moved <= CONFIG.carPerformance.maxSpeed * DT + EPS, 'el coche sigue desde donde estaba');
    assert.ok(Math.abs(player.speed - before.participants[0].speed) < CONFIG.carPerformance.maxSpeed * 0.1, 'sin cambio brusco de velocidad');
    let compared = 0;
    for (const vehicle of traffic.vehicles) {
      const previous = before.traffic.vehicles.find((other) => other.id === vehicle.id);
      if (!previous) continue;
      compared += 1;
      const advanced = vehicle.along - previous.along;
      assert.ok(advanced >= -EPS && advanced <= CONFIG.timeTrial.traffic.speed.max * DT + EPS, 'el tráfico sigue sin saltos');
    }
    assert.ok(compared > 0);
  }));
});

test('CA-15: pausar con el jugador destruido congela el reloj y el bloqueo; reaparece tras 3 s activos y la protección también se congela', () => {
  withFakeWindow(() => withFakeDocument((container) => {
    const game = openGame(container, { seed: 5 });
    const trial = playTimeTrial(game, 21);
    // Sin tráfico alrededor, para que nada más cambie lo que se mide.
    trial.traffic.vehicles = [];
    trial.traffic.density = 0;
    wreck(trial.player);
    let destroyedFrames = 0;
    const startRemaining = trial.timer.remaining;
    for (let i = 0; i < 30; i++) {
      game.step(ALL_ARROWS);
      destroyedFrames += 1;
    }
    assert.equal(trial.player.status, ParticipantStatus.DESTRUIDO);

    const paused = pauseAndCheckFrozen(game);
    assert.equal(paused.participants[0].status, ParticipantStatus.DESTRUIDO);
    resumeWith(game);
    while (trial.player.status === ParticipantStatus.DESTRUIDO) {
      game.step(ALL_ARROWS);
      destroyedFrames += 1;
      assert.ok(destroyedFrames <= LOCK_STEPS + 1, 'no tarda más que el bloqueo');
    }
    assert.ok(destroyedFrames >= LOCK_STEPS - 1, 'el tiempo en pausa no cuenta para reaparecer (RN-04)');
    // El reloj ha bajado justo el tiempo activo con el coche destruido (RN-09), nada del de la pausa.
    assert.ok(Math.abs(startRemaining - trial.timer.remaining - destroyedFrames * DT) < 1e-6);

    // Reaparecido y protegido: la protección también se congela en la pausa.
    assert.ok(trial.player.protection, 'con protección tras reaparecer');
    let protectedFrames = 0;
    for (let i = 0; i < 20; i++) {
      game.step(NONE);
      protectedFrames += 1;
    }
    const withProtection = pauseAndCheckFrozen(game);
    assert.ok(withProtection.participants[0].protection.timeLeft > 0);
    resumeWith(game);
    while (trial.player.protection) {
      game.step(NONE);
      protectedFrames += 1;
      assert.ok(protectedFrames <= PROTECTION_STEPS + 1, 'no dura más que la protección');
    }
    assert.ok(protectedFrames >= PROTECTION_STEPS - 1);
  }));
});

test('CA-15: reiniciar desde la pausa devuelve la misma ruta y el mismo coche al estado inicial, con nueva cuenta atrás', () => {
  withFakeWindow(() => withFakeDocument((container) => {
    const game = openGame(container, { seed: 5 });
    const { machine, session, click } = game;
    const first = playTimeTrial(game, 21);
    crashIntoTraffic(game);
    for (let i = 0; i < 10; i++) game.step(NONE);
    assert.ok(first.distance > 0);
    assert.notDeepEqual(first.player.damage, createDamage(), 'con daños');
    assert.ok(first.score.accidentPenalty > 0, 'y con un accidente en la puntuación');
    pauseAndCheckFrozen(game);

    // Al entrar en la parrilla, `connectedGame` comprueba que no suena nada y que la escena anterior (tráfico, restos,
    // efectos de destrucción, ruta y paisaje) se ha liberado entera; `expectNewRace`, que la partida es igual que una
    // recién creada con la misma configuración.
    game.expectNewRace(22, TIME_TRIAL, () => click('pause__button', CONFIG.ui.pause.restartLabel));
    const trial = session.race;
    assert.notEqual(trial, first);
    assert.notEqual(trial.traffic, first.traffic);
    assert.equal(raceGroups(game.scene).length, 1, 'una sola escena: la de la partida nueva');
    assert.deepEqual(session.confirmedSetup, TIME_TRIAL, 'la misma ruta y el mismo coche');
    assert.equal(trial.player.carModelId, TIME_TRIAL.carModelId, 'el mismo coche');
    const { initialTime } = routeTimes(CONFIG.timeTrial, ROUTE_ID);
    assert.equal(trial.timer.remaining, Math.min(initialTime, CONFIG.timeTrial.maxRemainingTime), 'reloj al tiempo inicial');
    assert.equal(trial.timer.elapsed, 0);
    assert.equal(trial.timer.checkpoints, 0);
    assert.equal(trial.timer.sections, 0, 'tramos a 0');
    assert.equal(trial.timer.outcome, null);
    assert.equal(trial.distance, 0);
    assert.equal(trial.score.points, 0, 'puntos a 0');
    assert.equal(trial.score.accidents, 0);
    assert.equal(trial.player.score.accidents, 0);
    assert.deepEqual(trial.player.damage, createDamage(), 'sin daños');
    assert.equal(trial.player.status, ParticipantStatus.PARRILLA);
    assert.equal(trial.player.wreck, null);
    assert.equal(trial.player.protection, null);
    assert.deepEqual({ x: trial.player.x, z: trial.player.z }, { x: trial.track.start.x, z: trial.track.start.z }, 'en la salida');
    assert.equal(trial.traffic.wrecks.length, 0, 'sin restos de tráfico');

    // Nueva cuenta atrás: el HUD vuelve al principio y el reloj no baja hasta la salida.
    game.step(NONE);
    assert.equal(machine.state, GameState.CUENTA_ATRAS);
    // Tiempo restante inicial, tramo 1, tiempo total, velocidad y puntos a cero: lo mismo que al empezar la primera.
    assert.deepEqual(hudTextsIn(container), game.startHud, 'el HUD vuelve a como estaba al empezar');
    assert.equal(
      game.startHud.hud__section,
      CONFIG.ui.hud.timeTrial.sectionFormat.replace('{section}', 1).replace('{total}', routeSectionCount(trial.track)),
    );
    assert.notEqual(findByClass(container, 'hud__signal')[0].textContent, '', 'se ve la cuenta atrás');
    let countdownFrames = 0;
    game.stepUntil(() => machine.state === GameState.EN_CARRERA, () => {
      assert.equal(trial.timer.elapsed, 0, 'el reloj espera a la salida');
      countdownFrames += 1;
      return ALL_ARROWS;
    });
    const { steps, stepDuration } = CONFIG.race.countdown;
    assert.ok(countdownFrames * DT >= steps * stepDuration - 2 * DT, 'cuenta atrás completa');
    assert.equal(trial.clock.phase, ClockPhase.RUNNING);
  }));
});

test('CA-15: abandonar desde la pausa (también destruido) vuelve al menú sin recargar ni arrastrar nada de la partida', () => {
  withFakeWindow(() => withFakeDocument((container) => {
    const game = openGame(container, { seed: 5 });
    const { session, click, context } = game;
    const atMenu = game.footprint();
    assert.deepEqual(atMenu.gpu, NO_GPU);
    playTimeTrial(game, 21);
    crashIntoTraffic(game);
    pauseAndCheckFrozen(game);

    // `connectedGame` comprueba al entrar en el menú que la escena (tráfico, restos, efectos y paisaje) se ha
    // liberado entera y que no suena nada.
    click('pause__button', CONFIG.ui.pause.abandonLabel);
    game.expectNoRace(GameState.MENU);
    assert.equal(findByClass(container, 'menu')[0]?.hidden ?? false, false, 'se ve el menú principal');
    assert.equal(context.playing.length, 0);
    const after = game.footprint();
    assert.deepEqual(after.gpu, NO_GPU, 'nada de la partida en la GPU');
    // El minimapa conserva, ocultos, sus elementos para reutilizarlos (RNF-04); lo demás vuelve a como estaba.
    assert.deepEqual({ ...after, elements: 0, soundNodes: 0 }, { ...atMenu, elements: 0, soundNodes: 0 });
    // La selección siguiente parte de las opciones por defecto, y otra contrarreloj empieza como recién creada.
    click('menu__start', CONFIG.ui.menu.startLabel);
    assert.equal(session.selectedMode, GameMode.CIRCUITO);
    game.startFromSelection(23, TIME_TRIAL);
    assert.equal(session.race.timer.sections, 0);
    assert.equal(session.race.player.score.accidents, 0);
  }));
});
