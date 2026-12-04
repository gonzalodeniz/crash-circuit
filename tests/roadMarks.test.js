// Marcas repetidas de la calzada (E9, #162; RF-075, RNF-03, RNF-04): bordillo a los dos lados y línea central
// discontinua en los cuatro circuitos y las cuatro rutas, colocados a lo largo de todo el trazado y en su sitio, con
// dos llamadas de dibujo, sin colisiones (la lógica no los conoce) y liberados con la carrera. Sin WebGL. Que hagan
// perceptible la velocidad se comprueba jugando.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config/config.js';
import { GameMode } from '../src/logic/gameMode.js';
import { createSeededRandom } from '../src/logic/random.js';
import { createRaceFromSetup } from '../src/logic/raceSetup.js';
import { isOpenTrack, nearestOnCenterline } from '../src/logic/track.js';
import { createRoadMarks, placeRoadMarks } from '../src/render/roadMarks.js';
import { allDisposed, createHarness, noneDisposed, raceGroups, resourcesOf, trackDisposals } from './helpers/sceneHarness.js';

const { speedFeel, road, layers } = CONFIG.render;
const { kerb, centerDash } = speedFeel;
const circuitRace = (trackId) => createRaceFromSetup(CONFIG, { carModelId: 'jade', trackId, laps: 1 }, createSeededRandom(1));
const timeTrial = (routeId) => createRaceFromSetup(
  CONFIG, { mode: GameMode.CONTRARRELOJ, carModelId: 'jade', routeId }, createSeededRandom(1),
);
const RACES = [
  ...CONFIG.tracks.circuits.map(({ id }) => [id, circuitRace(id)]),
  ...CONFIG.timeTrial.routes.map(({ id }) => [id, timeTrial(id)]),
];
const byName = (group, name) => group.children.find((child) => child.name === name);

test('las capas del suelo van en orden: el bordillo sobre el borde y la línea central sobre la calzada', () => {
  assert.ok(layers.border < layers.kerb && layers.kerb < layers.road);
  assert.ok(layers.road < layers.roadMarks && layers.roadMarks < layers.finishLine);
  assert.ok(kerb.length > 0 && centerDash.length > 0 && centerDash.gap > 0);
  assert.ok(centerDash.width > 0 && centerDash.width < 1, 'la línea central es fina: no tapa la carretera');
});

for (const [id, race] of RACES) {
  test(`${id}: bordillo a los dos lados y línea central a lo largo de todo el trazado (RF-075)`, () => {
    const { track } = race;
    const { kerbs, dashes } = placeRoadMarks(track, road, speedFeel);
    const kerbSide = track.width / 2 + road.borderExtra / 2;
    const open = isOpenTrack(track);

    // Cada bloque de bordillo, sobre el borde blanco y fuera de la calzada; uno a cada lado por par.
    assert.equal(kerbs.length % 2, 0);
    assert.ok(kerbs.length >= 2 * Math.floor(track.length / (2 * kerb.length)), 'cubren todo el trazado');
    for (const mark of kerbs) {
      const { distance } = nearestOnCenterline(track, mark.x, mark.z);
      assert.ok(Math.abs(distance - kerbSide) < 0.35, `${id}: bloque de bordillo en el borde (${distance} m)`);
      assert.ok(distance - road.borderExtra / 2 > track.width / 2 - 0.35, 'no invade la calzada');
    }

    // Cada trazo de la línea central, sobre la línea central y repartidos con el periodo configurado.
    const period = centerDash.length + centerDash.gap;
    assert.ok(dashes.length >= Math.floor(track.length / period));
    for (const mark of dashes) {
      assert.ok(nearestOnCenterline(track, mark.x, mark.z).distance < 0.35, `${id}: trazo en la línea central`);
      assert.equal(mark.length, centerDash.length);
    }
    const alongs = dashes.map((mark) => nearestOnCenterline(track, mark.x, mark.z).along);
    for (let i = 1; i < alongs.length; i++) {
      const gap = alongs[i] - alongs[i - 1];
      assert.ok(gap > 0.8 * period && gap < 1.2 * period, `${id}: trazos seguidos a ${gap} m`);
    }
    if (!open) {
      // En un circuito el dibujo da la vuelta entera sin cortarse en la meta: el último trazo enlaza con el primero.
      const wrap = alongs[0] + track.length - alongs.at(-1);
      assert.ok(wrap > 0.8 * period && wrap < 1.2 * period, `${id}: la línea central enlaza en la meta (${wrap} m)`);
    } else {
      assert.ok(alongs.at(-1) <= track.length);
    }
    assert.deepEqual(placeRoadMarks(track, road, speedFeel), { kerbs, dashes }, 'siempre igual para el mismo trazado');
  });
}

test('las marcas son dos mallas instanciadas planas, a su altura y con los colores de la configuración (RNF-03)', () => {
  const { track } = circuitRace(CONFIG.tracks.defaultId);
  const { kerbs, dashes } = placeRoadMarks(track, road, speedFeel);
  const { group, disposables } = createRoadMarks(track, CONFIG.render);
  assert.equal(group.name, 'road-marks');
  assert.equal(group.children.length, 2, 'dos llamadas de dibujo con cualquier trazado');
  const kerbMesh = byName(group, 'kerbs');
  const dashMesh = byName(group, 'center-dashes');
  assert.ok(kerbMesh.isInstancedMesh && dashMesh.isInstancedMesh);
  assert.equal(kerbMesh.count, kerbs.length);
  assert.equal(dashMesh.count, dashes.length);
  assert.equal(kerbMesh.material.color.getHex(), kerb.color);
  assert.equal(dashMesh.material.color.getHex(), centerDash.color);
  for (const [mesh, y] of [[kerbMesh, layers.kerb], [dashMesh, layers.roadMarks]]) {
    mesh.geometry.computeBoundingBox();
    assert.ok(mesh.geometry.boundingBox.max.y - mesh.geometry.boundingBox.min.y < 1e-9, 'pintura plana');
    for (let i = 0; i < mesh.count; i += 17) {
      const matrix = mesh.instanceMatrix.array.slice(i * 16, i * 16 + 16);
      assert.ok(Math.abs(matrix[13] - y) < 1e-6, 'a la altura de su capa');
    }
  }
  for (const resource of [kerbMesh.geometry, kerbMesh.material, dashMesh.geometry, dashMesh.material, kerbMesh, dashMesh]) {
    assert.ok(disposables.includes(resource), 'todo lo creado se puede liberar');
  }
});

test('las marcas están en la escena de cada circuito y cada ruta y se liberan con la carrera (RNF-04, RNF-10)', () => {
  const { sceneRenderer, scene } = createHarness();
  let previous = null;
  for (const [id, race] of RACES) {
    sceneRenderer.buildRace(race);
    if (previous) assert.ok(allDisposed(previous), `marcas anteriores a ${id} liberadas`);
    const marks = byName(raceGroups(scene)[0], 'road-marks');
    assert.ok(marks, `${id}: tiene marcas`);
    previous = trackDisposals(resourcesOf(marks));
    assert.ok(previous.size === 4 && noneDisposed(previous));
  }
  sceneRenderer.disposeRace();
  assert.ok(allDisposed(previous));
});
