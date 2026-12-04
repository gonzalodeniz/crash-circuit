// Paisaje de cada ruta por tramos (E9, #161; RF-077, RNF-04, RNF-10 parcial, RNF-11 parcial) sin WebGL, con el
// `SceneRenderer` real y un renderizador falso: cada ruta tiene sus propios paisajes, dos tramos seguidos se
// distinguen (decoración y color del suelo), el cambio es gradual y centrado en el checkpoint, el mundo no cambia
// mientras se conduce (nada aparece delante de la cámara), la decoración de cada tramo es la de su paisaje y el
// paisaje se libera al reiniciar o cambiar de ruta o de modo. Que cada tramo se distinga a simple vista se comprueba
// jugando.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Color } from 'three';
import { CONFIG } from '../src/config/config.js';
import { computeChaseCamera } from '../src/logic/chaseCamera.js';
import { GameMode } from '../src/logic/gameMode.js';
import { createSeededRandom } from '../src/logic/random.js';
import { createRaceFromSetup } from '../src/logic/raceSetup.js';
import { routeDefinitions } from '../src/logic/routeCatalog.js';
import { buildRoute, pointAtDistance, routeSectionCount } from '../src/logic/track.js';
import { DECORATION_COLOR_PARTS, DECORATION_MESHES, decorationKinds } from '../src/render/arcadeWorld.js';
import { createLandscapeField, routeLandscapeIds, sectionLandscapes } from '../src/render/routeLandscape.js';
import { createRoadLocator, placeVegetation } from '../src/render/worldLayout.js';
import {
  allDisposed, createdBetween, createHarness, creationMark, noneDisposed, raceGroups, resourcesOf, trackDisposals,
} from './helpers/sceneHarness.js';

const { style, chaseCamera } = CONFIG.render;
const { landscapes, coast } = style;
const ROUTES = CONFIG.timeTrial.routes.map(({ id }) => id);
const timeTrial = (routeId) => createRaceFromSetup(
  CONFIG, { mode: GameMode.CONTRARRELOJ, carModelId: 'jade', routeId }, createSeededRandom(1),
);
const circuitRace = (trackId) => createRaceFromSetup(CONFIG, { carModelId: 'jade', trackId, laps: 1 }, createSeededRandom(1));
const TRIALS = new Map(ROUTES.map((id) => [id, timeTrial(id)]));
const PIECES = new Map(ROUTES.map((id) => {
  const { track, scenery } = TRIALS.get(id);
  return [id, placeVegetation(track, scenery, style, chaseCamera)];
}));

const theme = (id) => landscapes.themes[id];
const colorDistance = (a, b) => {
  const [x, y] = [new Color(a), new Color(b)];
  return Math.hypot(x.r - y.r, x.g - y.g, x.b - y.b);
};
const sameColor = (a, b) => Math.abs(a.r - b.r) < 1e-6 && Math.abs(a.g - b.g) < 1e-6 && Math.abs(a.b - b.b) < 1e-6;
// Diferencia mínima de color del suelo entre dos paisajes seguidos (distancia en RGB lineal, de 0 a √3).
const MIN_GROUND_CONTRAST = 0.15;
const worldOf = (scene) => raceGroups(scene)[0].getObjectByName('arcade-world');
// En qué tramo (0, 1…) está un punto a `along` metros del principio de la ruta, y a cuántos metros del checkpoint más
// cercano.
const sectionAt = (track, along) => track.checkpoints.filter(({ distance }) => along >= distance).length;
const fromCheckpoint = (track, along) => Math.min(...track.checkpoints.map(({ distance }) => Math.abs(along - distance)));

test('cada ruta tiene sus propios paisajes, uno por tramo, distintos de los de las demás rutas (RF-077)', () => {
  const sets = new Map();
  for (const id of ROUTES) {
    const { track } = TRIALS.get(id);
    const ids = routeLandscapeIds(track, landscapes);
    assert.ok(ids.length >= 2, `${id}: al menos dos paisajes`);
    for (const landscape of ids) assert.ok(theme(landscape), `${id}: ${landscape} existe`);
    const sections = sectionLandscapes(track, landscapes);
    assert.equal(sections.length, routeSectionCount(track), `${id}: un paisaje por tramo`);
    sets.set(id, new Set(sections));
  }
  // Ninguna ruta repite el conjunto de paisajes de otra.
  for (const a of ROUTES) {
    for (const b of ROUTES) {
      if (a >= b) continue;
      const same = sets.get(a).size === sets.get(b).size && [...sets.get(a)].every((landscape) => sets.get(b).has(landscape));
      assert.ok(!same, `${a} y ${b} tienen paisajes distintos`);
    }
  }
  // Ninguna ruta de más ni de menos en la configuración de los paisajes.
  assert.deepEqual(Object.keys(landscapes.routes).sort(), [...ROUTES].sort());
  // Los circuitos no tienen paisajes por tramos (fuera de alcance): solo el estilo general.
  for (const { id } of CONFIG.tracks.circuits) {
    const { track } = circuitRace(id);
    assert.equal(routeLandscapeIds(track, landscapes), null, id);
    assert.deepEqual(decorationKinds(track, style), ['palm', 'bush'], id);
  }
});

test('dos tramos consecutivos de una ruta cambian de decoración y de color dominante del suelo (RF-077)', () => {
  for (const id of ROUTES) {
    const sections = sectionLandscapes(TRIALS.get(id).track, landscapes);
    for (let i = 1; i < sections.length; i++) {
      const [before, after] = [theme(sections[i - 1]), theme(sections[i])];
      assert.notEqual(sections[i - 1], sections[i], `${id}: tramos ${i} y ${i + 1}`);
      assert.notEqual(before.decoration, after.decoration, `${id}: tramos ${i} y ${i + 1} con otra decoración`);
      const contrast = colorDistance(before.ground, after.ground);
      assert.ok(contrast >= MIN_GROUND_CONTRAST, `${id}: tramos ${i} y ${i + 1} con otro color de suelo (${contrast.toFixed(2)})`);
    }
  }
});

test('con más tramos que paisajes la lista vuelve a empezar y dos tramos seguidos siguen siendo distintos', () => {
  for (const definition of routeDefinitions({ ...CONFIG, timeTrial: { ...CONFIG.timeTrial, sectionCount: 12 } })) {
    const track = buildRoute(definition);
    const sections = sectionLandscapes(track, landscapes);
    assert.equal(sections.length, 12);
    for (let i = 1; i < sections.length; i++) {
      assert.notEqual(theme(sections[i - 1]).decoration, theme(sections[i]).decoration, `${track.id}: tramo ${i + 1}`);
      assert.ok(colorDistance(theme(sections[i - 1]).ground, theme(sections[i]).ground) >= MIN_GROUND_CONTRAST);
    }
  }
});

test('los colores del suelo de los paisajes son saturados, como el resto del estilo (RF-074)', () => {
  for (const [id, { ground, sand }] of Object.entries(landscapes.themes)) {
    for (const [name, value] of Object.entries({ ground, sand })) {
      const { s } = new Color(value).getHSL({}, 'srgb');
      assert.ok(s >= 0.5, `${id}.${name} es saturado (${s.toFixed(2)})`);
    }
  }
});

test('el cambio de paisaje es gradual y centrado en cada checkpoint, sin saltos (RF-077)', () => {
  const { transition } = landscapes;
  for (const id of ROUTES) {
    const { track } = TRIALS.get(id);
    const sections = sectionLandscapes(track, landscapes);
    const field = createLandscapeField(track, landscapes);
    // Antes de la salida y después de la meta, el primer y el último paisaje.
    assert.deepEqual(field(0), { from: sections[0], to: sections[0], blend: 0 });
    assert.deepEqual(field(track.length), { from: sections.at(-1), to: sections.at(-1), blend: 0 });
    track.checkpoints.forEach(({ distance }, i) => {
      // En el checkpoint, mitad y mitad; fuera de la transición, el paisaje de cada tramo, sin mezcla.
      assert.deepEqual(field(distance), { from: sections[i], to: sections[i + 1], blend: 0.5 }, `${id}: checkpoint ${i + 1}`);
      assert.deepEqual(field(distance - transition / 2 - 0.01), { from: sections[i], to: sections[i], blend: 0 });
      assert.deepEqual(field(distance + transition / 2 + 0.01), { from: sections[i + 1], to: sections[i + 1], blend: 0 });
    });
    // Recorriendo la ruta metro a metro, el color del suelo junto a la carretera nunca salta: cambia como mucho lo que
    // permite la curva suave de la transición.
    const groundAt = (along) => {
      const { from, to, blend } = field(along);
      return new Color(theme(from).ground).lerp(new Color(theme(to).ground), blend);
    };
    const maxSlope = 1.5 / transition; // pendiente máxima de la curva suave, por metro
    let previous = groundAt(0);
    for (let along = 1; along <= track.length; along += 1) {
      const current = groundAt(along);
      const change = Math.hypot(current.r - previous.r, current.g - previous.g, current.b - previous.b);
      assert.ok(change <= maxSlope * Math.sqrt(3) + 1e-9, `${id}: sin saltos de color a ${along} m (${change.toFixed(3)})`);
      previous = current;
    }
  }
});

test('el suelo de cada tramo tiene el color de su paisaje y se funde con el siguiente alrededor del checkpoint', () => {
  const { sceneRenderer, scene } = createHarness();
  const { transition } = landscapes;
  for (const id of ROUTES) {
    const trial = TRIALS.get(id);
    const { track } = trial;
    sceneRenderer.buildRace(trial);
    const terrain = worldOf(scene).getObjectByName('terrain');
    const positions = terrain.geometry.attributes.position;
    const colors = terrain.geometry.attributes.color;
    const locate = createRoadLocator(track, coast.landReach);
    const sections = sectionLandscapes(track, landscapes);
    const grounds = new Set(sections.map((landscape) => new Color(theme(landscape).ground).getHex()));
    const seen = new Set();
    let blended = 0;
    for (let i = 0; i < positions.count; i++) {
      const x = positions.getX(i);
      const z = positions.getZ(i);
      const { distance, along } = locate(x, z);
      // Solo la hierba junto a la carretera (la tierra firme, lejos de la playa).
      if (distance > coast.landReach - coast.sandWidth - coast.cellSize) continue;
      const color = new Color().fromBufferAttribute(colors, i);
      if (fromCheckpoint(track, along) > transition / 2 + 1) {
        const expected = theme(sections[sectionAt(track, along)]).ground;
        assert.ok(sameColor(color, new Color(expected)), `${id}: hierba del paisaje de su tramo en (${x}, ${z})`);
        seen.add(sectionAt(track, along));
      } else if (![...grounds].some((ground) => sameColor(color, new Color(ground)))) {
        blended += 1; // en la transición, una mezcla de los dos
      }
    }
    assert.equal(seen.size, sections.length, `${id}: todos los tramos tienen su suelo`);
    assert.ok(blended > 0, `${id}: el suelo se funde en las transiciones`);
  }
  sceneRenderer.disposeRace();
});

test('la decoración de cada tramo es la de su paisaje, con sus colores, y se mezcla solo en la transición (RF-077)', () => {
  const { sceneRenderer, scene } = createHarness();
  const { transition } = landscapes;
  for (const id of ROUTES) {
    const trial = TRIALS.get(id);
    const { track } = trial;
    const pieces = PIECES.get(id);
    const locate = createRoadLocator(track, 1000);
    const sections = sectionLandscapes(track, landscapes);
    const perSection = sections.map(() => 0);
    for (const piece of pieces) {
      const { along } = locate(piece.x, piece.z);
      assert.equal(piece.kind, theme(piece.landscape).decoration, `${id}: cada pieza es de la forma de su paisaje`);
      const section = sectionAt(track, along);
      if (fromCheckpoint(track, along) > transition / 2) {
        assert.equal(piece.landscape, sections[section], `${id}: pieza del paisaje de su tramo a ${along.toFixed(0)} m`);
        perSection[section] += 1;
      } else {
        // En la transición de un checkpoint, del paisaje de uno de los dos tramos que separa.
        const nearest = track.checkpoints.reduce((best, gate, i) => (Math.abs(gate.distance - along) < Math.abs(track.checkpoints[best].distance - along) ? i : best), 0);
        assert.ok([sections[nearest], sections[nearest + 1]].includes(piece.landscape), `${id}: transición a ${along.toFixed(0)} m`);
      }
    }
    perSection.forEach((count, i) => assert.ok(count >= 20, `${id}: el tramo ${i + 1} tiene decoración (${count})`));

    // Cada pieza se dibuja con los colores de su paisaje.
    sceneRenderer.buildRace(trial);
    const world = worldOf(scene);
    for (const kind of decorationKinds(track, style)) {
      const ofKind = pieces.filter((piece) => piece.kind === kind);
      for (const name of DECORATION_MESHES[kind]) {
        const mesh = world.getObjectByName(name);
        assert.equal(mesh.count, ofKind.length, `${id}: ${name}`);
        const part = DECORATION_COLOR_PARTS[name];
        ofKind.forEach((piece, i) => {
          const color = new Color();
          mesh.getColorAt(i, color);
          assert.ok(sameColor(color, new Color(theme(piece.landscape).colors[part])), `${id}: color de ${name}`);
        });
      }
    }
  }
  sceneRenderer.disposeRace();
});

test('el paisaje se crea al empezar la ruta y no cambia mientras se conduce: nada aparece delante de la cámara', () => {
  const { sceneRenderer, scene } = createHarness();
  for (const id of ROUTES) {
    const trial = TRIALS.get(id);
    const { track } = trial;
    sceneRenderer.buildRace(trial);
    sceneRenderer.render();
    const world = worldOf(scene);
    const children = [...world.children];
    const versions = children.map((mesh) => [mesh.geometry.attributes.color?.version, mesh.instanceMatrix?.version, mesh.count]);
    const before = creationMark();
    for (let along = 0; along <= track.length; along += 10) {
      const pose = pointAtDistance(track, along);
      sceneRenderer.setCamera(computeChaseCamera(pose, chaseCamera));
      sceneRenderer.render();
    }
    const created = createdBetween(before, creationMark());
    assert.deepEqual({ ...created }, { geometries: 0, materials: 0, textures: 0, objects: 0 }, `${id}: no se crea nada al avanzar`);
    assert.deepEqual([...world.children], children, `${id}: las mismas mallas`);
    assert.deepEqual(
      world.children.map((mesh) => [mesh.geometry.attributes.color?.version, mesh.instanceMatrix?.version, mesh.count]),
      versions,
      `${id}: sin cambios de color ni de posición`,
    );
  }
  sceneRenderer.disposeRace();
});

test('la decoración del paisaje no tiene colisión: la partida es la misma con y sin dibujarla', () => {
  const { sceneRenderer } = createHarness();
  for (const id of ROUTES) {
    const trial = timeTrial(id);
    sceneRenderer.buildRace(trial);
    assert.deepStrictEqual(trial, timeTrial(id), `${id}: ni obstáculos nuevos ni cambios en la ruta`);
    assert.ok(trial.scenery.obstacles.every(({ type }) => type === 'rock' || type === 'tyres'));
  }
  sceneRenderer.disposeRace();
});

test('al reiniciar, cambiar de ruta o de modo se libera el paisaje, sin acumular nada en la GPU (RNF-04, RNF-10)', () => {
  const { sceneRenderer, scene, log } = createHarness();
  // Reiniciar (la misma ruta otra vez), cambiar de ruta, de modo y volver.
  const order = [
    ['bahia', timeTrial], ['bahia', timeTrial], ['cumbre', timeTrial], ['sierra', circuitRace], ['pinar', timeTrial],
    ['acantilado', timeTrial], ['llanura', circuitRace], ['bahia', timeTrial],
  ];
  const memory = new Map();
  let previous = null;
  for (const [id, create] of order) {
    sceneRenderer.buildRace(create(id));
    sceneRenderer.render();
    if (previous) assert.ok(allDisposed(previous), `el paisaje anterior a ${id} se ha liberado`);
    const world = worldOf(scene);
    const landscape = new Set(resourcesOf(world));
    for (const mesh of world.children.filter((child) => child.isInstancedMesh)) landscape.add(mesh);
    previous = trackDisposals(landscape);
    assert.ok(noneDisposed(previous));
    const counts = log.memory.counts();
    if (memory.has(id)) assert.deepEqual(counts, memory.get(id), `${id}: lo mismo en la GPU que la primera vez`);
    memory.set(id, counts);
  }
  sceneRenderer.disposeRace();
  sceneRenderer.render();
  assert.ok(allDisposed(previous));
  assert.deepEqual(log.memory.counts(), { geometries: 0, materials: 0, textures: 0, instancedMeshes: 0 }, 'nada en la GPU');
});

test('el paisaje es contenido propio: formas y colores de la configuración, sin ficheros ni colores en el código (RNF-11)', () => {
  const source = readFileSync(new URL('../src/render/routeLandscape.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /0x[0-9a-f]{3,8}\b/i, 'sin colores escritos');
  assert.doesNotMatch(source, /TextureLoader|ImageLoader|GLTFLoader|\.(png|jpe?g|gif|webp|glb|gltf)\b/i, 'sin ficheros');
  assert.doesNotMatch(source, /from 'three'/, 'sin Three.js: se prueba como datos');
  const { sceneRenderer, scene } = createHarness();
  sceneRenderer.buildRace(timeTrial('pinar'));
  for (const resource of resourcesOf(worldOf(scene))) if (resource.map !== undefined) assert.equal(resource.map, null);
  sceneRenderer.disposeRace();
});
