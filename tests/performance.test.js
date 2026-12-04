// Rendimiento con diez coches y varios accidentes a la vez (RNF-03, con CA-04 y CA-05): el escenario de medición
// (`src/dev/perfScenario.js`: circuito difícil, diez participantes y destrucciones simultáneas con semilla fija),
// el presupuesto de un paso de la lógica derivado del objetivo de FPS, los máximos de partículas y de sonidos de
// choque, las llamadas de dibujo y el modo de medición de desarrollo, que el build publicado no incluye. Desde
// #164 (RNF-10), también el escenario de la contrarreloj: la ruta difícil, la de más tráfico, con el estilo arcade
// y los efectos. Sin navegador: la lógica sola y el juego conectado de `tests/helpers/connectedGame.js`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { CONFIG } from '../src/config/config.js';
import { createFrameMeter } from '../src/dev/frameMeter.js';
import { createPerfMode, perfPanelLines } from '../src/dev/perfMode.js';
import {
  createAutopilot,
  createCrashSchedule,
  logicStepBudgetMs,
  perfScenarioMode,
  perfScenarioSetup,
  startPerfScenario,
} from '../src/dev/perfScenario.js';
import { GameMode } from '../src/logic/gameMode.js';
import { GameState, GameStateMachine } from '../src/logic/gameState.js';
import { ParticipantStatus } from '../src/logic/race.js';
import { ClockPhase } from '../src/logic/raceClock.js';
import { RaceSession } from '../src/logic/raceSession.js';
import { createRaceFromSetup } from '../src/logic/raceSetup.js';
import { createSeededRandom } from '../src/logic/random.js';
import { requireRouteDefinition, routeDefinitions } from '../src/logic/routeCatalog.js';
import { TimeTrialOutcome } from '../src/logic/timeTrialClock.js';
import { requireTrackDefinition } from '../src/logic/trackCatalog.js';
import { trafficTargets } from '../src/logic/traffic.js';
import { DT } from './helpers/accidents.js';
import { openGame } from './helpers/connectedGame.js';
import { withFakeDocument, withFakeWindow } from './helpers/fakeDocument.js';

const SCENARIO = CONFIG.performance.scenario;
const TIME_TRIAL = SCENARIO.timeTrial;
const { DESTRUIDO, EN_CARRERA } = ParticipantStatus;
const MAX_STEPS = 60 * 600;

const destroyedCount = (race) => race.participants.filter((p) => p.status === DESTRUIDO).length;
const mean = (values) => values.reduce((total, value) => total + value, 0) / values.length;
const percentile = (values, fraction) => [...values].sort((a, b) => a - b)[Math.ceil(fraction * values.length) - 1];

/** Configuración con otros valores del escenario. */
const withScenario = (overrides) => ({
  ...CONFIG,
  performance: { ...CONFIG.performance, scenario: { ...SCENARIO, ...overrides } },
});

/**
 * El escenario sobre la lógica sola, como lo juega el modo de medición: la sesión real con la semilla del
 * escenario, el piloto automático y las destrucciones programadas. `step(dt)` es un fotograma.
 */
function scenarioSession(config = CONFIG, mode = GameMode.CIRCUITO) {
  const machine = new GameStateMachine();
  const session = new RaceSession(machine, CONFIG, { random: createSeededRandom(SCENARIO.seed) });
  startPerfScenario(session, machine, CONFIG, mode);
  const { race } = session;
  const drive = createAutopilot(race, CONFIG, createSeededRandom(SCENARIO.seed));
  const schedule = createCrashSchedule(race, config);
  // Como `frame` de `game.js`: primero las entradas del jugador y después el paso, con las destrucciones.
  const step = (dt = DT) => {
    const input = drive(dt);
    return schedule.step(() => session.step(dt, { player: input }));
  };
  /** Da fotogramas hasta que se cumple la condición. */
  const stepUntil = (done, dt = DT) => {
    for (let i = 0; i < MAX_STEPS; i++) {
      if (done()) return;
      step(dt);
    }
    assert.fail('no se ha llegado a la situación esperada');
  };
  return { machine, session, race, schedule, step, stepUntil };
}

test('el presupuesto de un paso de la lógica sale del objetivo de FPS de la configuración (RNF-03)', () => {
  const { targetFps, logicBudgetShare } = CONFIG.performance;
  assert.ok(Object.isFrozen(CONFIG.performance) && Object.isFrozen(SCENARIO));
  assert.ok(logicBudgetShare > 0 && logicBudgetShare < 1, 'una parte del fotograma, no todo');
  assert.equal(logicStepBudgetMs(CONFIG.performance), (1000 / targetFps) * logicBudgetShare);
  // Con otro objetivo, otro presupuesto: nada fijo en el código.
  assert.equal(logicStepBudgetMs({ targetFps: 30, logicBudgetShare }), 2 * logicStepBudgetMs({ targetFps: 60, logicBudgetShare }));
  assert.equal(logicStepBudgetMs({ targetFps: 60, logicBudgetShare: 0.5 }), 1000 / 120);
});

test('el escenario es el circuito difícil con los diez participantes y la semilla fija, elegido como lo haría el jugador', () => {
  const setup = perfScenarioSetup(CONFIG);
  assert.equal(requireTrackDefinition(CONFIG, setup.trackId).difficulty, SCENARIO.difficulty);
  assert.equal(SCENARIO.difficulty, 'hard');
  assert.ok(CONFIG.race.lapOptions.includes(setup.laps));
  assert.ok(SCENARIO.simultaneousCrashes >= 3, 'al menos tres destrucciones a la vez');
  assert.throws(() => perfScenarioSetup(withScenario({ difficulty: 'imposible' })), /dificultad imposible/);

  const { machine, session, race } = scenarioSession();
  assert.equal(machine.state, GameState.PARRILLA);
  assert.deepEqual(session.confirmedSetup, setup);
  assert.equal(race.participants.length, 10);
  assert.deepStrictEqual(race, createRaceFromSetup(CONFIG, setup, createSeededRandom(SCENARIO.seed)));
});

test('en el escenario se destruyen a la vez los coches más cercanos al jugador, una y otra vez, y vuelven a correr (CA-04, CA-05)', () => {
  const { race, schedule, step, stepUntil } = scenarioSession();
  stepUntil(() => schedule.crashes() === 1);
  // El jugador el primero, con los más cercanos a él.
  const crashed = race.participants.filter((p) => p.status === DESTRUIDO);
  assert.equal(crashed.length, SCENARIO.simultaneousCrashes);
  assert.ok(crashed.includes(race.player));
  const distance = (p) => Math.hypot(p.x - race.player.x, p.z - race.player.z);
  const farthestCrashed = Math.max(...crashed.map(distance));
  assert.ok(race.participants.filter((p) => !crashed.includes(p)).every((p) => distance(p) >= farthestCrashed));

  let mostAtOnce = 0;
  while (race.clock.raceTime < SCENARIO.firstCrashAt + 4 * SCENARIO.crashInterval) {
    step();
    mostAtOnce = Math.max(mostAtOnce, destroyedCount(race));
    assert.equal(new Set(race.participants.map((p) => p.id)).size, 10, 'diez participantes, sin duplicados');
  }
  assert.ok(schedule.crashes() >= 4, `${schedule.crashes()} destrucciones provocadas`);
  assert.ok(mostAtOnce >= SCENARIO.simultaneousCrashes, `${mostAtOnce} destruidos a la vez como mucho`);
  // Los destruidos vuelven a la carrera y siguen avanzando.
  stepUntil(() => race.participants.every((p) => p.status === EN_CARRERA) && schedule.crashes() >= 5);
  assert.ok(race.participants.every((p) => p.progress.progress > 0));
});

test('el escenario es reproducible: la misma semilla da la misma carrera paso a paso', () => {
  const first = scenarioSession();
  const second = scenarioSession();
  first.stepUntil(() => first.race.clock.raceTime >= SCENARIO.firstCrashAt + 2 * SCENARIO.crashInterval);
  second.stepUntil(() => second.race.clock.raceTime >= SCENARIO.firstCrashAt + 2 * SCENARIO.crashInterval);
  assert.equal(first.schedule.crashes(), second.schedule.crashes());
  assert.deepStrictEqual(first.race, second.race);
});

test('un paso de la lógica en el escenario cuesta menos que el presupuesto de la configuración (RNF-03)', (t) => {
  const budget = logicStepBudgetMs(CONFIG.performance);
  const measureUntil = SCENARIO.firstCrashAt + 6 * SCENARIO.crashInterval;
  // Una carrera de calentamiento, para medir el código ya optimizado por el compilador.
  const warmUp = scenarioSession();
  warmUp.stepUntil(() => warmUp.race.clock.raceTime >= measureUntil);

  const { race, schedule, step } = scenarioSession();
  const all = [];
  const crowded = []; // pasos con varios coches destruidos a la vez
  for (let i = 0; i < MAX_STEPS && race.clock.raceTime < measureUntil; i++) {
    const start = performance.now();
    step();
    const elapsed = performance.now() - start;
    all.push(elapsed);
    if (destroyedCount(race) >= SCENARIO.simultaneousCrashes) crowded.push(elapsed);
  }
  const report = {
    mean: mean(all),
    p99: percentile(all, 0.99),
    crowdedMean: mean(crowded),
    crowdedP99: percentile(crowded, 0.99),
  };
  t.diagnostic(
    `${all.length} pasos, ${schedule.crashes()} destrucciones múltiples; ms por paso: media ${report.mean.toFixed(3)}, ` +
      `p99 ${report.p99.toFixed(3)}; con ${SCENARIO.simultaneousCrashes} o más destruidos: media ` +
      `${report.crowdedMean.toFixed(3)}, p99 ${report.crowdedP99.toFixed(3)}; presupuesto ${budget.toFixed(3)}`,
  );
  assert.ok(crowded.length > 0, 'se ha medido con varios coches destruidos a la vez');
  for (const [name, value] of Object.entries(report)) {
    assert.ok(value <= budget, `${name}: ${value.toFixed(3)} ms supera el presupuesto de ${budget.toFixed(3)} ms`);
  }
});

test('a 30, 60 y 144 FPS las destrucciones simultáneas llegan a su hora de carrera y duran el bloqueo de la configuración', () => {
  const lock = CONFIG.destruction.lockDuration;
  for (const fps of [30, 60, 144]) {
    const dt = 1 / fps;
    const { race, schedule, stepUntil } = scenarioSession();
    stepUntil(() => schedule.crashes() === 1, dt);
    const crashedAt = race.clock.raceTime;
    const crashed = race.participants.filter((p) => p.status === DESTRUIDO);
    assert.equal(crashed.length, SCENARIO.simultaneousCrashes, `${fps} FPS`);
    assert.ok(crashedAt >= SCENARIO.firstCrashAt && crashedAt <= SCENARIO.firstCrashAt + 2 * dt + 1e-9, `${fps} FPS: ${crashedAt}`);
    stepUntil(() => crashed.every((p) => p.status === EN_CARRERA), dt);
    const locked = race.clock.raceTime - crashedAt;
    assert.ok(Math.abs(locked - lock) <= dt + 1e-9, `${fps} FPS: bloqueo de ${locked.toFixed(4)} s`);
  }
});

/**
 * El escenario con el juego conectado como en `game.js` (sesión, interfaz, sonido y escena reales sobre dobles
 * sin navegador) hasta `seconds` de carrera; `onFrame(game, race)` se llama tras cada fotograma.
 */
function playConnectedScenario(config, seconds, onFrame, mode = GameMode.CIRCUITO) {
  return withFakeWindow(() =>
    withFakeDocument((container) => {
      const game = openGame(container, { seed: SCENARIO.seed });
      game.click('menu__start', CONFIG.ui.menu.startLabel);
      game.startFromSelection(SCENARIO.seed, perfScenarioSetup(CONFIG, mode));
      const { race } = game.session;
      const drive = createAutopilot(race, CONFIG, createSeededRandom(SCENARIO.seed));
      const schedule = createCrashSchedule(race, config);
      for (let i = 0; i < MAX_STEPS && race.clock.raceTime < seconds; i++) {
        const input = drive(DT);
        schedule.step(() => game.step(input));
        onFrame(game, race);
      }
      return schedule.crashes();
    }),
  );
}

/** Golpes y explosiones sonando: ruido que pasa por un filtro de paso bajo (el derrape usa uno de paso de banda). */
const crashSounds = (context) =>
  context.playing.filter((node) => node.kind === 'noise' && node.outputs[0]?.type === 'lowpass').length;

/** Elementos que dibuja ahora cada clase del efecto de destrucción, por nombre. */
const effectCounts = (scene) =>
  Object.fromEntries(scene.getObjectByName('destruction').children.map((mesh) => [mesh.name, mesh.count]));

for (const simultaneousCrashes of [SCENARIO.simultaneousCrashes, CONFIG.race.maxParticipants]) {
  test(`con ${simultaneousCrashes} destrucciones a la vez, las partículas y los sonidos de choque no pasan de los máximos de la configuración`, (t) => {
    const effect = CONFIG.render.destructionEffect;
    const most = { sounds: 0, destroyed: 0, fragments: 0, sparks: 0, smoke: 0 };
    const config = withScenario({ simultaneousCrashes });
    const crashes = playConnectedScenario(config, SCENARIO.firstCrashAt + 3 * SCENARIO.crashInterval, (game, race) => {
      const counts = effectCounts(game.scene);
      for (const [name, count] of Object.entries(counts)) {
        assert.ok(count <= effect[name].maxTotal, `${name}: ${count} de ${effect[name].maxTotal}`);
        most[name] = Math.max(most[name], count);
      }
      const sounds = crashSounds(game.context);
      assert.ok(sounds <= CONFIG.audio.maxCrashSounds, `${sounds} choques sonando`);
      most.sounds = Math.max(most.sounds, sounds);
      most.destroyed = Math.max(most.destroyed, destroyedCount(race));
    });
    t.diagnostic(`${crashes} destrucciones múltiples; como mucho a la vez: ${JSON.stringify(most)}`);
    assert.ok(crashes >= 2);
    assert.ok(most.sounds > 0 && most.fragments > 0 && most.sparks > 0 && most.smoke > 0, 'se oyen y se ven');
    if (simultaneousCrashes === SCENARIO.simultaneousCrashes) {
      assert.ok(most.destroyed >= simultaneousCrashes, `${most.destroyed} destruidos a la vez`);
    } else {
      // Con todo el pelotón a la vez (alguno puede chocar antes con otro coche que con su roca) hay más
      // explosiones de las que caben y los máximos se alcanzan: se respetan porque actúan, no porque sobren.
      assert.ok(most.destroyed > CONFIG.audio.maxCrashSounds, `${most.destroyed} destruidos a la vez`);
      assert.equal(most.sounds, CONFIG.audio.maxCrashSounds);
      assert.equal(most.fragments, effect.fragments.maxTotal);
    }
  });
}

/** Llamadas de dibujo del fotograma: mallas visibles con algo que dibujar. */
function drawCalls(scene) {
  let calls = 0;
  scene.traverseVisible((object) => {
    if (object.isMesh && !(object.isInstancedMesh && object.count === 0)) calls++;
  });
  return calls;
}

test('en el escenario, las llamadas de dibujo no crecen con los obstáculos y cada coche dañado añade como mucho cuatro (RNF-03)', (t) => {
  let atStart = null;
  let peak = 0;
  let sceneryMeshes = null;
  playConnectedScenario(CONFIG, SCENARIO.firstCrashAt + 3 * SCENARIO.crashInterval, (game) => {
    const calls = drawCalls(game.scene);
    atStart ??= calls;
    peak = Math.max(peak, calls);
    sceneryMeshes ??= game.scene.getObjectByName('scenery').children.length;
  });
  t.diagnostic(`llamadas de dibujo: ${atStart} al empezar, ${peak} como mucho con las destrucciones`);
  // El muro (cuatro tramos) y una malla por material de los obstáculos (rocas y cada color de neumáticos).
  assert.ok(sceneryMeshes <= 4 + 1 + CONFIG.render.obstacles.tyres.colors.length, `${sceneryMeshes} mallas del escenario`);
  // Marcas leves, marcas fuertes, chispas y humo de cada coche, y las tres clases del efecto de destrucción.
  assert.ok(peak <= atStart + 4 * CONFIG.race.maxParticipants + 3, `${peak} llamadas frente a ${atStart} al empezar`);
});

// ---------------------------------------------------------------------------------------------------------
// Contrarreloj (RNF-10, #164): la ruta difícil con la densidad máxima de tráfico, el estilo y los efectos.

const TIME_TRIAL_SETUP = perfScenarioSetup(CONFIG, GameMode.CONTRARRELOJ);
const timeTrialSession = (config = CONFIG) => scenarioSession(config, GameMode.CONTRARRELOJ);

test('el escenario de la contrarreloj es la ruta difícil, la de más tráfico, elegida como lo haría el jugador (RNF-10)', () => {
  assert.equal(TIME_TRIAL_SETUP.mode, GameMode.CONTRARRELOJ);
  assert.equal(TIME_TRIAL.difficulty, 'hard');
  assert.equal(requireRouteDefinition(CONFIG, TIME_TRIAL_SETUP.routeId).difficulty, TIME_TRIAL.difficulty);
  const { density } = CONFIG.timeTrial.traffic;
  assert.equal(density[TIME_TRIAL_SETUP.routeId], Math.max(...routeDefinitions(CONFIG).map((route) => density[route.id])), 'la densidad máxima');
  const impossible = withScenario({ timeTrial: { ...TIME_TRIAL, difficulty: 'imposible' } });
  assert.throws(() => perfScenarioSetup(impossible, GameMode.CONTRARRELOJ), /ruta de dificultad imposible/);
  // La dirección elige el modo: `?medicion` (o con otro valor) es el circuito y `?medicion=contrarreloj`, la ruta.
  for (const [search, mode] of [
    [`?${SCENARIO.urlParam}`, GameMode.CIRCUITO],
    [`?${SCENARIO.urlParam}=1`, GameMode.CIRCUITO],
    [`?${SCENARIO.urlParam}=${TIME_TRIAL.urlValue}`, GameMode.CONTRARRELOJ],
  ]) {
    assert.equal(perfScenarioMode(new URLSearchParams(search), CONFIG), mode, search);
  }

  const { machine, session, race } = timeTrialSession();
  assert.equal(machine.state, GameState.PARRILLA);
  assert.deepEqual(session.confirmedSetup, TIME_TRIAL_SETUP);
  assert.equal(race.participants.length, 1, 'solo el jugador');
  assert.equal(race.traffic.density, density[TIME_TRIAL_SETUP.routeId]);
  assert.deepStrictEqual(race, createRaceFromSetup(CONFIG, TIME_TRIAL_SETUP, createSeededRandom(SCENARIO.seed)));
});

test('en el escenario de la contrarreloj el piloto recorre la ruta con el tráfico de su densidad y se destruye cada cierto tiempo', () => {
  const { machine, race, schedule, step, stepUntil } = timeTrialSession();
  const { ahead, behind } = trafficTargets(race.traffic.density, CONFIG.timeTrial.traffic.zone);
  stepUntil(() => schedule.crashes() === 1);
  assert.equal(race.player.status, DESTRUIDO, 'la primera destrucción, a su hora');
  assert.ok(Math.abs(race.clock.raceTime - TIME_TRIAL.firstCrashAt) <= 2 * DT);
  let busiest = 0;
  for (let i = 0; i < MAX_STEPS && machine.state !== GameState.RESULTADOS; i++) {
    step();
    if (race.clock.raceTime > TIME_TRIAL.firstCrashAt) busiest = Math.max(busiest, race.traffic.vehicles.length);
  }
  assert.equal(machine.state, GameState.RESULTADOS);
  assert.equal(race.timer.outcome, TimeTrialOutcome.ROUTE_COMPLETED, 'recorre todos los tramos (y sus paisajes)');
  assert.ok(schedule.crashes() >= 3, `${schedule.crashes()} destrucciones`);
  assert.equal(race.player.score.accidents, schedule.crashes(), 'cada destrucción provocada cuenta como accidente');
  assert.ok(busiest >= ahead + behind, `${busiest} coches de tráfico a la vez, para una densidad de ${ahead + behind}`);
});

test('el escenario de la contrarreloj es reproducible: la misma semilla da la misma partida paso a paso', () => {
  const first = timeTrialSession();
  const second = timeTrialSession();
  const until = TIME_TRIAL.firstCrashAt + 2 * TIME_TRIAL.crashInterval + CONFIG.destruction.lockDuration;
  first.stepUntil(() => first.race.clock.raceTime >= until);
  second.stepUntil(() => second.race.clock.raceTime >= until);
  assert.equal(first.schedule.crashes(), 3);
  assert.equal(second.schedule.crashes(), 3);
  assert.deepStrictEqual(first.race, second.race);
});

test('un paso de la lógica de la contrarreloj en la ruta difícil, con tráfico y destrucciones, cuesta menos que el presupuesto (RNF-10)', (t) => {
  const budget = logicStepBudgetMs(CONFIG.performance);
  const playAll = ({ machine, step }, onStep = () => {}) => {
    for (let i = 0; i < MAX_STEPS && machine.state !== GameState.RESULTADOS; i++) onStep(step);
  };
  // Una partida de calentamiento, para medir el código ya optimizado por el compilador.
  const warmUp = timeTrialSession();
  playAll(warmUp, (step) => step());

  const measured = timeTrialSession();
  const { race, schedule } = measured;
  const all = [];
  const destroyed = []; // pasos con el jugador destruido (efecto de destrucción y reaparición)
  playAll(measured, (step) => {
    const start = performance.now();
    step();
    const elapsed = performance.now() - start;
    if (race.clock.phase !== ClockPhase.RUNNING) return;
    all.push(elapsed);
    if (race.player.status === DESTRUIDO) destroyed.push(elapsed);
  });
  const report = { mean: mean(all), p99: percentile(all, 0.99), destroyedMean: mean(destroyed), destroyedP99: percentile(destroyed, 0.99) };
  t.diagnostic(
    `${all.length} pasos en ${race.track.id}, ${schedule.crashes()} destrucciones; ms por paso: media ${report.mean.toFixed(3)}, ` +
      `p99 ${report.p99.toFixed(3)}; destruido: media ${report.destroyedMean.toFixed(3)}, p99 ${report.destroyedP99.toFixed(3)}; ` +
      `presupuesto ${budget.toFixed(3)}`,
  );
  assert.ok(destroyed.length > 0, 'se ha medido con el jugador destruido');
  for (const [name, value] of Object.entries(report)) {
    assert.ok(value <= budget, `${name}: ${value.toFixed(3)} ms supera el presupuesto de ${budget.toFixed(3)} ms`);
  }
});

test('en el escenario de la contrarreloj las llamadas de dibujo, las partículas, los sonidos y la memoria de la GPU no crecen con el tráfico (RNF-10)', (t) => {
  const effect = CONFIG.render.destructionEffect;
  const seconds = TIME_TRIAL.firstCrashAt + 2 * TIME_TRIAL.crashInterval + CONFIG.destruction.lockDuration;
  let atStart = null;
  let gpuAtStart = null;
  let peak = 0;
  let trafficMeshes = null;
  const most = { vehicles: 0, sounds: 0, fragments: 0, sparks: 0, smoke: 0 };
  const crashes = playConnectedScenario(CONFIG, seconds, (game, race) => {
    const calls = drawCalls(game.scene);
    atStart ??= calls;
    gpuAtStart ??= game.footprint().gpu;
    peak = Math.max(peak, calls);
    trafficMeshes ??= game.scene.getObjectByName('traffic').children.length;
    most.vehicles = Math.max(most.vehicles, race.traffic.vehicles.length);
    for (const [name, count] of Object.entries(effectCounts(game.scene))) {
      assert.ok(count <= effect[name].maxTotal, `${name}: ${count} de ${effect[name].maxTotal}`);
      most[name] = Math.max(most[name], count);
    }
    const sounds = crashSounds(game.context);
    assert.ok(sounds <= CONFIG.audio.maxCrashSounds, `${sounds} choques sonando`);
    most.sounds = Math.max(most.sounds, sounds);
    // Conducir, con el tráfico apareciendo y retirándose, no crea ni libera nada en la GPU.
    assert.deepEqual(game.footprint().gpu, gpuAtStart, 'la memoria de la GPU no cambia durante la partida');
  }, GameMode.CONTRARRELOJ);
  t.diagnostic(`llamadas de dibujo: ${atStart} al empezar, ${peak} como mucho; ${crashes} destrucciones; como mucho: ${JSON.stringify(most)}`);
  assert.ok(crashes >= 2);
  assert.equal(trafficMeshes, 3, 'el tráfico son tres mallas instanciadas con cualquier cantidad de coches');
  assert.ok(most.vehicles >= 10, `${most.vehicles} coches de tráfico a la vez`);
  assert.ok(most.sounds > 0 && most.fragments > 0 && most.sparks > 0 && most.smoke > 0, 'se oyen y se ven las destrucciones');
  // El coche dañado del jugador (marcas leves y fuertes, chispas y humo) y las tres clases del efecto de destrucción.
  assert.ok(peak <= atStart + 4 + 3, `${peak} llamadas frente a ${atStart} al empezar`);
});

test('el medidor de fotogramas da los FPS, el tiempo por fotograma y el de la lógica de los últimos segundos', () => {
  const meter = createFrameMeter(1);
  assert.equal(meter.summary(), null);
  meter.record(0, 2, 0.5);
  assert.equal(meter.summary(), null, 'con un solo fotograma no hay intervalo');
  const frame = 1000 / 60;
  for (let i = 1; i <= 120; i++) meter.record(i * frame, i === 100 ? 9 : 2, 0.5);
  const summary = meter.summary();
  assert.ok(Math.abs(summary.fps - 60) < 1e-6);
  assert.ok(Math.abs(summary.interval.mean - frame) < 1e-6);
  assert.equal(summary.work.max, 9);
  assert.equal(summary.logic.mean, 0.5);
  // Lo de hace más de un segundo ya no cuenta; un tirón se ve en el máximo.
  meter.record(120 * frame + 100, 3, 1);
  const later = meter.summary();
  assert.ok(Math.abs(later.interval.max - 100) < 1e-6);
  assert.ok(later.fps < 60);
  for (let i = 0; i < 200; i++) meter.record(120 * frame + 100 + (i + 1) * frame, 2, 0.5);
  assert.equal(meter.summary().work.max, 2, 'el máximo antiguo ya ha salido de la ventana');
});

test('el modo de medición solo se activa con su parámetro en la dirección', () => {
  withFakeDocument((container) => {
    for (const search of ['', '?', '?vueltas=3', `?${SCENARIO.urlParam}x`]) {
      assert.equal(createPerfMode(search, CONFIG, container), null, search);
    }
    assert.equal(container.children.length, 0, 'sin panel');
    for (const search of [`?${SCENARIO.urlParam}`, `?a=1&${SCENARIO.urlParam}=1`]) {
      assert.ok(createPerfMode(search, CONFIG, container), search);
    }
    assert.equal(container.children.length, 2);
  });
});

test('el modo de medición arranca el escenario, conduce, provoca las destrucciones y muestra lo medido sin cambiar la carrera', () => {
  withFakeDocument((container) => {
    let clock = 0; // ms del reloj del modo de medición: cada paso de la lógica tarda 0,5 ms
    const perf = createPerfMode(`?${SCENARIO.urlParam}`, CONFIG, container, () => clock);
    const panel = container.children[0];
    const machine = new GameStateMachine();
    const session = new RaceSession(machine, CONFIG, { random: perf.random });
    perf.start(session, machine);
    assert.equal(machine.state, GameState.PARRILLA);
    const { race } = session;
    const reference = scenarioSession();
    assert.deepStrictEqual(race, reference.race, 'la carrera del escenario');

    // Un fotograma como `frame` de `game.js`, a 60 FPS; el escenario sin el modo de medición avanza a la par.
    const frame = 1000 / 60;
    let time = 0;
    const playFrame = () => {
      time += frame;
      perf.beginFrame(time);
      const input = perf.playerInput(race, DT);
      perf.step(race, () => {
        clock += 0.5;
        return session.step(DT, { player: input });
      });
      clock += 1;
      perf.endFrame({ calls: 42, triangles: 1234 }, race);
      reference.step();
    };
    while (reference.schedule.crashes() < 2) playFrame();
    // Lo que tarda el panel en actualizarse.
    for (let i = 0; i * frame <= SCENARIO.refreshInterval * 1000; i++) playFrame();
    // Medir no cambia nada: es la misma carrera que el escenario sin el modo de medición.
    assert.deepStrictEqual(race, reference.race);
    assert.ok(destroyedCount(race) >= SCENARIO.simultaneousCrashes);
    const text = panel.textContent;
    for (const line of ['FPS: 60,0 (objetivo 60)', 'Lógica: media 0,50 ms', 'Trabajo por fotograma: media 1,50 ms', 'Llamadas de dibujo: 42, triángulos: 1234']) {
      assert.ok(text.includes(line), `«${line}» en\n${text}`);
    }
    assert.match(text, /destrucciones provocadas: 2/);
    // Una carrera nueva (repetir) tiene su propio piloto y sus destrucciones desde cero.
    machine.finishRace();
    machine.repeatRace();
    perf.beginFrame((time += 1000));
    perf.endFrame({ calls: 0, triangles: 0 }, session.race);
    assert.match(panel.textContent, /Destruidos ahora: 0, destrucciones provocadas: 0/);
  });
});

test('el panel resume lo medido en líneas legibles, con coma decimal y el presupuesto de la lógica', () => {
  const goals = { targetFps: 60, budgetMs: logicStepBudgetMs(CONFIG.performance) };
  const scene = { drawCalls: 120, triangles: 5000, destroyed: 3, crashes: 1 };
  assert.deepEqual(perfPanelLines(null, scene, goals), [
    'Medición de rendimiento (solo en desarrollo)',
    'Llamadas de dibujo: 120, triángulos: 5000',
    'Destruidos ahora: 3, destrucciones provocadas: 1',
  ]);
  const summary = { fps: 59.94, interval: { mean: 16.68, max: 20.04 }, work: { mean: 2.5, max: 4 }, logic: { mean: 0.06, max: 0.31 } };
  const lines = perfPanelLines(summary, scene, goals);
  assert.equal(lines[1], 'FPS: 59,9 (objetivo 60)');
  assert.equal(lines[2], 'Fotograma: media 16,7 ms, máximo 20,0 ms');
  assert.equal(lines[4], `Lógica: media 0,06 ms, máximo 0,31 ms (presupuesto ${goals.budgetMs.toFixed(2).replace('.', ',')} ms)`);
});

test('con ?medicion=contrarreloj el modo de medición arranca la ruta difícil, la conduce y el panel cuenta el tráfico', () => {
  withFakeDocument((container) => {
    const perf = createPerfMode(`?${SCENARIO.urlParam}=${TIME_TRIAL.urlValue}`, CONFIG, container, () => 0);
    assert.equal(perf.mode, GameMode.CONTRARRELOJ);
    const panel = container.children[0];
    const machine = new GameStateMachine();
    const session = new RaceSession(machine, CONFIG, { random: perf.random });
    perf.start(session, machine);
    assert.equal(machine.state, GameState.PARRILLA);
    assert.deepEqual(session.confirmedSetup, TIME_TRIAL_SETUP);
    const { race } = session;
    const reference = timeTrialSession();
    assert.deepStrictEqual(race, reference.race, 'la partida del escenario');
    let time = 0;
    while (reference.schedule.crashes() < 1) {
      perf.beginFrame((time += 1000 / 60));
      const input = perf.playerInput(race, DT);
      perf.step(race, () => session.step(DT, { player: input }));
      perf.endFrame({ calls: 50, triangles: 9000 }, race);
      reference.step();
    }
    assert.deepStrictEqual(race, reference.race, 'medir no cambia la partida');
    assert.equal(race.player.status, DESTRUIDO);
    perf.beginFrame((time += 1000));
    perf.endFrame({ calls: 50, triangles: 9000 }, race);
    const traffic = `Tráfico: ${race.traffic.vehicles.length} coches, ${race.traffic.wrecks.length} restos`;
    assert.ok(panel.textContent.includes(traffic), `«${traffic}» en\n${panel.textContent}`);
    assert.match(panel.textContent, /Destruidos ahora: 1, destrucciones provocadas: 1/);
  });
  // Sin tráfico (modo Circuito), el panel no tiene esa línea.
  const lines = perfPanelLines(null, { drawCalls: 1, triangles: 1, destroyed: 0, crashes: 0 }, { targetFps: 60, budgetMs: 4 });
  assert.ok(lines.every((line) => !line.startsWith('Tráfico')));
});

test('el jugador del build publicado no ve ningún indicador: game.js solo crea el modo de medición en desarrollo y el build lo deja fuera', async () => {
  const source = await readFile(new URL('../src/game.js', import.meta.url), 'utf8');
  assert.match(source, /^  const perf = import\.meta\.env\.DEV \? createPerfMode\(window\.location\.search, CONFIG, document\.body\) : null;$/m);
  const devImports = [...source.matchAll(/^import \{([^}]*)\} from '\.\/dev\/[^']*';$/gm)].map((match) => match[1].trim());
  assert.deepEqual(devImports, ['createPerfMode'], 'de dev/ solo se importa el modo de medición');

  // Build real, en memoria (no escribe `dist/`).
  const { build } = await import('vite');
  const result = await build({
    configFile: fileURLToPath(new URL('../vite.config.js', import.meta.url)),
    root: fileURLToPath(new URL('../src/', import.meta.url)),
    logLevel: 'silent',
    build: { write: false, emptyOutDir: false },
  });
  const chunks = [result].flat().flatMap((output) => output.output).filter((item) => item.type === 'chunk');
  const code = chunks.map((chunk) => chunk.code).join('\n');
  assert.ok(code.includes('Crash Circuit: estado inicial'), 'es el juego');
  for (const marker of ['perf-panel', 'Medición de rendimiento', 'beginFrame', 'endFrame', 'playerInput', 'Llamadas de dibujo']) {
    assert.ok(!code.includes(marker), `el build contiene «${marker}»`);
  }
});
