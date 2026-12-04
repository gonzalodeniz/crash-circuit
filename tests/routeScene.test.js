// Dibujo de las rutas de contrarreloj (E9; RF-063 parcial, RNF-04) con el `SceneRenderer` real y un renderizador
// falso, sin WebGL: calzada abierta, checkpoints y meta visibles, mar que cubre la ruta y recursos liberados al
// cambiar de ruta o de modo. Cómo se ven de verdad se comprueba jugando.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config/config.js';
import { GameMode } from '../src/logic/gameMode.js';
import { createSeededRandom } from '../src/logic/random.js';
import { createRaceFromSetup } from '../src/logic/raceSetup.js';
import { allDisposed, createHarness, noneDisposed, raceGroups, resourcesOf, trackDisposals } from './helpers/sceneHarness.js';

const timeTrial = (routeId) => createRaceFromSetup(CONFIG, { mode: GameMode.CONTRARRELOJ, carModelId: 'jade', routeId });
const circuitRace = (trackId) => createRaceFromSetup(CONFIG, { carModelId: 'jade', trackId, laps: 1 }, createSeededRandom(1));
const byName = (group, name) => group.children.find((child) => child.name === name);

for (const { id } of CONFIG.timeTrial.routes) {
  test(`${id}: la ruta se dibuja abierta, con un arco en cada checkpoint y en la meta (RF-063)`, () => {
    const { sceneRenderer, scene } = createHarness();
    const trial = timeTrial(id);
    const { track } = trial;
    sceneRenderer.buildRace(trial);
    const [group] = raceGroups(scene);
    // Cielo, mundo arcade (terreno, mar y vegetación), borde, calzada, marcas de la calzada (#162), meta, puertas y
    // escenario, el tráfico, el coche del jugador y los efectos de destrucción.
    assert.equal(group.children.length, 8 + 1 + 1 + 1);

    // La calzada y su borde no se cierran: un tramo menos que puntos, sin volver al principio.
    const ribbons = group.children.filter((child) => child.geometry?.index && child.geometry.attributes.position.count === track.points.length * 2);
    assert.equal(ribbons.length, 2);
    for (const ribbon of ribbons) assert.equal(ribbon.geometry.index.count, (track.points.length - 1) * 6);

    // El mar (bajo el terreno de la costa, #160) cubre toda la ruta y su límite exterior.
    const sea = group.getObjectByName('sea');
    const { width, height } = sea.geometry.parameters;
    const { minX, maxX, minZ, maxZ } = trial.scenery.bounds;
    assert.ok(sea.position.x - width / 2 < minX && maxX < sea.position.x + width / 2, 'el límite queda dentro del mar');
    assert.ok(sea.position.z - height / 2 < minZ && maxZ < sea.position.z + height / 2, 'el límite queda dentro del mar');

    // Un arco por checkpoint y otro en la meta, atravesados en la calzada; y una franja de color en cada checkpoint.
    const gates = byName(group, 'route-gates');
    assert.ok(gates, 'las puertas se ven');
    const arches = gates.children.filter((child) => child.isGroup);
    const stripes = gates.children.filter((child) => child.isMesh);
    assert.equal(arches.length, track.checkpoints.length + 1);
    assert.equal(stripes.length, track.checkpoints.length);
    [...track.checkpoints, track.finish].forEach((gate, i) => {
      assert.deepEqual([arches[i].position.x, arches[i].position.z], [gate.x, gate.z]);
      assert.equal(arches[i].rotation.y, gate.heading);
      const posts = arches[i].children.filter((child) => child.position.y === CONFIG.render.routeGates.postHeight / 2);
      assert.equal(posts.length, 2);
      // Los postes quedan fuera de la calzada, a los dos lados.
      for (const post of posts) assert.ok(Math.abs(post.position.x) > track.width / 2);
    });
    track.checkpoints.forEach((checkpoint, i) => {
      assert.deepEqual([stripes[i].position.x, stripes[i].position.z], [checkpoint.x, checkpoint.z]);
      assert.equal(stripes[i].material.color.getHex(), CONFIG.render.routeGates.checkpointColor);
    });
    // La pancarta de la meta usa las casillas de la línea de meta.
    const finishBanner = arches.at(-1).children.find((child) => child.material.map);
    assert.ok(finishBanner, 'la meta se reconoce por sus casillas');
    sceneRenderer.disposeRace();
  });
}

test('en los circuitos los checkpoints siguen sin verse (RF-022)', () => {
  const { sceneRenderer, scene } = createHarness();
  for (const { id } of CONFIG.tracks.circuits) {
    sceneRenderer.buildRace(circuitRace(id));
    const [group] = raceGroups(scene);
    assert.equal(byName(group, 'route-gates'), undefined);
  }
  sceneRenderer.disposeRace();
});

test('al cambiar de ruta o de modo se liberan todos los recursos de la escena anterior (RNF-04, RNF-10 parcial)', () => {
  const { sceneRenderer, scene } = createHarness();
  const scenes = [
    timeTrial('bahia'), timeTrial('cumbre'), circuitRace('sierra'), timeTrial('pinar'), circuitRace('llanura'), timeTrial('acantilado'),
  ];
  let previous = null;
  for (const partida of scenes) {
    sceneRenderer.buildRace(partida);
    sceneRenderer.render();
    if (previous) assert.ok(allDisposed(previous), 'la escena anterior se ha liberado');
    const [group] = raceGroups(scene);
    previous = trackDisposals(resourcesOf(group));
    assert.ok(noneDisposed(previous));
  }
  sceneRenderer.disposeRace();
  sceneRenderer.render();
  assert.ok(allDisposed(previous));
  assert.equal(raceGroups(scene).length, 0);
});
