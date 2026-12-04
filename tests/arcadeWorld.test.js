// Mundo arcade soleado y costero (E9, #160; RF-074, RNF-04, RNF-10 parcial, RNF-11 parcial) con el `SceneRenderer`
// real y un renderizador falso, sin WebGL: cielo degradado con sol, terreno con hierba y playa, mar y vegetación en los
// cuatro circuitos y las cuatro rutas; los circuitos siguen siendo los de E8 (trazado, checkpoints, obstáculos con
// colisión y dificultad); la decoración no añade colisiones, no pisa la calzada ni la tapa a la cámara; la niebla de
// las rutas encaja con el cielo; el estilo sale de la configuración; y todo se libera al cambiar de circuito, de ruta o
// de modo. El paisaje de cada tramo de las rutas (#161) tiene sus propias pruebas en `routeLandscape.test.js`. Cómo se
// ve de verdad se comprueba jugando.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Color, Matrix4, Texture, Vector3 } from 'three';
import { CONFIG } from '../src/config/config.js';
import { computeChaseCamera } from '../src/logic/chaseCamera.js';
import { GameMode } from '../src/logic/gameMode.js';
import { createSeededRandom } from '../src/logic/random.js';
import { createRaceFromSetup } from '../src/logic/raceSetup.js';
import { isOpenTrack, nearestOnCenterline, pointAtDistance, rightOf } from '../src/logic/track.js';
import {
  createShoreField, decorRadius, distanceOutsideRect, distanceToSegment, placeVegetation, skyDirection,
  terrainZone, waterlineDistance,
} from '../src/render/worldLayout.js';
import { DECORATION_MESHES, decorationKinds } from '../src/render/arcadeWorld.js';
import { circuitFingerprints } from './helpers/circuitFingerprint.js';
import { E8_CIRCUITS } from './helpers/e8Circuits.js';
import { allDisposed, createHarness, noneDisposed, raceGroups, resourcesOf, trackDisposals } from './helpers/sceneHarness.js';

const { style, layers, camera, chaseCamera, routeFog, limits } = CONFIG.render;
const { palette, coast, sky, sun, landscapes } = style;

const circuitRace = (trackId) => createRaceFromSetup(CONFIG, { carModelId: 'jade', trackId, laps: 1 }, createSeededRandom(1));
const timeTrial = (routeId) => createRaceFromSetup(
  CONFIG, { mode: GameMode.CONTRARRELOJ, carModelId: 'jade', routeId }, createSeededRandom(1),
);
const ALL = [
  ...CONFIG.tracks.circuits.map(({ id }) => ({ id, create: () => circuitRace(id) })),
  ...CONFIG.timeTrial.routes.map(({ id }) => ({ id, create: () => timeTrial(id) })),
];
// Disposición de cada circuito y ruta, calculada una vez.
const LAYOUTS = new Map(ALL.map(({ id, create }) => {
  const race = create();
  return [id, { race, plants: placeVegetation(race.track, race.scenery, style, chaseCamera) }];
}));

const worldOf = (scene) => raceGroups(scene)[0].getObjectByName('arcade-world');
const skyOf = (scene) => raceGroups(scene)[0].getObjectByName('sky');
const hex = (value) => new Color(value);
const sameColor = (a, b) => Math.abs(a.r - b.r) < 1e-6 && Math.abs(a.g - b.g) < 1e-6 && Math.abs(a.b - b.b) < 1e-6;
const colorAt = (geometry, i) => new Color().fromBufferAttribute(geometry.attributes.color, i);
// Mallas instanciadas de la decoración del mundo.
const decorationOf = (world) => world.children.filter((child) => child.isInstancedMesh);
// Colores de la hierba y la playa de un circuito (la paleta) o de una ruta (los de cada uno de sus paisajes).
const groundPalettes = (track) => (isOpenTrack(track)
  ? landscapes.routes[track.id].map((id) => ({ grass: landscapes.themes[id].ground, sand: landscapes.themes[id].sand }))
  : [{ grass: palette.grass, sand: palette.sand }]);

test('los cuatro circuitos tienen la geometría lógica y los parámetros de dificultad de E8 (RF-074)', () => {
  const current = circuitFingerprints(CONFIG);
  assert.deepEqual(Object.keys(current), Object.keys(E8_CIRCUITS));
  for (const id of Object.keys(E8_CIRCUITS)) {
    assert.deepStrictEqual(current[id], E8_CIRCUITS[id], `${id}: trazado, checkpoints, parrilla, obstáculos y nivel de la IA de E8`);
  }
});

test('dibujar el mundo no cambia nada de la partida: ni trazado, ni colisiones, ni tráfico (RF-074)', () => {
  const { sceneRenderer } = createHarness();
  for (const { id, create } of ALL) {
    const race = create();
    sceneRenderer.buildRace(race);
    sceneRenderer.render();
    assert.deepStrictEqual(race, create(), `${id}: la partida es la misma que una recién creada`);
    // Los únicos objetos sólidos siguen siendo el muro y los obstáculos de la lógica.
    assert.ok(race.scenery.obstacles.every(({ type }) => type === 'rock' || type === 'tyres'), id);
  }
  sceneRenderer.disposeRace();
});

test('la paleta del estilo es de colores saturados (RF-074)', () => {
  for (const [name, value] of Object.entries(palette)) {
    const hsl = hex(value).getHSL({}, 'srgb');
    assert.ok(hsl.s >= 0.5, `${name} es un color saturado (saturación ${hsl.s.toFixed(2)})`);
  }
});

for (const { id, create } of ALL) {
  test(`${id}: cielo degradado, sol, costa con playa y mar, y vegetación (RF-074)`, () => {
    const { sceneRenderer, scene } = createHarness();
    const race = create();
    sceneRenderer.buildRace(race);
    sceneRenderer.render();

    // Cielo: del color del horizonte abajo al del cenit arriba, sin niebla.
    const dome = skyOf(scene);
    assert.ok(dome, 'hay cielo');
    assert.equal(dome.material.fog, false);
    const { geometry } = dome;
    const positions = geometry.attributes.position;
    let top = 0;
    for (let i = 0; i < positions.count; i++) if (positions.getY(i) > positions.getY(top)) top = i;
    assert.ok(sameColor(colorAt(geometry, top), hex(palette.skyZenith)), 'cenit');
    for (let i = 0; i < positions.count; i++) {
      if (positions.getY(i) <= 0) assert.ok(sameColor(colorAt(geometry, i), hex(palette.skyHorizon)), 'horizonte y por debajo');
    }

    // Sol: disco y halo en la dirección de la configuración.
    const sunMesh = dome.getObjectByName('sun');
    assert.ok(sunMesh && dome.getObjectByName('sun-halo'), 'hay sol con halo');
    assert.equal(sunMesh.material.color.getHex(), palette.sun);
    const direction = sunMesh.position.clone().normalize();
    const expected = skyDirection(sun.azimuth, sun.elevation);
    assert.ok(direction.distanceTo(new Vector3(expected.x, expected.y, expected.z)) < 1e-6);

    // Terreno: hierba, playa y fondo de la orilla (en las rutas, con los colores de sus paisajes); mar de la paleta.
    const world = worldOf(scene);
    const terrain = world.getObjectByName('terrain');
    const zones = new Set();
    const zoneColors = [
      ...groundPalettes(race.track).flatMap(({ grass, sand }) => [['grass', grass], ['sand', sand]]),
      ['seabed', palette.seabed],
    ];
    for (let i = 0; i < terrain.geometry.attributes.position.count; i++) {
      const color = colorAt(terrain.geometry, i);
      for (const [zone, value] of zoneColors) if (sameColor(color, hex(value))) zones.add(zone);
    }
    assert.deepEqual([...zones].sort(), ['grass', 'sand', 'seabed'], 'hierba, playa y orilla');
    const sea = world.getObjectByName('sea');
    assert.equal(sea.material.color.getHex(), palette.sea);
    assert.equal(sea.position.y, coast.seaLevel);

    // Vegetación: en los circuitos, palmeras (tronco y copa) y arbustos; en las rutas, la de cada paisaje.
    const count = (name) => world.getObjectByName(name).count;
    if (!isOpenTrack(race.track)) {
      assert.ok(count('palm-trunks') > 0 && count('palm-trunks') === count('palm-leaves'), 'palmeras');
      assert.ok(count('bushes') > 0, 'arbustos');
    }
    for (const kind of decorationKinds(race.track, style)) {
      const counts = DECORATION_MESHES[kind].map(count);
      assert.ok(counts[0] > 0 && counts.every((value) => value === counts[0]), `${id}: ${kind} con todas sus partes`);
    }
    sceneRenderer.disposeRace();
  });
}

test('el sol se ve desde la cámara de seguimiento y la luz llega desde su lado (RF-074)', () => {
  const pitch = Math.atan2(chaseCamera.height - chaseCamera.lookHeight, chaseCamera.distance + chaseCamera.lookAhead);
  const topOfView = (camera.fov * Math.PI) / 360 - pitch; // altura sobre el horizonte del borde de arriba de la vista
  const haloAngle = Math.atan2(sun.haloRadius, sun.distance);
  assert.ok(sun.elevation - haloAngle > 0, 'el sol queda entero sobre el horizonte');
  assert.ok(sun.elevation + haloAngle < topOfView, 'y por debajo del borde de arriba de la vista');
  assert.ok(sun.distance + sun.haloRadius < sky.radius, 'dentro de la cúpula');
  assert.ok(sky.radius < camera.far, 'la cúpula está dentro del plano lejano');
  // Las rutas avanzan hacia +Z: el sol queda dentro del campo de visión horizontal al mirar hacia delante.
  assert.ok(Math.abs(sun.azimuth) < (camera.fov * Math.PI) / 360);

  const { scene } = createHarness();
  const light = scene.children.find((child) => child.isDirectionalLight);
  const azimuth = Math.atan2(light.position.x, light.position.z);
  assert.ok(Math.abs(azimuth - sun.azimuth) < 1e-9, 'la luz viene del rumbo del sol');
  assert.equal(scene.background.getHex(), palette.skyHorizon, 'fuera de la carrera, el fondo es el horizonte');
});

test('la niebla de las rutas encaja con el cielo y sigue escondiendo el tráfico (#156)', () => {
  const { sceneRenderer, scene } = createHarness();
  sceneRenderer.buildRace(timeTrial('cumbre'));
  assert.equal(scene.fog.color.getHex(), palette.skyHorizon, 'la niebla es del color del horizonte');
  assert.deepEqual([scene.fog.near, scene.fog.far], [routeFog.near, routeFog.far], 'a la misma distancia que antes');
  // Lo que la niebla tapa (por debajo del horizonte, como el tráfico) se funde con el cielo, que ahí es del mismo color.
  assert.ok(CONFIG.timeTrial.traffic.hidden.depth >= routeFog.far);
  // Detrás de un coche escondido en la niebla hay mar o tierra con niebla hasta el plano lejano, nunca un hueco.
  assert.ok(coast.seaReach >= camera.far);
  for (const material of [skyOf(scene).material, skyOf(scene).getObjectByName('sun').material]) assert.equal(material.fog, false);
  const world = worldOf(scene);
  for (const mesh of world.children) assert.notEqual(mesh.material.fog, false, `${mesh.name} se funde con la niebla`);
  assert.ok(world.children.length > 2);
  sceneRenderer.disposeRace();
});

test('la carretera está siempre en tierra firme y, en los circuitos, todo el recinto del muro también', () => {
  for (const { id } of ALL) {
    const { race } = LAYOUTS.get(id);
    const { track, scenery } = race;
    const field = createShoreField(track, scenery, coast);
    const half = track.width / 2;
    for (let along = 0; along <= track.length; along += 5) {
      const point = pointAtDistance(track, along);
      const right = rightOf(point.heading);
      for (const side of [-1, 0, 1]) {
        const shore = field(point.x + right.x * half * side, point.z + right.z * half * side);
        assert.equal(terrainZone(shore, coast, layers.ground), 'grass', `${id}: la calzada va sobre hierba`);
      }
    }
    if (isOpenTrack(track)) continue;
    const { minX, maxX, minZ, maxZ } = scenery.bounds;
    for (let x = minX - limits.thickness; x <= maxX + limits.thickness; x += 10) {
      for (let z = minZ - limits.thickness; z <= maxZ + limits.thickness; z += 10) {
        assert.ok(field(x, z) <= 0, `${id}: (${x}, ${z}) es tierra`);
      }
    }
  }
});

test('en las rutas siempre hay mar a la vista antes de que lo tape la niebla', () => {
  const directions = 16;
  for (const route of CONFIG.timeTrial.routes) {
    const { track, scenery } = LAYOUTS.get(route.id).race;
    const field = createShoreField(track, scenery, coast);
    const waterline = waterlineDistance(coast, layers.ground);
    for (let along = 0; along <= track.length; along += 50) {
      const { x, z } = pointAtDistance(track, along);
      const seen = Array.from({ length: directions }, (_, k) => (2 * Math.PI * k) / directions)
        .some((angle) => field(x + Math.sin(angle) * routeFog.near, z + Math.cos(angle) * routeFog.near) > waterline);
      assert.ok(seen, `${route.id}: mar a la vista a ${along} m`);
    }
  }
});

test('la vegetación no pisa la calzada ni los obstáculos, está en tierra y en los circuitos no se puede alcanzar', () => {
  for (const { id } of ALL) {
    const { race, plants } = LAYOUTS.get(id);
    const { track, scenery } = race;
    const field = createShoreField(track, scenery, coast);
    assert.ok(plants.length > 0, id);
    for (const plant of plants) {
      const radius = decorRadius(plant.kind, style) * plant.scale;
      assert.ok(nearestOnCenterline(track, plant.x, plant.z).distance - radius > track.width / 2, `${id}: fuera de la calzada`);
      for (const obstacle of scenery.obstacles) {
        assert.ok(Math.hypot(obstacle.x - plant.x, obstacle.z - plant.z) > obstacle.radius + radius, `${id}: no toca un obstáculo`);
      }
      assert.ok(field(plant.x, plant.z) < 0, `${id}: en tierra firme`);
      if (!isOpenTrack(track)) {
        // Por fuera del muro, donde no llega ningún coche, y más allá de donde puede quedar la cámara (a `distance`
        // metros de un coche que está dentro): así tampoco se interpone entre la cámara y la calzada.
        assert.ok(distanceOutsideRect(scenery.bounds, plant.x, plant.z) - radius > limits.thickness + chaseCamera.distance, id);
      }
    }
    // Siempre el mismo mundo para el mismo trazado.
    assert.deepEqual(placeVegetation(track, scenery, style, chaseCamera), plants, `${id}: reproducible`);
  }
});

test('la vegetación no tapa la calzada a la cámara de seguimiento', () => {
  const step = 3;
  const lookAhead = 45; // metros de calzada por delante del coche
  for (const { id } of ALL) {
    const { race, plants } = LAYOUTS.get(id);
    const { track } = race;
    const half = track.width / 2;
    // Índice de plantas por celdas, para no comprobar cada visual con todas.
    const cell = 20;
    const buckets = new Map();
    for (const plant of plants) {
      const key = `${Math.floor(plant.x / cell)},${Math.floor(plant.z / cell)}`;
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push({ ...plant, radius: decorRadius(plant.kind, style) * plant.scale });
    }
    const near = (a, b, reach) => {
      const found = [];
      for (let i = Math.floor((Math.min(a.x, b.x) - reach) / cell); i <= Math.floor((Math.max(a.x, b.x) + reach) / cell); i++) {
        for (let j = Math.floor((Math.min(a.z, b.z) - reach) / cell); j <= Math.floor((Math.max(a.z, b.z) + reach) / cell); j++) {
          found.push(...(buckets.get(`${i},${j}`) ?? []));
        }
      }
      return found;
    };
    const end = isOpenTrack(track) ? track.length : track.length;
    for (let along = 0; along < end; along += step) {
      const pose = pointAtDistance(track, along);
      const right = rightOf(pose.heading);
      for (const lane of [-0.5, 0, 0.5]) {
        const car = { x: pose.x + right.x * half * lane, z: pose.z + right.z * half * lane, heading: pose.heading };
        const [cx, , cz] = computeChaseCamera(car, chaseCamera).position;
        const eye = { x: cx, z: cz };
        for (let ahead = 0; ahead <= lookAhead; ahead += step) {
          if (isOpenTrack(track) && along + ahead > track.length) break;
          const target = pointAtDistance(track, along + ahead);
          const across = rightOf(target.heading);
          for (const side of [-1, 0, 1]) {
            const seen = { x: target.x + across.x * half * side, z: target.z + across.z * half * side };
            for (const plant of near(eye, seen, 6)) {
              assert.ok(distanceToSegment(plant.x, plant.z, eye, seen) > plant.radius, `${id}: una planta tapa la calzada a ${along} m`);
            }
          }
        }
      }
    }
  }
});

test('el estilo sale de la configuración: el código del mundo no lleva colores ni texturas propias (RNF-11)', () => {
  for (const file of ['arcadeWorld.js', 'worldLayout.js', 'routeLandscape.js', 'roadMarks.js', 'speedFeel.js', 'sceneRenderer.js']) {
    const source = readFileSync(new URL(`../src/render/${file}`, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /0x[0-9a-f]{3,8}\b/i, `${file} no lleva colores escritos`);
    assert.doesNotMatch(source, /TextureLoader|ImageLoader|GLTFLoader|\.(png|jpe?g|gif|webp|glb|gltf)\b/i, `${file} no carga ficheros`);
  }
  const { sceneRenderer, scene } = createHarness();
  sceneRenderer.buildRace(timeTrial('bahia'));
  for (const resource of [...resourcesOf(worldOf(scene)), ...resourcesOf(skyOf(scene))]) {
    assert.ok(!(resource instanceof Texture), 'todo es geometría y color generados con código');
    if (resource.map !== undefined) assert.equal(resource.map, null);
  }
  sceneRenderer.disposeRace();
});

test('el mundo suma pocas llamadas de dibujo, siempre las mismas: el cielo y el sol, el terreno, el mar y una por parte de cada decoración (RNF-10)', () => {
  const { sceneRenderer, scene } = createHarness();
  const allParts = Object.values(DECORATION_MESHES).flat().length;
  for (const { id, create } of ALL) {
    const race = create();
    sceneRenderer.buildRace(race);
    const meshes = [];
    for (const group of [worldOf(scene), skyOf(scene)]) group.traverse((object) => object.isMesh && meshes.push(object));
    // Circuitos: palmeras (tronco y copa) y arbustos. Rutas: las partes de la decoración de sus paisajes.
    const parts = decorationKinds(race.track, style).flatMap((kind) => DECORATION_MESHES[kind]).length;
    if (!isOpenTrack(race.track)) assert.equal(parts, 3, id);
    assert.equal(meshes.length, 5 + parts, id);
    assert.ok(meshes.length <= 5 + allParts, `${id}: nunca más que una malla por parte de decoración`);
    assert.equal(meshes.filter((mesh) => mesh.isInstancedMesh).length, parts, `${id}: la decoración va en mallas instanciadas`);
  }
  sceneRenderer.disposeRace();
});

test('el cielo acompaña a la cámara, también en la vista previa de la selección', () => {
  const { sceneRenderer, scene } = createHarness();
  sceneRenderer.buildRace(circuitRace('sierra'));
  sceneRenderer.setCamera({ position: [120, 4, -30], target: [125, 1, -24] });
  assert.deepEqual(skyOf(scene).position.toArray(), [120, 4, -30]);
  sceneRenderer.disposeRace();
  sceneRenderer.showCarPreview(CONFIG.race.car, CONFIG.cars.defaultModelId);
  const previewSky = raceGroups(scene)[0].getObjectByName('sky');
  assert.ok(previewSky, 'la selección también tiene cielo');
  assert.deepEqual(previewSky.position.toArray(), CONFIG.render.carPreview.cameraPosition);
  sceneRenderer.disposePreview();
});

test('al cambiar de circuito, de ruta o de modo se libera el mundo anterior, sin acumular nada (RNF-04, RNF-10)', () => {
  const { sceneRenderer, scene, log } = createHarness();
  const order = ['llanura', 'bahia', 'abismo', 'cumbre', 'cumbre', 'ribera', 'pinar', 'sierra', 'acantilado', 'llanura'];
  const builders = new Map(ALL.map(({ id, create }) => [id, create]));
  let previous = null;
  let firstMemory = null;
  order.forEach((id, index) => {
    sceneRenderer.buildRace(builders.get(id)());
    sceneRenderer.render();
    if (previous) assert.ok(allDisposed(previous), `el mundo anterior a ${id} se ha liberado`);
    const decoration = new Set([...resourcesOf(worldOf(scene)), ...resourcesOf(skyOf(scene))]);
    for (const mesh of decorationOf(worldOf(scene))) decoration.add(mesh);
    previous = trackDisposals(decoration);
    assert.ok(noneDisposed(previous));
    if (index === 0) firstMemory = log.memory.counts();
    if (id === 'llanura' && index > 0) assert.deepEqual(log.memory.counts(), firstMemory, 'lo mismo en la GPU que la primera vez');
  });
  sceneRenderer.disposeRace();
  sceneRenderer.render();
  assert.ok(allDisposed(previous));
  assert.deepEqual(log.memory.counts(), { geometries: 0, materials: 0, textures: 0, instancedMeshes: 0 }, 'nada en la GPU');
  assert.equal(scene.getObjectByName('sky'), undefined);
});

test('las matrices de la vegetación colocan cada planta donde dice la disposición', () => {
  const { sceneRenderer, scene } = createHarness();
  const { race, plants } = LAYOUTS.get('ribera');
  sceneRenderer.buildRace(race);
  const palms = plants.filter((plant) => plant.kind === 'palm');
  const trunks = worldOf(scene).getObjectByName('palm-trunks');
  assert.equal(trunks.count, palms.length);
  palms.forEach((palm, i) => {
    const matrix = new Matrix4();
    trunks.getMatrixAt(i, matrix);
    const position = new Vector3().setFromMatrixPosition(matrix);
    assert.ok(Math.abs(position.x - palm.x) < 1e-3 && Math.abs(position.z - palm.z) < 1e-3);
    assert.ok(Math.abs(position.y - layers.ground) < 1e-6, 'sobre el suelo');
  });
  sceneRenderer.disposeRace();
});
