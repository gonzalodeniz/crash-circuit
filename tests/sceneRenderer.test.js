import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Euler, Matrix4, Quaternion, Texture, Vector3 } from 'three';
import { CONFIG } from '../src/config/config.js';
import { createDamage, stepDamage } from '../src/logic/impact.js';
import { ParticipantStatus } from '../src/logic/race.js';
import { createSeededRandom } from '../src/logic/random.js';
import { createRaceFromSetup } from '../src/logic/raceSetup.js';
import { allDisposed, createHarness, noneDisposed, raceGroups, resourcesOf, trackDisposals } from './helpers/sceneHarness.js';

// RNF-04: `SceneRenderer` recibe el renderizador y la ventana por parámetro, así que aquí se usan unos
// falsos y se comprueba, ejecutando el código, que cada recurso de Three.js se libera con `dispose()`.

function newRace(trackId) {
  return createRaceFromSetup(
    CONFIG,
    { carModelId: CONFIG.cars.defaultModelId, trackId, laps: 1 },
    createSeededRandom(1),
  );
}

test('reconstruir y liberar la carrera llama a dispose() en todos los recursos de la anterior (RNF-04)', () => {
  const { sceneRenderer, scene } = createHarness();
  const race = newRace(CONFIG.tracks.defaultId);
  assert.equal(race.participants.length, 10);

  sceneRenderer.buildRace(race);
  const [firstGroup] = raceGroups(scene);
  const first = trackDisposals(resourcesOf(firstGroup));
  assert.ok(first.size > 10, 'la carrera tiene geometrías, materiales y texturas');
  assert.ok([...first.keys()].some((resource) => resource instanceof Texture), 'incluye la textura de la meta');
  // Cielo, mundo arcade (terreno, mar y vegetación), borde, calzada, marcas de la calzada (bordillo y línea central,
  // #162), meta y escenario (límites y obstáculos), más los diez coches (grupos de piezas) y los efectos de destrucción.
  assert.equal(firstGroup.children.length, 7 + 10 + 1);
  assert.ok(noneDisposed(first), 'nada se libera mientras la carrera está en escena');

  sceneRenderer.buildRace(race);
  assert.ok(allDisposed(first), 'toda la carrera anterior se ha liberado');
  assert.ok([...first.values()].every((count) => count === 1), 'cada recurso se libera una sola vez');
  const groups = raceGroups(scene);
  assert.equal(groups.length, 1);
  assert.notEqual(groups[0], firstGroup);
  assert.equal(scene.children.includes(firstGroup), false, 'el grupo anterior ya no está en la escena');

  const second = trackDisposals(resourcesOf(groups[0]));
  assert.ok(noneDisposed(second), 'los recursos de la carrera nueva siguen vivos');
  for (const resource of second.keys()) assert.equal(first.has(resource), false, 'no se reutilizan recursos liberados');

  sceneRenderer.disposeRace();
  assert.ok(allDisposed(second));
  assert.equal(raceGroups(scene).length, 0, 'la escena ya no contiene el grupo de la carrera');
  sceneRenderer.disposeRace(); // liberar dos veces no falla
});

test('cada circuito del catálogo libera sus recursos al cambiar de circuito (RNF-04)', () => {
  const { sceneRenderer, scene } = createHarness();
  let previous = null;
  for (const { id } of CONFIG.tracks.circuits) {
    sceneRenderer.buildRace(newRace(id));
    if (previous) assert.ok(allDisposed(previous), `circuito anterior a ${id}`);
    assert.equal(raceGroups(scene).length, 1);
    previous = trackDisposals(resourcesOf(raceGroups(scene)[0]));
  }
});

test('disposePreview() libera todos los recursos de la vista previa, también tras cambiar de modelo (RNF-04)', () => {
  const { sceneRenderer, scene } = createHarness();
  const calls = new Map(); // llamadas a dispose() de todos los recursos que ha tenido la vista previa
  const track = (resources) => trackDisposals([...resources].filter((resource) => !calls.has(resource)), calls);
  const models = [...CONFIG.cars.models.map((model) => model.id), CONFIG.cars.models[0].id];
  let previous = new Set();
  let previewGroup = null;

  for (const modelId of models) {
    sceneRenderer.showCarPreview(CONFIG.race.car, modelId);
    [previewGroup] = raceGroups(scene);
    assert.equal(raceGroups(scene).length, 1, 'solo hay una vista previa en la escena');
    const current = resourcesOf(previewGroup);
    track(current);
    for (const resource of previous) {
      // Lo que ya no está en la vista previa (el coche anterior) se ha liberado; el resto (plataforma y suelo), no.
      assert.equal(calls.get(resource) > 0, !current.has(resource));
    }
    previous = current;
  }
  assert.ok(calls.size > resourcesOf(previewGroup).size, 'se han liberado los coches de los modelos anteriores');

  sceneRenderer.disposePreview();
  assert.ok(allDisposed(calls), 'toda la vista previa se ha liberado');
  assert.equal(raceGroups(scene).length, 0, 'la escena ya no contiene la vista previa');
  sceneRenderer.disposePreview(); // liberar dos veces no falla
});

test('dispose() libera la carrera, la vista previa y el renderizador, y deja de escuchar el cambio de tamaño (RNF-04)', () => {
  const { sceneRenderer, scene, log } = createHarness();
  assert.equal(log.listeners.size, 1);
  sceneRenderer.buildRace(newRace(CONFIG.tracks.defaultId));
  sceneRenderer.showCarPreview(CONFIG.race.car, CONFIG.cars.defaultModelId);
  const calls = trackDisposals(resourcesOf(scene));

  sceneRenderer.dispose();
  assert.equal(log.renderDisposed, 1);
  assert.equal(log.listeners.size, 0);
  assert.equal(raceGroups(scene).length, 0);
  // Las luces no tienen recursos propios; los grupos de carrera y vista previa se liberan sin dejar nada.
  assert.ok(allDisposed(calls));
});

/** Posición, giro y escala de cada instancia de una malla instanciada. */
function instancesOf(mesh) {
  return Array.from({ length: mesh.count }, (_, i) => {
    const matrix = new Matrix4();
    mesh.getMatrixAt(i, matrix);
    const position = new Vector3();
    const rotation = new Quaternion();
    const scale = new Vector3();
    matrix.decompose(position, rotation, scale);
    return { position, rotation, scale };
  });
}

test('cada circuito dibuja su muro exterior y sus obstáculos donde dice la lógica, sin salirse de su radio (RF-015)', () => {
  const { sceneRenderer, scene } = createHarness();
  const { limits, obstacles: looks } = CONFIG.render;
  for (const { id } of CONFIG.tracks.circuits) {
    const race = newRace(id);
    sceneRenderer.buildRace(race);
    const scenery = raceGroups(scene)[0].getObjectByName('scenery');
    const { bounds, obstacles } = race.scenery;
    const walls = scenery.children.filter((mesh) => mesh.geometry.type === 'BoxGeometry');
    assert.equal(walls.length, 4);
    // La cara interior de cada muro coincide con el límite.
    for (const wall of walls) {
      const { width, depth } = wall.geometry.parameters;
      const horizontal = width > depth;
      const [center, low, high] = horizontal
        ? [wall.position.z, bounds.minZ, bounds.maxZ]
        : [wall.position.x, bounds.minX, bounds.maxX];
      const inner = center < (low + high) / 2 ? center + limits.thickness / 2 : center - limits.thickness / 2;
      assert.ok(Math.abs(inner - (center < (low + high) / 2 ? low : high)) < 1e-9, id);
    }
    // Los obstáculos van en mallas instanciadas, como mucho una por material: rocas y cada color de neumáticos.
    const solids = scenery.children.filter((mesh) => !walls.includes(mesh));
    assert.ok(solids.every((mesh) => mesh.isInstancedMesh), id);
    assert.ok(solids.length <= 1 + looks.tyres.colors.length, id);
    const pieces = solids.flatMap((mesh) => instancesOf(mesh).map((piece) => ({ ...piece, type: mesh.name })));
    const rocks = obstacles.filter((obstacle) => obstacle.type === 'rock').length;
    assert.equal(pieces.length, rocks + (obstacles.length - rocks) * looks.tyres.layers, id);
    // Las matrices de las instancias se guardan con precisión simple.
    const near = (a, b) => Math.abs(a - b) < 1e-3;
    for (const { position, scale, type } of pieces) {
      const obstacle = obstacles.find((o) => near(o.x, position.x) && near(o.z, position.z));
      assert.ok(obstacle, `${id}: una pieza dibujada donde no hay obstáculo`);
      assert.equal(type, obstacle.type === 'rock' ? 'rocks' : 'tyres', id);
      assert.ok(near(scale.x, obstacle.radius) && near(scale.z, obstacle.radius), `${id}: del radio del obstáculo`);
    }
    // Cada obstáculo está dibujado: una roca o una pila con todas sus capas.
    for (const obstacle of obstacles) {
      const drawn = pieces.filter(({ position }) => near(obstacle.x, position.x) && near(obstacle.z, position.z));
      assert.equal(drawn.length, obstacle.type === 'rock' ? 1 : looks.tyres.layers, `${id}: ${obstacle.type}`);
    }
  }
});

test('las rocas mantienen su giro distinto y los neumáticos alternan los colores de la configuración por pila', () => {
  const { sceneRenderer, scene } = createHarness();
  const { tyres } = CONFIG.render.obstacles;
  for (const { id } of CONFIG.tracks.circuits) {
    const race = newRace(id);
    sceneRenderer.buildRace(race);
    const scenery = raceGroups(scene)[0].getObjectByName('scenery');
    const { obstacles } = race.scenery;
    const near = (a, b) => Math.abs(a - b) < 1e-3;
    const rockMesh = scenery.children.find((mesh) => mesh.name === 'rocks');
    for (const { position, rotation } of rockMesh ? instancesOf(rockMesh) : []) {
      const index = obstacles.findIndex((o) => near(o.x, position.x) && near(o.z, position.z));
      // Cada roca gira alrededor de la vertical tantos radianes como su índice en la lista de obstáculos.
      const expected = new Quaternion().setFromEuler(new Euler(0, index, 0));
      assert.ok(rotation.angleTo(expected) < 1e-3, `${id}: roca ${index}`);
    }
    for (const mesh of scenery.children.filter((child) => child.name === 'tyres')) {
      const color = tyres.colors.indexOf(mesh.material.color.getHex());
      assert.ok(color >= 0, `${id}: color de la configuración`);
      for (const { position } of instancesOf(mesh)) {
        const index = obstacles.findIndex((o) => near(o.x, position.x) && near(o.z, position.z));
        assert.equal(index % tyres.colors.length, color, `${id}: pila ${index}`);
      }
    }
  }
});

test('el coche dibujado muestra el daño de su participante y una carrera nueva sale sin daños (RF-034)', () => {
  const { sceneRenderer, scene } = createHarness();
  const strongMarks = () => {
    const marks = [];
    raceGroups(scene)[0].traverse((object) => { if (object.name === 'marks-strong') marks.push(object.visible); });
    return marks;
  };
  const race = newRace(CONFIG.tracks.defaultId);
  sceneRenderer.buildRace(race);
  assert.deepEqual(strongMarks(), Array(10).fill(false));
  race.participants[3].damage = stepDamage(createDamage(), CONFIG.impact.strongSpeed, 1 / 60, CONFIG.impact);
  sceneRenderer.updateCar(race.participants[3]);
  assert.deepEqual(strongMarks(), race.participants.map((_, i) => i === 3));

  sceneRenderer.buildRace(newRace(CONFIG.tracks.defaultId));
  assert.deepEqual(strongMarks(), Array(10).fill(false));
});

test('el coche protegido tras reaparecer parpadea y al acabar la protección vuelve a verse siempre (RF-042)', () => {
  const { sceneRenderer, scene } = createHarness();
  const { blinkPeriod, visibleFraction } = CONFIG.render.protection;
  const shown = () => {
    const visible = [];
    raceGroups(scene)[0].traverse((object) => { if (object.name === 'damage') visible.push(object.parent.visible); });
    return visible;
  };
  const race = newRace(CONFIG.tracks.defaultId);
  sceneRenderer.buildRace(race);
  const car = race.participants[3];
  // `phase`: punto del ciclo de parpadeo, de 0 a 1.
  for (const [phase, visible] of [[visibleFraction / 2, true], [(1 + visibleFraction) / 2, false]]) {
    car.protection = { timeLeft: blinkPeriod * (3 + phase) };
    sceneRenderer.updateCar(car);
    assert.deepEqual(shown(), race.participants.map((_, i) => i !== 3 || visible));
  }
  car.protection = null;
  sceneRenderer.updateCar(car);
  assert.deepEqual(shown(), Array(10).fill(true));
});

test('el coche destruido se dibuja aplastado y distinto de los demás; una carrera nueva sale intacta (RF-035)', () => {
  const { sceneRenderer, scene } = createHarness();
  // Los grupos de los coches son los que contienen el grupo del daño, en el orden de los participantes.
  const heights = () => {
    const scales = [];
    raceGroups(scene)[0].traverse((object) => { if (object.name === 'damage') scales.push(object.parent.scale.y); });
    return scales;
  };
  const race = newRace(CONFIG.tracks.defaultId);
  sceneRenderer.buildRace(race);
  assert.deepEqual(heights(), Array(10).fill(1));
  race.participants[3].status = ParticipantStatus.DESTRUIDO;
  sceneRenderer.updateCar(race.participants[3]);
  const wrecked = CONFIG.render.damage.wreck.heightScale;
  assert.ok(wrecked < 0.8);
  assert.deepEqual(heights(), race.participants.map((_, i) => (i === 3 ? wrecked : 1)));

  race.participants[3].status = ParticipantStatus.EN_CARRERA;
  sceneRenderer.updateCar(race.participants[3]);
  assert.deepEqual(heights(), Array(10).fill(1));

  sceneRenderer.buildRace(newRace(CONFIG.tracks.defaultId));
  assert.deepEqual(heights(), Array(10).fill(1));
});
