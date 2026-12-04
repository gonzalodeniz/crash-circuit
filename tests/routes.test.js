// Rutas del modo Contrarreloj (E9; RF-062, RF-063 parcial, RN-11 parcial, RN-08): catálogo de cuatro rutas
// abiertas, su geometría (sin cerrarse), sus checkpoints en orden de la salida a la meta, su escenario y el progreso
// por ellas, sin navegador.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config/config.js';
import { createProgress, stepProgress, validDistanceCap } from '../src/logic/progress.js';
import {
  findRouteDefinition, requireRouteDefinition, routeDefinitions, routeSummaries, routeSummary,
} from '../src/logic/routeCatalog.js';
import { buildScenery } from '../src/logic/scenery.js';
import {
  buildRoute, buildTrack, isOnRoad, isOpenTrack, locateOnRoad, nearestOnCenterline, pointAtDistance, rightOf,
  signedDistance, wrapDistance,
} from '../src/logic/track.js';
import { requireTrackDefinition } from '../src/logic/trackCatalog.js';

const EXPECTED_DIFFICULTIES = ['veryEasy', 'easy', 'medium', 'hard'];
const definitions = routeDefinitions(CONFIG);
const routes = definitions.map((definition) => buildRoute(definition));
const angleDiff = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
const gap = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

/** Punto a `distance` del principio de la ruta y `lateral` metros a la derecha de la línea central. */
function at(route, distance, lateral = 0) {
  const p = pointAtDistance(route, distance);
  const right = rightOf(p.heading);
  return { x: p.x + right.x * lateral, z: p.z + right.z * lateral };
}

/** Recorre la línea central de `from` a `to` (metros) en pasos de 1 m, con una desviación lateral opcional. */
function drive(state, route, from, to, lateral = 0) {
  let current = state;
  const step = to >= from ? 1 : -1;
  for (let d = from + step; step > 0 ? d <= to + 1e-9 : d >= to - 1e-9; d += step) {
    current = stepProgress(current, route, at(route, d, lateral), CONFIG.offRoad);
  }
  return current;
}

test('hay exactamente cuatro rutas con identificador y nombre únicos (RF-062)', () => {
  assert.equal(definitions.length, 4);
  assert.equal(new Set(definitions.map((d) => d.id)).size, 4);
  assert.equal(new Set(definitions.map((d) => d.name)).size, 4);
  for (const definition of definitions) assert.match(definition.id, /^[a-z]+$/);
  assert.ok(findRouteDefinition(CONFIG, CONFIG.timeTrial.defaultRouteId), 'la preseleccionada existe');
  assert.equal(findRouteDefinition(CONFIG, 'inexistente'), undefined);
  assert.throws(() => requireRouteDefinition(CONFIG, 'inexistente'), /Ruta desconocida/);
  // Rutas y circuitos son catálogos distintos.
  for (const { id } of definitions) assert.throws(() => requireTrackDefinition(CONFIG, id), /Circuito desconocido/);
});

test('cada ruta tiene una dificultad distinta: muy fácil, fácil, medio y difícil, con su etiqueta (RF-062, RN-11)', () => {
  assert.deepEqual(definitions.map((d) => d.difficulty), EXPECTED_DIFFICULTIES);
  for (const { difficulty } of definitions) assert.ok(CONFIG.ui.trackSelection.difficultyLabels[difficulty]);
});

test('las rutas solo tienen datos de trazado y entorno: la dificultad no depende del coche (RN-07, RN-11)', () => {
  for (const route of CONFIG.timeTrial.routes) {
    assert.deepEqual(Object.keys(route).sort(), ['controlPoints', 'difficulty', 'id', 'name', 'obstacles', 'width']);
  }
  for (const key of [...Object.keys(CONFIG.timeTrial.common), ...Object.keys(CONFIG.timeTrial)]) {
    assert.doesNotMatch(key, /speed|accel|steer|brake|grip/i);
  }
});

test('cada ruta tiene un trazado propio: puntos, longitudes y anchuras distintos (RF-062, RN-11)', () => {
  assert.equal(new Set(routes.map((route) => JSON.stringify(route.points))).size, 4);
  assert.equal(new Set(routes.map((route) => Math.round(route.length))).size, 4);
  // Más difícil, calzada más estrecha.
  for (let i = 1; i < routes.length; i++) assert.ok(routes[i].width < routes[i - 1].width, routes[i].id);
  // Ninguna ruta repite el trazado de un circuito.
  for (const circuit of CONFIG.tracks.circuits) {
    for (const route of CONFIG.timeTrial.routes) assert.notDeepEqual(route.controlPoints, circuit.controlPoints);
  }
});

test('los datos básicos de la selección son la longitud de la salida a la meta y el número de tramos (RF-062)', () => {
  const summaries = routeSummaries(CONFIG);
  assert.deepEqual(summaries.map((s) => s.id), definitions.map((d) => d.id));
  summaries.forEach((summary, i) => {
    assert.equal(summary.name, definitions[i].name);
    assert.equal(summary.difficulty, definitions[i].difficulty);
    assert.equal(summary.length, routes[i].finish.distance - routes[i].start.distance);
    assert.equal(summary.sections, CONFIG.timeTrial.sectionCount);
    assert.ok(summary.length > 1000, `${summary.id}: ${summary.length} m`);
  });
  assert.deepEqual(routeSummary(CONFIG, 'pinar'), summaries[1]);
});

test('el número de tramos sale de la configuración (propuesta: 5) y se puede cambiar sin tocar la lógica (RF-063)', () => {
  assert.equal(CONFIG.timeTrial.sectionCount, 5);
  for (const sectionCount of [1, 3, 8]) {
    const route = buildRoute({ ...definitions[2], sectionCount });
    assert.equal(route.checkpoints.length, sectionCount - 1);
    assert.equal(routeSummary({ ...CONFIG, timeTrial: { ...CONFIG.timeTrial, sectionCount } }, definitions[2].id).sections, sectionCount);
  }
  assert.throws(() => buildRoute({ ...definitions[0], sectionCount: 0 }), /al menos 1 tramo/);
});

for (const route of routes) {
  const label = `${route.id}:`;
  const definition = requireRouteDefinition(CONFIG, route.id);

  test(`${label} la ruta es abierta: la salida y la meta están en lugares distintos y no se cierra (RF-062)`, () => {
    assert.equal(isOpenTrack(route), true);
    assert.equal(route.closed, false);
    const first = route.points[0];
    const last = route.points.at(-1);
    const [cx, cz] = definition.controlPoints.at(-1);
    assert.deepEqual([last.x, last.z], [cx, cz], 'la línea central acaba en el último punto de control');
    assert.ok(gap(first, last) > 20 * route.width, `principio y final a ${gap(first, last)} m`);
    assert.ok(gap(route.start, route.finish) > 20 * route.width, 'la salida y la meta están lejos');
    // Las distancias no dan la vuelta: se quedan entre el principio y el final.
    assert.equal(wrapDistance(route, -50), 0);
    assert.equal(wrapDistance(route, route.length + 50), route.length);
    assert.equal(signedDistance(route, route.length * 0.9), route.length * 0.9);
    assert.ok(gap(pointAtDistance(route, route.length + 100), last) < 1e-9);
    assert.ok(gap(pointAtDistance(route, -100), first) < 1e-9);
    // Lejos del final no se busca al principio: no hay tramo de cierre entre el último punto y el primero.
    const middle = { x: (first.x + last.x) / 2, z: (first.z + last.z) / 2 };
    const nearest = nearestOnCenterline(route, middle.x, middle.z);
    const brute = Math.min(...route.points.map((p) => gap(p, middle)));
    assert.ok(nearest.distance >= brute - route.length / route.points.length, 'el punto más cercano está sobre la ruta');
  });

  test(`${label} la ruta no se solapa consigo misma`, () => {
    const minArc = route.width * 3;
    const n = route.points.length;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        if (route.starts[j] - route.starts[i] < minArc) continue;
        const distance = gap(route.points[i], route.points[j]);
        assert.ok(distance > route.width / 2 + route.finish.halfWidth, `puntos ${i} y ${j} a ${distance} m`);
      }
    }
  });

  test(`${label} la salida está sobre la calzada, mirando hacia la meta`, () => {
    assert.equal(route.start.distance, CONFIG.timeTrial.common.startDistance);
    assert.ok(isOnRoad(route, route.start.x, route.start.z, CONFIG.race.car.width / 2));
    assert.ok(angleDiff(route.start.heading, pointAtDistance(route, route.start.distance + 1).heading) < 0.05);
    assert.ok(route.finish.distance > route.start.distance);
    assert.equal(route.finish.distance, route.length - CONFIG.timeTrial.common.finishRunoff, 'queda carretera tras la meta');
  });

  test(`${label} los checkpoints están en orden de la salida a la meta y dividen la ruta en tramos iguales (RF-063)`, () => {
    const { checkpoints, finish, start } = route;
    assert.equal(checkpoints.length + 1, CONFIG.timeTrial.sectionCount);
    const gates = [start, ...checkpoints, finish].map((gate) => gate.distance);
    const section = (finish.distance - start.distance) / CONFIG.timeTrial.sectionCount;
    gates.slice(1).forEach((distance, i) => {
      assert.ok(distance > gates[i], 'cada puerta está más allá que la anterior');
      assert.ok(Math.abs(distance - gates[i] - section) < 1e-6, 'los tramos miden lo mismo');
    });
    checkpoints.forEach((checkpoint, i) => {
      assert.equal(checkpoint.index, i);
      const center = pointAtDistance(route, checkpoint.distance);
      assert.ok(gap(checkpoint, center) < 1e-9, 'la puerta está sobre la línea central');
      assert.equal(checkpoint.heading, center.heading, 'y atravesada en la calzada');
      assert.equal(checkpoint.halfWidth, route.width / 2 + CONFIG.timeTrial.common.checkpointMargin);
    });
    assert.ok(gap(finish, pointAtDistance(route, finish.distance)) < 1e-9);
  });

  test(`${label} recorrer la ruta cruza los checkpoints de uno en uno y en orden y después la meta (RN-08)`, () => {
    let state = createProgress(route, route.start);
    assert.equal(state.started, true, 'en una ruta se sale ya dentro del recorrido');
    assert.equal(state.checkpointIndex, 0);
    let previous = state;
    for (let d = route.start.distance + 1; d <= route.length - 1; d += 1) {
      state = stepProgress(state, route, at(route, d), CONFIG.offRoad);
      assert.ok(state.checkpointIndex - previous.checkpointIndex <= 1, 'de uno en uno');
      assert.ok(state.progress >= previous.progress, 'el progreso no baja');
      assert.equal(state.laps, 0, 'en una ruta no hay vueltas');
      const passed = [...route.checkpoints, route.finish].filter((gate) => gate.distance <= d).length;
      assert.equal(state.checkpointIndex, passed, `a ${d} m`);
      previous = state;
    }
    assert.equal(state.checkpointIndex, route.checkpoints.length + 1, 'meta cruzada');
    assert.equal(validDistanceCap(state, route), route.length);
  });

  test(`${label} retroceder o saltarse un checkpoint no suma progreso ni lo cruza (RN-08)`, () => {
    const [first, second] = route.checkpoints;
    // Hasta justo antes del primer checkpoint y marcha atrás: el progreso no baja.
    let state = drive(createProgress(route, route.start), route, route.start.distance, first.distance - 5);
    const before = state.progress;
    state = drive(state, route, first.distance - 5, first.distance - 40);
    assert.equal(state.progress, before, 'retroceder no resta ni suma');
    // Cruzar el primero, volver a cruzarlo hacia atrás y otra vez hacia delante: cuenta una sola vez.
    state = drive(state, route, first.distance - 40, first.distance + 5);
    assert.equal(state.checkpointIndex, 1);
    state = drive(state, route, first.distance + 5, first.distance - 5);
    state = drive(state, route, first.distance - 5, first.distance + 5);
    assert.equal(state.checkpointIndex, 1, 'el mismo checkpoint no cuenta dos veces');
    // Saltarse el segundo por fuera de la calzada (más allá de su puerta) no lo cruza ni da su distancia.
    const outside = route.width / 2 + CONFIG.timeTrial.common.checkpointMargin + 5;
    state = drive(state, route, first.distance + 5, second.distance + 60, outside);
    assert.equal(state.checkpointIndex, 1, 'rodear el checkpoint no lo cruza');
    assert.ok(state.lapDistance <= second.distance, 'la distancia válida no pasa del checkpoint pendiente');
    assert.equal(validDistanceCap(state, route), second.distance);
  });

  test(`${label} la meta solo cuenta tras todos los checkpoints (RN-08)`, () => {
    const last = route.checkpoints.at(-1);
    // Colocado justo antes de la meta sin haber cruzado ningún checkpoint: cruzarla no cuenta.
    const nearFinish = { ...at(route, route.finish.distance - 3) };
    let state = createProgress(route, nearFinish);
    state = drive(state, route, route.finish.distance - 3, route.finish.distance + 10);
    assert.equal(state.checkpointIndex, 0);
    // Con todos los checkpoints, sí; y el tope pasa de la meta al final de la ruta.
    state = drive(createProgress(route, route.start), route, route.start.distance, last.distance + 5);
    assert.equal(state.checkpointIndex, route.checkpoints.length);
    assert.equal(validDistanceCap(state, route), route.finish.distance);
    state = drive(state, route, last.distance + 5, route.finish.distance + 5);
    assert.equal(state.checkpointIndex, route.checkpoints.length + 1);
  });

  test(`${label} la búsqueda del punto más cercano con pista da lo mismo que la completa, también en los extremos`, () => {
    for (let d = 0; d <= route.length; d += route.length / 37) {
      for (const lateral of [0, route.width / 2, -route.width]) {
        const point = at(route, d, lateral);
        const full = nearestOnCenterline(route, point.x, point.z);
        const hinted = nearestOnCenterline(route, point.x, point.z, { along: d, span: 30 });
        assert.ok(Math.abs(full.distance - hinted.distance) < 1e-9, `a ${d} m`);
        assert.ok(Math.abs(full.along - hinted.along) < 1e-6);
        assert.deepEqual(locateOnRoad(route, point.x, point.z, 0, { along: d, span: 30 }), locateOnRoad(route, point.x, point.z, 0));
      }
    }
  });

  test(`${label} los obstáculos quedan fuera de la calzada y lejos de la salida, y el límite rodea la ruta (RF-015)`, () => {
    const scenery = buildScenery(route, definition);
    assert.ok(scenery.obstacles.length >= definition.obstacles.length);
    for (const obstacle of scenery.obstacles) {
      const { distance } = nearestOnCenterline(route, obstacle.x, obstacle.z);
      const clearance = distance - route.width / 2 - obstacle.radius;
      assert.ok(clearance >= CONFIG.tracks.common.minObstacleGap - 1e-6, `${obstacle.type} a ${clearance} m de la calzada`);
      assert.ok(gap(obstacle, route.start) > 20, 'ningún obstáculo en la salida');
    }
    const { minX, maxX, minZ, maxZ } = scenery.bounds;
    for (const point of route.points) {
      assert.ok(point.x - route.width / 2 > minX && point.x + route.width / 2 < maxX);
      assert.ok(point.z - route.width / 2 > minZ && point.z + route.width / 2 < maxZ);
    }
  });
}

test('las funciones del trazado no cambian para los circuitos cerrados', () => {
  const circuit = buildTrack(requireTrackDefinition(CONFIG, 'sierra'));
  assert.equal(circuit.closed, true);
  assert.equal(isOpenTrack(circuit), false);
  assert.equal(wrapDistance(circuit, -10), circuit.length - 10);
  assert.equal(signedDistance(circuit, circuit.length - 10), -10);
  const start = createProgress(circuit, pointAtDistance(circuit, -8));
  assert.equal(start.started, false, 'en un circuito se sale por detrás de la meta');
});
