// Dibujo del tráfico de las rutas (E9, #156; RF-068, RNF-04, RNF-10 parcial, RNF-11) con el `SceneRenderer` real y
// un renderizador falso, sin WebGL: el tráfico se dibuja donde dice la lógica con una reserva fija de mallas
// instanciadas, las rutas tienen niebla (que esconde dónde aparece y se retira) y los circuitos no tienen ni lo
// uno ni lo otro, y todo se libera al reiniciar, abandonar o cambiar de ruta o de modo, sin acumularse. Cómo se ve
// de verdad se comprueba jugando. Los restos de un coche de tráfico destruido (#157, RF-069) se dibujan aplastados y
// oscuros, con su efecto de destrucción, y dejan de dibujarse al retirarse.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Color, Quaternion, Vector3 } from 'three';
import { CONFIG } from '../src/config/config.js';
import { GameMode } from '../src/logic/gameMode.js';
import { createWreck, stepWreck } from '../src/logic/destruction.js';
import { createSeededRandom } from '../src/logic/random.js';
import { createRaceFromSetup } from '../src/logic/raceSetup.js';
import { stepTimeTrial } from '../src/logic/timeTrial.js';
import { createTrafficMeshes, trafficLook } from '../src/render/trafficMeshes.js';
import { DT } from './helpers/accidents.js';
import { autopilot, CORNERING_AUTOPILOT } from './helpers/autopilot.js';
import {
  allDisposed, createHarness, createdBetween, creationMark, raceGroups, resourcesOf, trackDisposals,
} from './helpers/sceneHarness.js';

const timeTrial = (routeId, seed = 1) => createRaceFromSetup(
  CONFIG, { mode: GameMode.CONTRARRELOJ, carModelId: 'trueno', routeId }, createSeededRandom(seed),
);
const circuitRace = (trackId) => createRaceFromSetup(CONFIG, { carModelId: 'trueno', trackId, laps: 1 }, createSeededRandom(1));
const trafficGroup = (scene) => raceGroups(scene)[0]?.getObjectByName('traffic');

function drive(trial, seconds) {
  for (let i = 0; i < seconds / DT; i++) stepTimeTrial(trial, { player: autopilot(trial, trial.player, CORNERING_AUTOPILOT) }, DT, CONFIG);
}

/** Posición de la instancia `index` de una malla instanciada. */
function instancePosition(mesh, index) {
  const position = new Vector3();
  const matrix = mesh.instanceMatrix.array.slice(index * 16, index * 16 + 16);
  position.set(matrix[12], matrix[13], matrix[14]);
  return position;
}

test('cada ruta dibuja su tráfico donde dice la lógica, con tres mallas instanciadas para todos los coches (RF-068, RNF-10)', () => {
  const { sceneRenderer, scene } = createHarness();
  for (const { id } of CONFIG.timeTrial.routes) {
    const trial = timeTrial(id);
    sceneRenderer.buildRace(trial);
    drive(trial, 5);
    sceneRenderer.updateTraffic(trial.traffic);
    const group = trafficGroup(scene);
    assert.ok(group, `${id} tiene tráfico`);
    assert.equal(group.children.length, 3, 'carrocerías, cabinas y ruedas');
    const [bodies, cabins, wheels] = group.children;
    for (const mesh of group.children) {
      assert.ok(mesh.isInstancedMesh);
      assert.equal(mesh.frustumCulled, false, 'se mueve por toda la ruta');
    }
    const { vehicles, capacity } = trial.traffic;
    assert.ok(vehicles.length > 0);
    assert.equal(bodies.instanceMatrix.count, capacity, 'reserva fija');
    assert.deepEqual([bodies.count, cabins.count, wheels.count], [vehicles.length, vehicles.length, vehicles.length * 4]);
    vehicles.forEach((vehicle, i) => {
      // Las matrices de las instancias son de 32 bits: a miles de metros del origen, el centímetro basta.
      const body = instancePosition(bodies, i);
      assert.ok(Math.abs(body.x - vehicle.x) < 0.01 && Math.abs(body.z - vehicle.z) < 0.01, 'en su sitio');
      const tint = new Color().fromArray(bodies.instanceColor.array, i * 3);
      const { color } = trafficLook(vehicle.look, CONFIG.render.traffic);
      assert.equal(tint.getHex(), new Color().setHex(color).getHex(), 'con un color de la paleta del tráfico');
    });
  }
  sceneRenderer.disposeRace();
});

test('las ruedas van en las cuatro esquinas del coche, orientadas con él', () => {
  const vehicle = { x: 10, z: -5, heading: 0.7, look: 0 };
  const { group, update } = createTrafficMeshes(CONFIG.race.car, CONFIG.render, 2);
  update([vehicle]);
  const wheels = group.getObjectByName('traffic-wheels');
  const turn = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), vehicle.heading);
  const { length, width } = CONFIG.race.car;
  const { wheelRadius, wheelInset } = CONFIG.render.car;
  const corners = [-1, 1].flatMap((sx) => [-1, 1].map((sz) => new Vector3(sx * (width / 2), wheelRadius, sz * (length / 2 - wheelInset))
    .applyQuaternion(turn).add(new Vector3(vehicle.x, 0, vehicle.z))));
  corners.forEach((corner, w) => assert.ok(instancePosition(wheels, w).distanceTo(corner) < 1e-6));
});

test('el tráfico tiene formas y colores propios, sin texturas ni marcas (RNF-11)', () => {
  const { kinds, colors } = CONFIG.render.traffic;
  assert.ok(kinds.length >= 2 && colors.length >= 2, 'variedad de formas y colores');
  // Cada combinación de forma y color sale con algún `look`.
  const seen = new Set();
  for (let look = 0; look < 1; look += 0.001) {
    const { kind, color } = trafficLook(look, CONFIG.render.traffic);
    seen.add(`${kinds.indexOf(kind)}-${color}`);
  }
  assert.equal(seen.size, kinds.length * colors.length);
  const { group } = createTrafficMeshes(CONFIG.race.car, CONFIG.render, 4);
  group.traverse((object) => {
    if (object.material) assert.equal(object.material.map, null, 'sin texturas (ni logotipos ni rótulos)');
  });
});

test('mover el tráfico no crea objetos de Three.js en cada fotograma (RNF-10)', () => {
  const { sceneRenderer } = createHarness();
  const trial = timeTrial('cumbre');
  sceneRenderer.buildRace(trial);
  drive(trial, 1);
  sceneRenderer.updateTraffic(trial.traffic);
  const before = creationMark();
  for (let i = 0; i < 120; i++) {
    stepTimeTrial(trial, { player: autopilot(trial, trial.player, CORNERING_AUTOPILOT) }, DT, CONFIG);
    sceneRenderer.updateTraffic(trial.traffic);
    sceneRenderer.render();
  }
  assert.deepEqual(createdBetween(before, creationMark()), { geometries: 0, materials: 0, textures: 0, objects: 0 });
  sceneRenderer.disposeRace();
});

test('las rutas tienen niebla para esconder la aparición del tráfico; los circuitos, no', () => {
  const { sceneRenderer, scene } = createHarness();
  sceneRenderer.buildRace(timeTrial('bahia'));
  assert.ok(scene.fog, 'niebla en la ruta');
  assert.deepEqual([scene.fog.near, scene.fog.far], [CONFIG.render.routeFog.near, CONFIG.render.routeFog.far]);
  assert.equal(scene.fog.color.getHex(), CONFIG.render.style.palette.skyHorizon, 'del color del horizonte del cielo (#160)');
  sceneRenderer.buildRace(circuitRace('llanura'));
  assert.equal(scene.fog, null, 'sin niebla en el circuito');
  assert.equal(trafficGroup(scene), undefined, 'sin tráfico en el circuito (RF-068)');
  sceneRenderer.buildRace(timeTrial('pinar'));
  sceneRenderer.disposeRace();
  assert.equal(scene.fog, null, 'sin niebla fuera de la carrera');
});

test('al reiniciar o cambiar de ruta o de modo, el tráfico anterior se libera entero y no se acumula (RNF-04, RNF-10)', () => {
  const { sceneRenderer, scene, log } = createHarness();
  // Lo que ocupa en la GPU una escena recién creada de cada partida, para compararlo después.
  const fresh = (make) => {
    const alone = createHarness();
    alone.sceneRenderer.buildRace(make());
    alone.sceneRenderer.render();
    return alone.log.memory.counts();
  };
  const sequence = [
    () => timeTrial('bahia', 1), () => timeTrial('bahia', 2), () => timeTrial('cumbre', 3), () => circuitRace('sierra'),
    () => timeTrial('acantilado', 4), () => timeTrial('pinar', 5), () => circuitRace('abismo'), () => timeTrial('cumbre', 6),
  ];
  let previous = null;
  for (const make of sequence) {
    const partida = make();
    sceneRenderer.buildRace(partida);
    if (partida.traffic) {
      drive(partida, 2);
      sceneRenderer.updateTraffic(partida.traffic);
    }
    sceneRenderer.render();
    if (previous) assert.ok(allDisposed(previous), 'el tráfico anterior queda liberado');
    assert.deepEqual(log.memory.counts(), fresh(make), 'la memoria es la de una escena nueva');
    const group = trafficGroup(scene);
    previous = group ? trackDisposals([...resourcesOf(group), ...group.children]) : null;
  }
  sceneRenderer.disposeRace();
  assert.ok(allDisposed(previous));
  sceneRenderer.render();
  assert.deepEqual(log.memory.counts(), { geometries: 0, materials: 0, textures: 0, instancedMeshes: 0 });
});

test('los restos de un coche de tráfico destruido se dibujan aplastados y oscuros, con su efecto, y se retiran sin crear objetos (RF-069)', () => {
  const { sceneRenderer, scene } = createHarness();
  const trial = timeTrial('bahia');
  sceneRenderer.buildRace(trial);
  drive(trial, 1);
  const { traffic } = trial;
  // Un coche de tráfico destruido: pasa a los restos, con el temporizador de su efecto de destrucción.
  const [destroyed] = traffic.vehicles.splice(0, 1);
  traffic.wrecks.push({ ...destroyed, wreck: createWreck(CONFIG.destruction) });
  traffic.wrecks[0].wreck = stepWreck(traffic.wrecks[0].wreck, 0.5);
  sceneRenderer.updateTraffic(traffic);
  const before = creationMark();
  sceneRenderer.updateTraffic(traffic);
  sceneRenderer.render();

  const [bodies, , wheels] = trafficGroup(scene).children;
  const total = traffic.vehicles.length + 1;
  assert.deepEqual([bodies.count, wheels.count], [total, total * 4], 'los restos ocupan la reserva del tráfico');
  const index = traffic.vehicles.length; // los restos van después de los coches que circulan
  const height = (i) => new Vector3().fromArray(bodies.instanceMatrix.array, i * 16 + 4).length();
  const { kind, color } = trafficLook(destroyed.look, CONFIG.render.traffic);
  assert.ok(Math.abs(height(index) - kind.bodyHeight * CONFIG.render.damage.wreck.heightScale) < 1e-6, 'aplastado');
  const position = instancePosition(bodies, index);
  assert.ok(Math.abs(position.x - destroyed.x) < 0.01 && Math.abs(position.z - destroyed.z) < 0.01, 'donde ha chocado');
  const tint = new Color().fromArray(bodies.instanceColor.array, index * 3);
  const expected = new Color().setHex(color).lerp(new Color(CONFIG.render.damage.sootColor), CONFIG.render.damage.wreck.darkening);
  assert.ok(Math.abs(tint.r - expected.r) + Math.abs(tint.g - expected.g) + Math.abs(tint.b - expected.b) < 1e-6, 'casi negro');
  const effect = raceGroups(scene)[0].getObjectByName('destruction');
  const fragments = effect.getObjectByName('fragments');
  assert.ok(fragments.count > 0, 'con el efecto de destrucción (piezas, chispas y humo)');

  // Al retirarse los restos, dejan de dibujarse y su efecto desaparece; nada de esto crea objetos.
  traffic.wrecks = [];
  sceneRenderer.updateTraffic(traffic);
  sceneRenderer.render();
  assert.equal(bodies.count, traffic.vehicles.length);
  assert.equal(fragments.count, 0, 'sin efecto');
  assert.deepEqual(createdBetween(before, creationMark()), { geometries: 0, materials: 0, textures: 0, objects: 0 });
  sceneRenderer.disposeRace();
});
