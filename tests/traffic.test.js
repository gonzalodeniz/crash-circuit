// Tráfico neutral de las rutas de contrarreloj (E9, #156; RF-068, RN-11 parcial, RN-12 parcial): circula por la
// calzada con variaciones acotadas de velocidad y carril, no es participante, nunca cierra la calzada, su densidad
// sale de la configuración y crece con la dificultad, aparece y se retira fuera de la vista del jugador, no existe
// en el modo Circuito y se congela en la pausa. Lógica pura, sin navegador (RNF-05). Cómo se ve y si se esquiva
// bien se comprueba jugando.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config/config.js';
import { GameMode } from '../src/logic/gameMode.js';
import { GameState, GameStateMachine } from '../src/logic/gameState.js';
import { raceHudTexts } from '../src/logic/hudData.js';
import { buildMinimapLayout, minimapMarkers } from '../src/logic/minimap.js';
import { createSeededRandom } from '../src/logic/random.js';
import { RaceSession } from '../src/logic/raceSession.js';
import { createRaceFromSetup } from '../src/logic/raceSetup.js';
import { routeDefinitions } from '../src/logic/routeCatalog.js';
import { createTimeTrial, stepTimeTrial } from '../src/logic/timeTrial.js';
import { buildTimeTrialResults } from '../src/logic/timeTrialResults.js';
import { buildRoute, nearestOnCenterline, pointAtDistance, rightOf } from '../src/logic/track.js';
import {
  createTraffic, findBlockage, isHiddenFrom, stepTraffic, trafficLanes, trafficTargets,
} from '../src/logic/traffic.js';
import { DT, NONE } from './helpers/accidents.js';
import { autopilot, CORNERING_AUTOPILOT } from './helpers/autopilot.js';

const TRAFFIC = CONFIG.timeTrial.traffic;
const { car } = CONFIG.race;
const RADIUS = Math.hypot(car.length, car.width) / 2;
const DIFFICULTY_ORDER = ['veryEasy', 'easy', 'medium', 'hard'];
const ROUTES = [...routeDefinitions(CONFIG)].sort(
  (a, b) => DIFFICULTY_ORDER.indexOf(a.difficulty) - DIFFICULTY_ORDER.indexOf(b.difficulty),
);
// Hueco mínimo que tiene que quedar libre a lo ancho de la calzada para que pase el coche del jugador (m).
const PASSAGE = car.width + 1;
// Pantallas de escritorio más anchas que se tienen en cuenta (32:9, «super ultrawide»).
const WIDEST_ASPECT = 32 / 9;

/** El jugador, a `along` metros de la ruta, en el centro de la calzada y mirando hacia la meta. */
function viewerAt(route, along) {
  const point = pointAtDistance(route, along);
  return { x: point.x, z: point.z, heading: point.heading, progress: { lapPosition: along } };
}

/**
 * Hueco libre más ancho, a lo ancho de la calzada, en la sección `along` de la ruta, contando los coches de tráfico
 * a la par de ella (a menos de medio `passSpan`) con su anchura real.
 */
function widestGap(vehicles, along, roadWidth) {
  const occupied = vehicles
    .filter((vehicle) => Math.abs(vehicle.along - along) < TRAFFIC.passSpan / 2)
    .map((vehicle) => [vehicle.offset - car.width / 2, vehicle.offset + car.width / 2])
    .sort((a, b) => a[0] - b[0]);
  let edge = -roadWidth / 2;
  let widest = 0;
  for (const [left, right] of occupied) {
    widest = Math.max(widest, left - edge);
    edge = Math.max(edge, right);
  }
  return Math.max(widest, roadWidth / 2 - edge);
}

/**
 * Avanza el tráfico de una ruta con el jugador recorriéndola por el centro a `speed` m/s (o parado) durante
 * `seconds` segundos, como mucho hasta la meta, y llama a `check` en cada paso.
 */
function simulate(definition, { speed, seconds, seed = 3, check = () => {} }) {
  const route = buildRoute(definition);
  const traffic = createTraffic(route, CONFIG, createSeededRandom(seed));
  let along = route.start.distance;
  for (let i = 0; i < seconds / DT && along < route.finish.distance; i++) {
    along += speed * DT;
    const viewer = viewerAt(route, along);
    const changes = stepTraffic(traffic, route, viewer, DT, CONFIG);
    check({ route, traffic, viewer, along, changes });
  }
  return { route, traffic };
}

/** Un coche de tráfico colocado a mano para las pruebas de las reglas. */
function vehicle(id, along, lane, lanes, { cruiseSpeed = 20, laneChangeIn = 100 } = {}) {
  return {
    id, along, lane, targetLane: null, offset: lanes[lane], lateralSpeed: 0, speed: cruiseSpeed, cruiseSpeed, laneChangeIn,
    look: 0, x: 0, z: 0, heading: 0,
  };
}

// ---------------------------------------------------------------------------------------------------------
// Configuración

test('la densidad de tráfico sale de la configuración y crece de la ruta muy fácil a la difícil (RN-11)', () => {
  assert.deepEqual(ROUTES.map((route) => route.difficulty), DIFFICULTY_ORDER, 'una ruta por dificultad');
  const densities = ROUTES.map((route) => TRAFFIC.density[route.id]);
  for (const density of densities) assert.ok(density > 0, 'todas las rutas tienen tráfico');
  for (let i = 1; i < densities.length; i++) {
    assert.ok(densities[i] > densities[i - 1], `más tráfico en ${ROUTES[i].id} que en ${ROUTES[i - 1].id}`);
  }
  // El tráfico de cada partida usa la de su ruta.
  for (const route of ROUTES) {
    assert.equal(createTimeTrial(CONFIG, 'rayo', route.id, createSeededRandom(1)).traffic.density, TRAFFIC.density[route.id]);
  }
});

test('la reserva de coches de tráfico alcanza para la densidad de cada ruta y los carriles dejan pasar al jugador', () => {
  for (const route of ROUTES) {
    const targets = trafficTargets(TRAFFIC.density[route.id], TRAFFIC.zone);
    assert.ok(TRAFFIC.maxVehicles >= targets.ahead + targets.behind, `reserva suficiente en ${route.id}`);
    const lanes = trafficLanes(route.width, TRAFFIC.laneWidth);
    assert.ok(lanes.length >= 2, `${route.id} tiene al menos dos carriles`);
    // Los carriles caben en la calzada y un coche en su carril no la pisa por fuera.
    assert.ok(Math.max(...lanes.map(Math.abs)) + car.width / 2 <= route.width / 2);
  }
  assert.ok(TRAFFIC.laneWidth >= PASSAGE, 'un carril libre deja pasar al jugador');
  assert.throws(() => trafficLanes(6, TRAFFIC.laneWidth), /demasiado estrecha/);
});

test('el tráfico va más despacio que la velocidad máxima del coche del jugador (supuesto de la issue)', () => {
  assert.ok(TRAFFIC.speed.min > 0 && TRAFFIC.speed.min < TRAFFIC.speed.max);
  assert.ok(TRAFFIC.speed.max < CONFIG.carPerformance.maxSpeed);
});

test('la zona oculta cubre la niebla de las rutas y el campo de visión de la cámara de seguimiento', () => {
  const { chaseCamera, camera, routeFog } = CONFIG.render;
  assert.ok(routeFog.near < routeFog.far && routeFog.far <= camera.far, 'la niebla tapa antes del plano lejano');
  // La niebla se mide por la profundidad ante la cámara, que mira algo hacia abajo: más allá de `depth` metros en
  // horizontal ya no se ve nada.
  const pitch = Math.atan2(chaseCamera.height - chaseCamera.lookHeight, chaseCamera.distance + chaseCamera.lookAhead);
  assert.ok(TRAFFIC.hidden.depth >= routeFog.far / Math.cos(pitch));
  // Ángulo horizontal más abierto que ve la cámara sobre el suelo, en la esquina inferior de la pantalla más ancha,
  // con el campo de visión más abierto: el de la velocidad máxima (RF-075, #162).
  const { fov, shake } = CONFIG.render.speedFeel;
  const widestFov = Math.max(camera.fov, fov.max);
  const halfVertical = (widestFov * Math.PI) / 360;
  const halfHorizontal = Math.tan(halfVertical) * WIDEST_ASPECT;
  // Rayo de la esquina inferior de la pantalla, con la cámara inclinada `pitch` hacia abajo: lo que avanza en
  // horizontal (`forward`, a lo largo del rumbo, y `halfHorizontal`, de lado) por cada metro que baja (`down`).
  const forward = Math.cos(pitch) - Math.tan(halfVertical) * Math.sin(pitch);
  const down = Math.sin(pitch) + Math.tan(halfVertical) * Math.cos(pitch);
  // A esa velocidad la cámara también vibra (#164, #179): la cámara y su punto de mira se desplazan lo mismo, como
  // mucho `shake.side` de lado y `shake.up` en vertical, así que la vista no gira, pero se ve desde un poco más al
  // lado y más abajo que la cámara sin vibración, que es desde donde se mide la zona oculta. El peor caso es el punto
  // del suelo más cercano que toca ese rayo con la cámara desplazada hacia ese lado y hacia abajo.
  const lowest = chaseCamera.height - shake.up;
  const reachSide = shake.side + (lowest * halfHorizontal) / down;
  const reachForward = (lowest * forward) / down;
  assert.ok(TRAFFIC.hidden.angle >= Math.atan2(reachSide, reachForward));
  // Sin vibración, el ángulo es el del rayo: la vibración solo puede abrirlo.
  assert.ok(Math.atan2(reachSide, reachForward) >= Math.atan2(halfHorizontal, forward));
  assert.ok(TRAFFIC.hidden.angle < Math.PI, 'lo que está detrás queda oculto');
});

test('isHiddenFrom: lo que se ve delante no está oculto; lo lejano, lo de los lados y lo de detrás, sí', () => {
  const route = buildRoute(ROUTES[0]);
  const viewer = viewerAt(route, 400);
  const forward = { x: Math.sin(viewer.heading), z: Math.cos(viewer.heading) };
  const right = rightOf(viewer.heading);
  const at = (ahead, side = 0) => ({
    x: viewer.x + forward.x * ahead + right.x * side,
    z: viewer.z + forward.z * ahead + right.z * side,
  });
  assert.equal(isHiddenFrom(viewer, at(30), RADIUS, CONFIG), false);
  assert.equal(isHiddenFrom(viewer, at(200, 40), RADIUS, CONFIG), false);
  assert.equal(isHiddenFrom(viewer, at(TRAFFIC.hidden.depth - 20), RADIUS, CONFIG), false);
  assert.equal(isHiddenFrom(viewer, at(TRAFFIC.hidden.depth + RADIUS), RADIUS, CONFIG), true, 'tapado por la niebla');
  assert.equal(isHiddenFrom(viewer, at(0, 150), RADIUS, CONFIG), true, 'a un lado, fuera del campo de visión');
  assert.equal(isHiddenFrom(viewer, at(-60), RADIUS, CONFIG), true, 'detrás de la cámara');
  assert.equal(isHiddenFrom(viewer, at(2), RADIUS, CONFIG), false, 'el coche que va pegado al jugador se ve');
});

// ---------------------------------------------------------------------------------------------------------
// Circulación

for (const definition of ROUTES) {
  test(`${definition.id}: el tráfico circula por la calzada, con variaciones acotadas de velocidad y carril (RF-068)`, () => {
    const lanesSeen = new Map();
    const cruiseSpeeds = new Set();
    let maxCount = 0;
    let moved = 0;
    let previous = new Map();
    simulate(definition, {
      speed: 30,
      seconds: 90,
      check: ({ route, traffic }) => {
        maxCount = Math.max(maxCount, traffic.vehicles.length);
        for (const v of traffic.vehicles) {
          // Siempre sobre la calzada: su carril y su posición real.
          assert.ok(Math.abs(v.offset) + car.width / 2 <= route.width / 2 + 1e-9, 'dentro de la calzada');
          const { distance } = nearestOnCenterline(route, v.x, v.z);
          assert.ok(distance + car.width / 2 <= route.width / 2 + 0.5, 'el coche está sobre la calzada');
          assert.ok(v.speed >= 0 && v.speed <= TRAFFIC.speed.max + 1e-9, 'velocidad acotada y hacia delante');
          assert.ok(v.cruiseSpeed >= TRAFFIC.speed.min && v.cruiseSpeed <= TRAFFIC.speed.max);
          cruiseSpeeds.add(v.cruiseSpeed);
          if (!lanesSeen.has(v.id)) lanesSeen.set(v.id, new Set());
          lanesSeen.get(v.id).add(v.lane);
          const before = previous.get(v.id);
          if (before !== undefined) {
            assert.ok(v.along >= before, 'nunca da marcha atrás');
            if (v.along > before) moved += 1;
          }
        }
        previous = new Map(traffic.vehicles.map((v) => [v.id, v.along]));
      },
    });
    assert.ok(maxCount > 0, 'hay tráfico');
    assert.ok(moved > 0, 'el tráfico avanza');
    assert.ok(cruiseSpeeds.size > 1, 'no todos van a la misma velocidad');
    assert.ok([...lanesSeen.values()].some((lanes) => lanes.size > 1), 'algún coche cambia de carril');
  });
}

test('al empezar ya hay tráfico por delante, pero no encima de la salida', () => {
  for (const definition of ROUTES) {
    const trial = createTimeTrial(CONFIG, 'jade', definition.id, createSeededRandom(4));
    const { vehicles } = trial.traffic;
    assert.ok(vehicles.length > 0, `${definition.id} empieza con tráfico`);
    for (const v of vehicles) assert.ok(v.along >= trial.track.start.distance + TRAFFIC.startClearance);
    assert.equal(findBlockage(vehicles, trial.traffic.lanes.length, TRAFFIC.passSpan), null);
  }
});

test('la misma semilla repite el mismo tráfico; otra semilla da otro', () => {
  const run = (seed) => simulate(ROUTES[2], { speed: 25, seconds: 20, seed }).traffic;
  assert.deepStrictEqual(run(9), run(9));
  assert.notDeepEqual(run(9).vehicles, run(10).vehicles);
});

// ---------------------------------------------------------------------------------------------------------
// Nunca cierra la calzada (RN-12)

for (const definition of ROUTES) {
  test(`${definition.id}: el tráfico nunca cierra la calzada; siempre queda hueco para el jugador (RN-12)`, () => {
    // El jugador rápido, despacio y parado (entonces el tráfico le llega también desde atrás), con varias semillas.
    for (const [speed, seed] of [[40, 1], [12, 2], [0, 3]]) {
      simulate(definition, {
        speed,
        seed,
        seconds: 60,
        check: ({ route, traffic }) => {
          assert.equal(findBlockage(traffic.vehicles, traffic.lanes.length, TRAFFIC.passSpan), null);
          for (const v of traffic.vehicles) {
            assert.ok(widestGap(traffic.vehicles, v.along, route.width) >= PASSAGE, `hueco junto al coche ${v.id}`);
          }
        },
      });
    }
  });
}

test('un coche no cambia a un carril que cerraría la calzada: espera y lo reintenta', () => {
  const route = buildRoute(ROUTES.find((r) => trafficLanes(r.width, TRAFFIC.laneWidth).length === 3));
  const traffic = createTraffic(route, CONFIG, createSeededRandom(1));
  const { lanes } = traffic;
  // Dos coches a la par en los carriles de los lados: el del centro queda libre.
  traffic.vehicles = [vehicle(1, 600, 0, lanes), vehicle(2, 605, 2, lanes, { laneChangeIn: 0 })];
  traffic.capacity = traffic.vehicles.length; // sin coches nuevos
  const viewer = viewerAt(route, 590);
  stepTraffic(traffic, route, viewer, DT, CONFIG);
  const [, waiting] = traffic.vehicles;
  assert.equal(waiting.targetLane, null, 'no empieza el cambio');
  assert.equal(waiting.laneChangeIn, TRAFFIC.laneChange.retryDelay, 'lo reintentará');
  assert.equal(findBlockage(traffic.vehicles, lanes.length, TRAFFIC.passSpan), null);
});

test('un coche más rápido no se pone a la par de otros dos si cerraría la calzada: espera detrás', () => {
  const route = buildRoute(ROUTES.find((r) => trafficLanes(r.width, TRAFFIC.laneWidth).length === 3));
  const traffic = createTraffic(route, CONFIG, createSeededRandom(1));
  const { lanes } = traffic;
  const slow = { cruiseSpeed: TRAFFIC.speed.min };
  traffic.vehicles = [
    vehicle(1, 700, 0, lanes, slow),
    vehicle(2, 700, 2, lanes, slow),
    vehicle(3, 600, 1, lanes, { cruiseSpeed: TRAFFIC.speed.max }),
  ];
  traffic.capacity = traffic.vehicles.length;
  for (let i = 0; i < 60 * 20; i++) {
    stepTraffic(traffic, route, viewerAt(route, 650), DT, CONFIG);
    assert.equal(findBlockage(traffic.vehicles, lanes.length, TRAFFIC.passSpan), null);
  }
  const [first, second, fast] = traffic.vehicles;
  assert.ok(first.along - fast.along >= TRAFFIC.passSpan && second.along - fast.along >= TRAFFIC.passSpan, 'se queda detrás');
  assert.ok(Math.abs(fast.speed - first.speed) < 1, 'y va a su ritmo');
});

test('dos coches del mismo carril guardan la distancia mínima: el de detrás frena', () => {
  const route = buildRoute(ROUTES[0]);
  const traffic = createTraffic(route, CONFIG, createSeededRandom(1));
  const { lanes } = traffic;
  traffic.vehicles = [
    vehicle(1, 700, 1, lanes, { cruiseSpeed: TRAFFIC.speed.min }),
    vehicle(2, 650, 1, lanes, { cruiseSpeed: TRAFFIC.speed.max }),
  ];
  traffic.capacity = traffic.vehicles.length;
  for (let i = 0; i < 60 * 20; i++) {
    stepTraffic(traffic, route, viewerAt(route, 600), DT, CONFIG);
    assert.ok(traffic.vehicles[0].along - traffic.vehicles[1].along >= TRAFFIC.minHeadway - 1e-9);
  }
});

test('findBlockage detecta los coches a la par que ocupan todos los carriles, también al cambiar de carril', () => {
  const lanes = [-4, 0, 4];
  const a = vehicle(1, 100, 0, lanes);
  const b = vehicle(2, 110, 1, lanes);
  const c = vehicle(3, 120, 2, lanes);
  assert.deepEqual(findBlockage([a, b, c], 3, 24).map((v) => v.id), [1, 2, 3]);
  assert.equal(findBlockage([a, b, { ...c, along: 124 }], 3, 24), null, 'a `passSpan` ya no van a la par');
  assert.equal(findBlockage([a, c], 3, 24), null);
  assert.notEqual(findBlockage([a, { ...c, targetLane: 1 }], 3, 24), null, 'el que cambia ocupa los dos carriles');
});

// ---------------------------------------------------------------------------------------------------------
// Aparece y se retira fuera de la vista; densidad

for (const definition of ROUTES) {
  test(`${definition.id}: el tráfico aparece y se retira fuera de la vista del jugador (RN-12)`, () => {
    let added = 0;
    let retired = 0;
    for (const speed of [40, 8, 0]) {
      simulate(definition, {
        speed,
        seconds: 60,
        check: ({ viewer, changes }) => {
          for (const v of changes.added) assert.ok(isHiddenFrom(viewer, v, RADIUS, CONFIG), `el coche ${v.id} aparece a la vista`);
          for (const v of changes.retired) assert.ok(isHiddenFrom(viewer, v, RADIUS, CONFIG), `el coche ${v.id} se retira a la vista`);
          added += changes.added.length;
          retired += changes.retired.length;
        },
      });
    }
    assert.ok(added > 0 && retired > 0, 'se reponen y se retiran coches');
  });
}

test('en la práctica, hay más tráfico alrededor del jugador cuanto más difícil es la ruta (RN-11)', () => {
  const averages = ROUTES.map((definition) => {
    let sum = 0;
    let steps = 0;
    simulate(definition, {
      speed: 30,
      seconds: 100,
      check: ({ traffic, along }) => {
        sum += traffic.vehicles.filter((v) => v.along >= along - TRAFFIC.zone.behind && v.along <= along + TRAFFIC.zone.ahead).length;
        steps += 1;
      },
    });
    return sum / steps;
  });
  for (let i = 1; i < averages.length; i++) {
    assert.ok(averages[i] > averages[i - 1], `más tráfico en ${ROUTES[i].id} (${averages[i]}) que en ${ROUTES[i - 1].id} (${averages[i - 1]})`);
  }
});

test('nunca hay más coches de tráfico que la reserva', () => {
  for (const definition of ROUTES) {
    simulate(definition, {
      speed: 0,
      seconds: 120,
      check: ({ traffic }) => assert.ok(traffic.vehicles.length <= TRAFFIC.maxVehicles),
    });
  }
});

// ---------------------------------------------------------------------------------------------------------
// No es participante; solo en contrarreloj; pausa

test('el tráfico no es participante: sin nombre, fuera del HUD, del minimapa y de los resultados (RF-068, RN-12)', () => {
  const trial = createTimeTrial(CONFIG, 'bruma', 'cumbre', createSeededRandom(8));
  for (let i = 0; i < 60 * 8; i++) stepTimeTrial(trial, { player: autopilot(trial, trial.player, CORNERING_AUTOPILOT) }, DT, CONFIG);
  assert.ok(trial.traffic.vehicles.length > 0);
  assert.equal(trial.participants.length, 1, 'solo el jugador');
  for (const v of trial.traffic.vehicles) {
    for (const key of ['name', 'isPlayer', 'status', 'progress', 'score', 'carModelId']) assert.equal(key in v, false, `sin ${key}`);
  }
  // El HUD y el minimapa no cambian con el tráfico: solo el jugador.
  const hud = raceHudTexts(trial, CONFIG);
  const layout = buildMinimapLayout(trial, CONFIG.ui.minimap);
  const markers = minimapMarkers(trial, layout.transform);
  assert.equal(markers.length, 1);
  const vehicles = trial.traffic.vehicles;
  trial.traffic.vehicles = [];
  assert.deepEqual(raceHudTexts(trial, CONFIG), hud);
  assert.deepEqual(minimapMarkers(trial, layout.transform), markers);
  trial.traffic.vehicles = vehicles;
  // Los resultados tampoco: solo el estado, el tiempo, los tramos, la distancia y los puntos del jugador.
  for (let i = 0; i < 60 * 200 && trial.timer.outcome === null; i++) stepTimeTrial(trial, { player: NONE }, DT, CONFIG);
  const results = buildTimeTrialResults(trial);
  assert.deepEqual(Object.keys(results).sort(), ['distance', 'outcome', 'score', 'sections', 'totalSections', 'totalTime']);
});

test('en modo Circuito no hay tráfico', () => {
  for (const { id } of CONFIG.tracks.circuits) {
    const race = createRaceFromSetup(CONFIG, { carModelId: 'rayo', trackId: id, laps: 1 }, createSeededRandom(2));
    assert.equal(race.traffic, undefined);
  }
});

function sessionAtGrid(routeId = 'acantilado') {
  const machine = new GameStateMachine();
  const session = new RaceSession(machine, CONFIG, { random: createSeededRandom(6) });
  machine.openSelection();
  session.selectMode(GameMode.CONTRARRELOJ);
  session.confirmSelection();
  session.confirmSelection();
  session.selectRoute(routeId);
  session.confirmSelection();
  session.confirmSelection();
  assert.equal(machine.state, GameState.PARRILLA);
  return { machine, session };
}

test('el tráfico no se mueve antes de la salida y se congela en la pausa; al reanudar sigue sin saltos (RF-073)', () => {
  const { machine, session } = sessionAtGrid();
  const atGrid = structuredClone(session.race.traffic);
  while (machine.state !== GameState.EN_CARRERA) {
    assert.deepEqual(session.race.traffic, atGrid, 'quieto en la parrilla y la cuenta atrás');
    session.step(DT, { player: NONE });
  }
  for (let i = 0; i < 120; i++) session.step(DT, { player: NONE });
  assert.notDeepEqual(session.race.traffic.vehicles, atGrid.vehicles, 'circula tras la salida');
  session.pause();
  const paused = structuredClone(session.race.traffic);
  for (let i = 0; i < 300; i++) session.step(DT, { player: NONE });
  assert.deepEqual(session.race.traffic, paused, 'congelado en la pausa');
  session.resume();
  session.step(DT, { player: NONE });
  for (const v of session.race.traffic.vehicles) {
    const before = paused.vehicles.find((other) => other.id === v.id);
    if (before) assert.ok(v.along - before.along <= TRAFFIC.speed.max * DT + 1e-9, 'sin saltos al reanudar');
  }
});

test('reiniciar o abandonar descarta el tráfico de la partida; la siguiente empieza con uno nuevo (RNF-04)', () => {
  const { machine, session } = sessionAtGrid();
  for (let i = 0; i < 60 * 6; i++) session.step(DT, { player: NONE });
  const first = session.race.traffic;
  session.pause();
  session.restart();
  assert.notEqual(session.race.traffic, first, 'tráfico nuevo al reiniciar');
  assert.ok(session.race.traffic.vehicles.every((v) => v.along >= session.race.track.start.distance + TRAFFIC.startClearance));
  for (let i = 0; i < 60 * 6; i++) session.step(DT, { player: NONE });
  session.pause();
  session.abandon();
  assert.equal(machine.state, GameState.MENU);
  assert.equal(session.race, null, 'sin partida ni tráfico');
});
