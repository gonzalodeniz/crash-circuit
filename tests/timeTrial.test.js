// Modo Contrarreloj (E9; RF-061, RF-062, RF-007 modificado, RF-063 parcial, RN-11 parcial): elección del modo,
// selección de coche y ruta sin vueltas, resumen, configuración confirmada con el modo, la partida con el jugador
// solo en la ruta, la cuenta atrás, la salida de calzada, los choques y la pausa con abandono. Sin navegador.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config/config.js';
import { carModels } from '../src/logic/carModels.js';
import { DEFAULT_GAME_MODE, GAME_MODES, GameMode, requireGameMode } from '../src/logic/gameMode.js';
import { GameState, GameStateMachine } from '../src/logic/gameState.js';
import { buildTimeTrialHudData, groundSpeed, raceHudTexts, timeTrialHudTexts } from '../src/logic/hudData.js';
import { ParticipantStatus } from '../src/logic/race.js';
import { ClockPhase } from '../src/logic/raceClock.js';
import { RaceSession, SelectionStep } from '../src/logic/raceSession.js';
import { createRaceFromSetup, createRaceSetup, defaultRaceSetup, raceSetupSummary } from '../src/logic/raceSetup.js';
import { createSeededRandom } from '../src/logic/random.js';
import { routeDefinitions } from '../src/logic/routeCatalog.js';
import { createTimeTrial, stepTimeTrial } from '../src/logic/timeTrial.js';
import { forwardOf, nearestOnCenterline, pointAtDistance, rightOf } from '../src/logic/track.js';
import { crashIntoRocks } from '../src/dev/perfScenario.js';
import { SummaryScreen } from '../src/ui/summaryScreen.js';
import { DT, NONE } from './helpers/accidents.js';
import { autopilot, CORNERING_AUTOPILOT } from './helpers/autopilot.js';
import { withFakeDocument } from './helpers/fakeDocument.js';

const ROUTES = routeDefinitions(CONFIG);
const GAS = Object.freeze({ ...NONE, accelerate: true });
const TRIAL = Object.freeze({ mode: GameMode.CONTRARRELOJ, carModelId: 'trueno', routeId: 'acantilado' });
const COUNTDOWN_STEPS = Math.ceil((CONFIG.race.countdown.steps * CONFIG.race.countdown.stepDuration) / DT) + 1;

function createSession() {
  const machine = new GameStateMachine();
  // La fuente de azar (rivales y tráfico) se puede volver a sembrar para comparar con una partida recién creada.
  let source = createSeededRandom(7);
  const session = new RaceSession(machine, CONFIG, { random: () => source() });
  const states = [];
  machine.onChange((from, to) => states.push(to));
  const reseed = (seed) => {
    source = createSeededRandom(seed);
  };
  return { machine, session, states, reseed };
}

/** Una contrarreloj recién creada con la fuente de azar sembrada con `seed`, para compararla con la de la sesión. */
const freshTrial = (setup, seed) => createRaceFromSetup(CONFIG, setup, createSeededRandom(seed));

/** Recorre la selección de una contrarreloj: modo, coche, ruta y resumen. */
function startTimeTrial({ machine, session }, { carModelId, routeId } = TRIAL) {
  machine.openSelection();
  session.selectMode(GameMode.CONTRARRELOJ);
  session.confirmSelection();
  session.selectCarModel(carModelId);
  session.confirmSelection();
  assert.equal(session.selectionStep, SelectionStep.ROUTE);
  session.selectRoute(routeId);
  session.confirmSelection();
  assert.equal(session.selectionStep, SelectionStep.SUMMARY);
  session.confirmSelection();
}

/** Da pasos hasta la señal de salida, con el acelerador pisado: el coche no debe moverse antes. */
function toGo({ machine, session }) {
  for (let i = 0; i < COUNTDOWN_STEPS * 2 && machine.state !== GameState.EN_CARRERA; i++) {
    session.step(DT, { player: GAS });
  }
  assert.equal(machine.state, GameState.EN_CARRERA);
}

/** Coloca al jugador a `along` metros de la ruta, `lateral` a la derecha, mirando hacia la meta. */
function placePlayer(trial, along, { lateral = 0, speed = 0 } = {}) {
  const center = pointAtDistance(trial.track, along);
  const right = rightOf(center.heading);
  Object.assign(trial.player, {
    x: center.x + right.x * lateral, z: center.z + right.z * lateral, heading: center.heading, speed, surfaceSample: null,
  });
}

function runningTrial(setup = TRIAL) {
  const trial = createTimeTrial(CONFIG, setup.carModelId, setup.routeId);
  for (let i = 0; i < COUNTDOWN_STEPS; i++) stepTimeTrial(trial, { player: NONE }, DT, CONFIG);
  assert.equal(trial.clock.phase, ClockPhase.RUNNING);
  // Sin tráfico: desde #157 es sólido y estorbaría lo que se prueba aquí (sus choques, en `trafficCollisions.test.js`).
  trial.traffic.vehicles = [];
  trial.traffic.density = 0;
  return trial;
}

test('hay dos modos de juego y «Circuito» es el preseleccionado (RF-061)', () => {
  assert.deepEqual(GAME_MODES, [GameMode.CIRCUITO, GameMode.CONTRARRELOJ]);
  assert.equal(DEFAULT_GAME_MODE, GameMode.CIRCUITO);
  assert.throws(() => requireGameMode('ARCADE'), /Modo de juego desconocido/);
  for (const mode of GAME_MODES) {
    assert.ok(CONFIG.ui.modeSelection.modes[mode].name.length > 0);
    assert.ok(CONFIG.ui.modeSelection.modes[mode].description.length > 0);
  }
  assert.deepEqual(GAME_MODES.map((mode) => CONFIG.ui.modeSelection.modes[mode].name), ['Circuito', 'Contrarreloj']);
  const { session, machine } = createSession();
  assert.equal(session.selectedMode, GameMode.CIRCUITO);
  machine.openSelection();
  assert.equal(session.selectionStep, SelectionStep.MODE, 'el modo se elige antes que el coche');
  assert.equal(session.pendingSetup.mode, GameMode.CIRCUITO);
});

test('en Contrarreloj la selección va del modo al coche, a la ruta (sin vueltas) y al resumen, y vuelve igual', () => {
  const { machine, session } = createSession();
  machine.openSelection();
  session.selectMode(GameMode.CONTRARRELOJ);
  session.confirmSelection();
  assert.equal(session.selectionStep, SelectionStep.CAR);
  session.confirmSelection();
  assert.equal(session.selectionStep, SelectionStep.ROUTE, 'en lugar del circuito con vueltas');
  assert.equal(session.selectedRouteId, CONFIG.timeTrial.defaultRouteId);
  session.confirmSelection();
  assert.equal(session.selectionStep, SelectionStep.SUMMARY);
  session.backSelection();
  assert.equal(session.selectionStep, SelectionStep.ROUTE);
  session.backSelection();
  assert.equal(session.selectionStep, SelectionStep.CAR);
  session.backSelection();
  assert.equal(session.selectionStep, SelectionStep.MODE);
  // Cambiar a Circuito vuelve al paso del circuito con vueltas.
  session.selectMode(GameMode.CIRCUITO);
  session.confirmSelection();
  session.confirmSelection();
  assert.equal(session.selectionStep, SelectionStep.TRACK);
  session.backSelection();
  session.backSelection();
  session.backSelection();
  assert.equal(machine.state, GameState.MENU);
  assert.equal(session.race, null);
});

test('solo se elige modo o ruta durante SELECCION; un modo o una ruta desconocidos se rechazan', () => {
  const { machine, session } = createSession();
  assert.throws(() => session.selectMode(GameMode.CONTRARRELOJ), /Solo se puede elegir el modo/);
  assert.throws(() => session.selectRoute('pinar'), /Solo se puede elegir ruta/);
  machine.openSelection();
  assert.throws(() => session.selectMode('OTRO'), /Modo de juego desconocido/);
  assert.throws(() => session.selectRoute('inexistente'), /Ruta desconocida/);
  assert.equal(session.selectedMode, GameMode.CIRCUITO);
  assert.equal(session.selectedRouteId, CONFIG.timeTrial.defaultRouteId);
  session.selectRoute('cumbre');
  assert.equal(session.selectedRouteId, 'cumbre');
});

test('la configuración confirmada registra el modo; en Contrarreloj, coche y ruta, sin vueltas (RF-007, RF-061)', () => {
  const setup = createRaceSetup(CONFIG, { ...TRIAL, trackId: 'sierra', laps: 3 });
  assert.deepEqual(setup, TRIAL, 'lo que no es del modo no se guarda');
  assert.ok(Object.isFrozen(setup));
  assert.equal(createRaceSetup(CONFIG, { carModelId: 'rayo', trackId: 'sierra', laps: 3 }).mode, GameMode.CIRCUITO);
  assert.deepEqual(defaultRaceSetup(CONFIG, GameMode.CONTRARRELOJ), {
    mode: GameMode.CONTRARRELOJ, carModelId: CONFIG.cars.defaultModelId, routeId: CONFIG.timeTrial.defaultRouteId,
  });
  assert.throws(() => createRaceSetup(CONFIG, { mode: GameMode.CONTRARRELOJ, carModelId: 'rayo' }), /incompleta: falta routeId/);
  assert.throws(() => createRaceSetup(CONFIG, { ...TRIAL, routeId: 'sierra' }), /Ruta desconocida/);
  assert.throws(() => createRaceSetup(CONFIG, { ...TRIAL, carModelId: 'otro' }), /Modelo de coche desconocido/);
  assert.throws(() => createRaceSetup(CONFIG, { ...TRIAL, mode: 'OTRO' }), /Modo de juego desconocido/);
  assert.throws(() => createRaceFromSetup(CONFIG, { mode: GameMode.CONTRARRELOJ, carModelId: 'rayo' }), /incompleta/);
});

test('el resumen muestra modo, coche y ruta sin vueltas en Contrarreloj, y modo, coche, circuito y vueltas en Circuito (RF-007)', () => {
  const acantilado = ROUTES.find((route) => route.id === 'acantilado');
  assert.deepEqual(raceSetupSummary(CONFIG, TRIAL), {
    mode: GameMode.CONTRARRELOJ, carName: 'Trueno', routeName: acantilado.name, difficulty: acantilado.difficulty,
  });
  const circuit = raceSetupSummary(CONFIG, { carModelId: 'jade', trackId: 'abismo', laps: 5 });
  assert.equal(circuit.mode, GameMode.CIRCUITO);
  assert.equal(circuit.laps, 5);
  assert.equal(circuit.trackName, 'Abismo');

  withFakeDocument((container) => {
    const screen = new SummaryScreen(container, CONFIG.ui.summary, CONFIG.ui.trackSelection.difficultyLabels, {
      onConfirm() {}, onBack() {},
    }, CONFIG.ui.modeSelection.modes);
    const [, list] = container.children[0].children;
    const rows = () => {
      const pairs = [];
      for (let i = 0; i < list.children.length; i += 2) {
        const [term, value] = [list.children[i], list.children[i + 1]];
        if (!term.hidden && !value.hidden) pairs.push([term.textContent, value.textContent]);
      }
      return pairs;
    };
    const { summary, trackSelection } = CONFIG.ui;
    screen.show(raceSetupSummary(CONFIG, TRIAL));
    assert.deepEqual(rows(), [
      [summary.modeLabel, 'Contrarreloj'],
      [summary.carLabel, 'Trueno'],
      [summary.routeLabel, acantilado.name],
      [summary.difficultyLabel, trackSelection.difficultyLabels[acantilado.difficulty]],
    ]);
    screen.show(circuit);
    assert.deepEqual(rows(), [
      [summary.modeLabel, 'Circuito'],
      [summary.carLabel, 'Jade'],
      [summary.trackLabel, 'Abismo'],
      [summary.difficultyLabel, trackSelection.difficultyLabels.hard],
      [summary.lapsLabel, '5'],
    ]);
  });
});

test('la partida usa exactamente la configuración confirmada: el coche y la ruta elegidos, solo el jugador (RF-007, RF-062)', () => {
  const ctx = createSession();
  startTimeTrial(ctx);
  const { machine, session } = ctx;
  assert.equal(machine.state, GameState.PARRILLA);
  assert.deepEqual(session.confirmedSetup, TRIAL);
  const trial = session.race;
  assert.equal(trial.mode, GameMode.CONTRARRELOJ);
  assert.equal(trial.track.id, TRIAL.routeId);
  assert.equal(trial.track.closed, false, 'una ruta abierta');
  assert.equal(trial.participants.length, 1, 'sin rivales IA (RF-062)');
  assert.deepEqual(trial.drivers, {});
  assert.equal(trial.player.carModelId, TRIAL.carModelId);
  assert.equal(trial.totalLaps, undefined, 'sin vueltas');
  assert.equal(trial.standings, undefined, 'sin clasificación');
  assert.deepEqual([trial.player.x, trial.player.z, trial.player.heading], [trial.track.start.x, trial.track.start.z, trial.track.start.heading]);
  assert.deepStrictEqual(trial, freshTrial(TRIAL, 7));
});

test('las 16 combinaciones de coche y ruta se pueden iniciar, salir y avanzar por la ruta (RF-062)', () => {
  for (const model of carModels(CONFIG)) {
    for (const route of ROUTES) {
      const ctx = createSession();
      startTimeTrial(ctx, { carModelId: model.id, routeId: route.id });
      const trial = ctx.session.race;
      assert.equal(trial.player.carModelId, model.id);
      assert.equal(trial.track.id, route.id);
      toGo(ctx);
      for (let i = 0; i < 60 * 12; i++) ctx.session.step(DT, { player: autopilot(trial, trial.player, CORNERING_AUTOPILOT) });
      assert.ok(trial.player.progress.progress > trial.track.start.distance + 100, `${model.id} en ${route.id} avanza`);
      assert.equal(ctx.machine.state, GameState.EN_CARRERA);
    }
  }
});

test('ambos modos usan los mismos estados del juego: parrilla, cuenta atrás «3, 2, 1» y salida sin moverse antes (RF-020, RF-021)', () => {
  const ctx = createSession();
  startTimeTrial(ctx);
  const { machine, session, states } = ctx;
  const trial = session.race;
  const start = { x: trial.player.x, z: trial.player.z };
  session.step(DT, { player: GAS });
  assert.equal(machine.state, GameState.CUENTA_ATRAS);
  const signals = new Set();
  while (machine.state === GameState.CUENTA_ATRAS) {
    signals.add(raceHudTexts(trial, CONFIG).signal);
    session.step(DT, { player: GAS });
    if (machine.state === GameState.CUENTA_ATRAS) {
      assert.deepEqual({ x: trial.player.x, z: trial.player.z }, start, 'quieto hasta la salida');
      assert.equal(trial.player.status, ParticipantStatus.PARRILLA);
    }
  }
  assert.deepEqual([...signals], ['3', '2', '1']);
  assert.equal(raceHudTexts(trial, CONFIG).signal, CONFIG.ui.hud.goLabel);
  assert.equal(trial.player.status, ParticipantStatus.EN_CARRERA);
  for (let i = 0; i < 30; i++) session.step(DT, { player: GAS });
  assert.ok(Math.hypot(trial.player.x - start.x, trial.player.z - start.z) > 1, 'tras la salida, avanza');
  assert.equal(session.pause(), true);
  assert.deepEqual(states, [GameState.SELECCION, GameState.PARRILLA, GameState.CUENTA_ATRAS, GameState.EN_CARRERA, GameState.PAUSA]);
  for (const state of states) assert.ok(Object.values(GameState).includes(state));
});

test('el HUD de la contrarreloj muestra la señal de salida y la velocidad, sin posición, diferencia ni vueltas', () => {
  const trial = runningTrial();
  trial.player.speed = 20;
  const texts = raceHudTexts(trial, CONFIG);
  assert.deepEqual(texts, timeTrialHudTexts(buildTimeTrialHudData(trial, CONFIG), CONFIG.ui.hud));
  assert.equal(texts.speed, `${Math.round(groundSpeed(trial.player) * CONFIG.ui.hud.speed.factor)} ${CONFIG.ui.hud.speed.unit}`);
  for (const key of ['position', 'gap', 'lap']) assert.equal(texts[key], '', key);
  // En Circuito sigue siendo el HUD de siempre.
  const race = createRaceFromSetup(CONFIG, defaultRaceSetup(CONFIG), createSeededRandom(1));
  assert.match(raceHudTexts(race, CONFIG).position, /\/10$/);
});

test('salirse de la calzada de la ruta reduce la velocidad con la misma regla que en los circuitos (RF-013)', () => {
  const onRoad = runningTrial();
  const offRoad = runningTrial();
  const along = onRoad.track.start.distance + 200;
  placePlayer(onRoad, along, { speed: CONFIG.carPerformance.maxSpeed });
  placePlayer(offRoad, along, { lateral: onRoad.track.width / 2 + 15, speed: CONFIG.carPerformance.maxSpeed });
  for (let i = 0; i < 60; i++) {
    stepTimeTrial(onRoad, { player: GAS }, DT, CONFIG);
    stepTimeTrial(offRoad, { player: GAS }, DT, CONFIG);
  }
  assert.equal(onRoad.player.offRoad, false);
  assert.equal(offRoad.player.offRoad, true);
  assert.ok(offRoad.player.speed < onRoad.player.speed);
  assert.ok(offRoad.player.speed <= CONFIG.carPerformance.maxSpeed * CONFIG.offRoad.maxSpeedFactor + 5, 'va perdiendo velocidad');
  const before = offRoad.player.progress.progress;
  for (let i = 0; i < 120; i++) stepTimeTrial(offRoad, { player: GAS }, DT, CONFIG);
  assert.equal(offRoad.player.progress.progress, before, 'fuera de la calzada no se suma progreso');
});

test('el límite exterior y los obstáculos de la ruta no se atraviesan y los golpes cuentan igual (RF-015, RF-033, RF-034)', () => {
  // Contra el límite: de frente hacia el muro, a velocidad máxima, con el acelerador pisado.
  const trial = runningTrial();
  const { bounds } = trial.scenery;
  Object.assign(trial.player, { x: bounds.minX + 15, z: (bounds.minZ + bounds.maxZ) / 2, heading: -Math.PI / 2, speed: 10, surfaceSample: null });
  let hits = 0;
  for (let i = 0; i < 120; i++) {
    stepTimeTrial(trial, { player: GAS }, DT, CONFIG);
    hits += trial.hits.length;
    assert.ok(trial.player.x > bounds.minX, 'no sale del límite');
  }
  assert.ok(hits > 0, 'el golpe contra el muro se anota');

  // Contra un obstáculo de la ruta: un golpe fuerte lo destruye y reaparece en la ruta, sin avanzar.
  const crash = runningTrial();
  const [rock] = crash.scenery.obstacles.filter((obstacle) => obstacle.type === 'rock');
  const reach = CONFIG.race.car.length / 2 + rock.radius + 1;
  const heading = Math.atan2(crash.track.start.x - rock.x, crash.track.start.z - rock.z) + Math.PI;
  const forward = forwardOf(heading);
  Object.assign(crash.player, {
    x: rock.x - forward.x * reach, z: rock.z - forward.z * reach, heading, speed: CONFIG.impact.strongSpeed + 5, surfaceSample: null,
  });
  for (let i = 0; i < 10 && crash.player.status !== ParticipantStatus.DESTRUIDO; i++) stepTimeTrial(crash, { player: GAS }, DT, CONFIG);
  assert.equal(crash.player.status, ParticipantStatus.DESTRUIDO, 'un golpe fuerte contra una roca lo destruye');
  assert.ok(Math.hypot(crash.player.x - rock.x, crash.player.z - rock.z) > rock.radius, 'sin atravesar la roca');
});

test('un coche destruido en la ruta reaparece sobre ella a los 3 s, sin avanzar y con su progreso (RF-038…RF-040)', () => {
  const trial = runningTrial();
  const target = trial.track.checkpoints[0].distance + 100;
  for (let d = trial.track.start.distance; d <= target; d += 1) {
    placePlayer(trial, d, { speed: 1 });
    stepTimeTrial(trial, { player: NONE }, DT, CONFIG);
  }
  assert.equal(trial.player.progress.checkpointIndex, 1);
  crashIntoRocks(trial, [trial.player], () => stepTimeTrial(trial, { player: NONE }, DT, CONFIG), CONFIG);
  assert.equal(trial.player.status, ParticipantStatus.DESTRUIDO);
  const wrecked = trial.player.progress; // el último movimiento antes del golpe también cuenta
  const lockSteps = Math.ceil(CONFIG.destruction.lockDuration / DT);
  for (let i = 0; i < lockSteps - 2; i++) stepTimeTrial(trial, { player: GAS }, DT, CONFIG);
  assert.equal(trial.player.status, ParticipantStatus.DESTRUIDO, 'bloqueado hasta los 3 s');
  for (let i = 0; i < 4; i++) stepTimeTrial(trial, { player: NONE }, DT, CONFIG);
  const { player, track } = trial;
  assert.equal(player.status, ParticipantStatus.EN_CARRERA);
  assert.equal(player.progress.checkpointIndex, 1, 'conserva los checkpoints cruzados');
  assert.equal(player.progress.lapDistance, wrecked.lapDistance, 'y su distancia válida');
  const { along, distance } = nearestOnCenterline(track, player.x, player.z);
  assert.ok(along <= wrecked.lapDistance + 0.01, 'no reaparece por delante');
  assert.ok(distance <= track.width / 2, 'sobre la calzada');
});

test('cruzar la meta tras todos los checkpoints termina la partida una sola vez y abre los resultados (RF-067)', () => {
  const ctx = createSession();
  startTimeTrial(ctx, { carModelId: 'rayo', routeId: 'cumbre' });
  const { machine, session, states } = ctx;
  toGo(ctx);
  const trial = session.race;
  // Se lleva el coche por la ruta, puerta a puerta, hasta pasar la meta.
  let finishedSteps = 0;
  for (let d = trial.track.start.distance; d <= trial.track.finish.distance + 20 && !trial.player.finished; d += 1) {
    placePlayer(trial, d, { speed: 1 });
    if (session.step(DT, { player: NONE }).playerFinished) finishedSteps += 1;
  }
  assert.equal(trial.player.progress.checkpointIndex, trial.track.checkpoints.length + 1, 'meta cruzada');
  assert.equal(finishedSteps, 1);
  assert.equal(machine.state, GameState.RESULTADOS);
  assert.equal(states.filter((state) => state === GameState.RESULTADOS).length, 1);
  assert.equal(trial.player.finished, true);
});

test('desde la pausa se puede abandonar la contrarreloj y volver al menú sin estado; la pausa congela la partida (RF-026)', () => {
  const ctx = createSession();
  startTimeTrial(ctx);
  const { machine, session, states } = ctx;
  toGo(ctx);
  for (let i = 0; i < 60; i++) session.step(DT, { player: GAS });
  assert.equal(session.togglePause(), true);
  const frozen = structuredClone({ player: { ...session.race.player }, clock: session.race.clock });
  for (let i = 0; i < 60; i++) session.step(DT, { player: GAS });
  assert.deepEqual({ player: { ...session.race.player }, clock: session.race.clock }, frozen, 'nada cambia en pausa');
  assert.equal(session.abandon(), true);
  assert.equal(machine.state, GameState.MENU);
  assert.equal(session.race, null);
  assert.equal(session.confirmedSetup, null);
  assert.equal(states.includes(GameState.RESULTADOS), false);
  // La selección siguiente parte de las opciones por defecto: modo Circuito.
  machine.openSelection();
  assert.equal(session.selectedMode, GameMode.CIRCUITO);
  assert.deepEqual(session.pendingSetup, defaultRaceSetup(CONFIG));
});

test('se cambia de modo sin recargar y sin arrastrar nada de la partida anterior (RF-061)', () => {
  const ctx = createSession();
  const { machine, session } = ctx;
  startTimeTrial(ctx);
  toGo(ctx);
  session.pause();
  session.abandon();
  // Una carrera de Circuito justo después es igual que una recién creada con su configuración.
  machine.openSelection();
  session.confirmSelection();
  session.confirmSelection();
  session.confirmSelection();
  session.confirmSelection();
  assert.equal(session.race.mode, GameMode.CIRCUITO);
  assert.equal(session.race.participants.length, CONFIG.race.maxParticipants);
  assert.deepEqual(session.confirmedSetup, defaultRaceSetup(CONFIG));
  // Y otra contrarreloj después de la carrera, igual que una nueva.
  toGo(ctx);
  session.pause();
  session.abandon();
  ctx.reseed(11);
  startTimeTrial(ctx, { carModelId: 'bruma', routeId: 'pinar' });
  assert.deepStrictEqual(session.race, freshTrial({ mode: GameMode.CONTRARRELOJ, carModelId: 'bruma', routeId: 'pinar' }, 11));
});

test('reiniciar desde la pausa empieza la misma contrarreloj de nuevo, desde la salida', () => {
  const ctx = createSession();
  startTimeTrial(ctx);
  const { machine, session } = ctx;
  toGo(ctx);
  for (let i = 0; i < 120; i++) session.step(DT, { player: GAS });
  const first = session.race;
  session.pause();
  ctx.reseed(12);
  assert.equal(session.restart(), true);
  assert.equal(machine.state, GameState.PARRILLA);
  assert.notEqual(session.race, first);
  assert.deepStrictEqual(session.race, freshTrial(TRIAL, 12));
});
