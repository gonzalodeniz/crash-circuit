// Las cuatro rutas de la contrarreloj forman cuatro niveles de dificultad ordenados (RN-11, con RN-07; #164): de la
// muy fácil a la difícil baja el tiempo inicial, baja la bonificación por checkpoint y sube la densidad de tráfico,
// mientras los cuatro coches tienen exactamente el mismo rendimiento en todas ellas. Sin navegador.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config/config.js';
import { createRoutePilot } from '../src/dev/perfScenario.js';
import { carModels } from '../src/logic/carModels.js';
import { createSeededRandom } from '../src/logic/random.js';
import { routeDefinitions } from '../src/logic/routeCatalog.js';
import { createTimeTrial, stepTimeTrial } from '../src/logic/timeTrial.js';
import { DT } from './helpers/accidents.js';

// Orden de las dificultades: el de las etiquetas de la selección (de la más fácil a la más difícil).
const DIFFICULTY_ORDER = Object.keys(CONFIG.ui.trackSelection.difficultyLabels);
const ROUTES = [...routeDefinitions(CONFIG)].sort(
  (a, b) => DIFFICULTY_ORDER.indexOf(a.difficulty) - DIFFICULTY_ORDER.indexOf(b.difficulty),
);
const MODELS = carModels(CONFIG);

/** Comprueba que los valores van en el sentido indicado, de la ruta más fácil a la más difícil. */
function assertOrdered(values, direction, what) {
  for (let i = 1; i < values.length; i++) {
    const [easier, harder] = [values[i - 1], values[i]];
    const ok = direction === 'baja' ? harder < easier : harder > easier;
    assert.ok(ok, `${what} ${direction} de ${ROUTES[i - 1].id} (${easier}) a ${ROUTES[i].id} (${harder})`);
  }
}

test('RN-11: hay una ruta por cada nivel de dificultad, de la muy fácil a la difícil', () => {
  assert.deepEqual(DIFFICULTY_ORDER, ['veryEasy', 'easy', 'medium', 'hard']);
  assert.deepEqual(ROUTES.map((route) => route.difficulty), DIFFICULTY_ORDER);
});

test('RN-11: de la ruta más fácil a la más difícil baja el tiempo inicial y la bonificación por checkpoint y sube el tráfico', () => {
  const { initialTime, checkpointBonus, traffic } = CONFIG.timeTrial;
  assertOrdered(ROUTES.map((route) => initialTime[route.id]), 'baja', 'el tiempo inicial');
  assertOrdered(ROUTES.map((route) => checkpointBonus[route.id]), 'baja', 'la bonificación por checkpoint');
  assertOrdered(ROUTES.map((route) => traffic.density[route.id]), 'sube', 'la densidad de tráfico');
  // Es lo que usa cada partida, con cualquier coche.
  for (const route of ROUTES) {
    for (const model of MODELS) {
      const trial = createTimeTrial(CONFIG, model.id, route.id, createSeededRandom(1));
      assert.equal(trial.timer.remaining, Math.min(initialTime[route.id], CONFIG.timeTrial.maxRemainingTime), route.id);
      assert.equal(trial.timer.checkpointBonus, checkpointBonus[route.id], route.id);
      assert.equal(trial.traffic.density, traffic.density[route.id], route.id);
    }
  }
});

test('RN-11, RN-07: la dificultad es de la ruta: ni las rutas ni los coches tienen parámetros de rendimiento propios', () => {
  // Una ruta es trazado y entorno; un coche, solo aspecto.
  for (const route of CONFIG.timeTrial.routes) {
    assert.deepEqual(Object.keys(route).sort(), ['controlPoints', 'difficulty', 'id', 'name', 'obstacles', 'width'], route.id);
  }
  for (const model of CONFIG.cars.models) assert.deepEqual(Object.keys(model).sort(), ['appearance', 'id', 'name'], model.id);
  // Todas las partidas comparten el mismo tamaño de coche, sea cual sea el coche o la ruta.
  for (const route of ROUTES) {
    for (const model of MODELS) assert.equal(createTimeTrial(CONFIG, model.id, route.id).car, CONFIG.race.car);
  }
});

test('RN-07: en cada ruta, con el mismo tráfico y las mismas entradas, los cuatro coches hacen exactamente el mismo recorrido', () => {
  const seconds = 20;
  for (const route of ROUTES) {
    // Las entradas del piloto de ruta con el primer coche, que después reciben los demás tal cual.
    const reference = createTimeTrial(CONFIG, MODELS[0].id, route.id, createSeededRandom(5));
    const pilot = createRoutePilot(reference, CONFIG.performance.scenario.timeTrial.pilot);
    const inputs = [];
    const poses = [];
    const pose = ({ player, timer, traffic }) => ({
      x: player.x, z: player.z, heading: player.heading, speed: player.speed, progress: player.progress.progress,
      remaining: timer.remaining, sections: timer.sections, traffic: traffic.vehicles.map((v) => [v.id, v.x, v.z]),
    });
    for (let i = 0; i < seconds / DT; i++) {
      const input = pilot();
      inputs.push(input);
      stepTimeTrial(reference, { player: input }, DT, CONFIG);
      poses.push(pose(reference));
    }
    assert.ok(reference.player.progress.progress > reference.track.start.distance + 300, `${route.id}: el coche avanza`);
    for (const model of MODELS.slice(1)) {
      const trial = createTimeTrial(CONFIG, model.id, route.id, createSeededRandom(5));
      inputs.forEach((input, i) => {
        stepTimeTrial(trial, { player: input }, DT, CONFIG);
        assert.deepEqual(pose(trial), poses[i], `${model.id} en ${route.id}, paso ${i}`);
      });
    }
  }
});
