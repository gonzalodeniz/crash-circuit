// Choques con el tráfico de la contrarreloj (E9, #157; RF-069, RN-12 parcial, RN-09 parcial, RN-10, RF-038…RF-042,
// CA-14): golpe leve frente a fuerte con las reglas de los circuitos, bloqueo de 3 s de tiempo activo, reloj que
// sigue bajando con el jugador destruido (y se congela en la pausa), reaparición segura con el tramo conservado, fin
// por tiempo agotado estando destruido, y tráfico destruido que se retira y se repone fuera de la vista, nunca en el
// sitio del accidente. Lógica pura, sin navegador (RNF-05). Cómo se ve y cómo suena se comprueba jugando.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config/config.js';
import { carsOverlap } from '../src/logic/carContacts.js';
import { touchesScenery } from '../src/logic/collisions.js';
import { GameMode } from '../src/logic/gameMode.js';
import { GameState, GameStateMachine } from '../src/logic/gameState.js';
import { ImpactSeverity } from '../src/logic/impact.js';
import { ParticipantStatus } from '../src/logic/race.js';
import { ClockPhase } from '../src/logic/raceClock.js';
import { RaceSession } from '../src/logic/raceSession.js';
import { RaceSoundCues, SoundCue } from '../src/logic/raceSoundCues.js';
import { createSeededRandom } from '../src/logic/random.js';
import { routeDefinitions } from '../src/logic/routeCatalog.js';
import { createProtection } from '../src/logic/respawn.js';
import { createTimeTrial, stepTimeTrial } from '../src/logic/timeTrial.js';
import { TimeTrialOutcome } from '../src/logic/timeTrialClock.js';
import { buildRoute, forwardOf, nearestOnCenterline, pointAtDistance, rightOf } from '../src/logic/track.js';
import {
  createTraffic, findBlockage, isHiddenFrom, moveTraffic, refreshTraffic, settleTraffic, stepTraffic,
} from '../src/logic/traffic.js';
import { DT, NONE } from './helpers/accidents.js';

const TRAFFIC = CONFIG.timeTrial.traffic;
const { car } = CONFIG.race;
const RADIUS = Math.hypot(car.length, car.width) / 2;
const GAS = Object.freeze({ ...NONE, accelerate: true });
const COUNTDOWN_STEPS = Math.ceil((CONFIG.race.countdown.steps * CONFIG.race.countdown.stepDuration) / DT) + 1;
const LOCK = CONFIG.destruction.lockDuration;
// Velocidades de acercamiento por detrás (m/s): por debajo y por encima del umbral de colisión.
const LIGHT_CLOSING = (CONFIG.impact.minSpeed + CONFIG.impact.strongSpeed) / 2;
const STRONG_CLOSING = CONFIG.impact.strongSpeed + 8;
const TRAFFIC_SPEED = TRAFFIC.speed.min;
const CENTER_LANE = 2; // en las rutas de 20 m hay cinco carriles; el del centro está en la línea central

/** Contrarreloj ya en marcha, sin tráfico que aparezca solo: las pruebas ponen a mano los coches que necesitan. */
function quietTrial(routeId = 'bahia', seed = 5) {
  const trial = createTimeTrial(CONFIG, 'trueno', routeId, createSeededRandom(seed));
  for (let i = 0; i < COUNTDOWN_STEPS; i++) stepTimeTrial(trial, { player: NONE }, DT, CONFIG);
  assert.equal(trial.clock.phase, ClockPhase.RUNNING);
  trial.traffic.vehicles = [];
  trial.traffic.density = 0;
  return trial;
}

/** Pose a `along` metros de la ruta, `lateral` a la derecha, mirando hacia la meta. */
function poseAt(track, along, lateral = 0) {
  const center = pointAtDistance(track, along);
  const right = rightOf(center.heading);
  return { x: center.x + right.x * lateral, z: center.z + right.z * lateral, heading: center.heading };
}

let nextId = 1000;

/** Coche de tráfico puesto a mano en un carril, a su velocidad de crucero y sin cambiar de carril. */
function addTrafficCar(trial, along, { lane = CENTER_LANE, speed = TRAFFIC_SPEED } = {}) {
  const { traffic, track } = trial;
  const offset = traffic.lanes[lane];
  const vehicle = {
    id: nextId++, along, lane, targetLane: null, offset, lateralSpeed: 0, speed, cruiseSpeed: speed,
    laneChangeIn: 1000, look: 0.3, ...poseAt(track, along, offset),
  };
  traffic.vehicles.push(vehicle);
  return vehicle;
}

/**
 * Lleva al jugador metro a metro desde la salida hasta `along`, como si condujera, para que su progreso y sus
 * tramos sean válidos (checkpoints cruzados en orden).
 */
function driveTo(trial, along) {
  for (let d = trial.track.start.distance; d <= along; d += 1) {
    Object.assign(trial.player, { ...poseAt(trial.track, d), speed: 1, surfaceSample: null });
    stepTimeTrial(trial, { player: NONE }, DT, CONFIG);
  }
}

/** Coloca al jugador `gap` metros por detrás del coche de tráfico, en su carril y acercándose a `closing` m/s. */
function behind(trial, vehicle, closing, gap = car.length + 0.5) {
  const pose = poseAt(trial.track, vehicle.along - gap, vehicle.offset);
  Object.assign(trial.player, { ...pose, speed: vehicle.speed + closing, slideX: 0, slideZ: 0, surfaceSample: null });
}

/** Avanza hasta el primer golpe del jugador (como mucho un segundo) y lo devuelve. */
function untilHit(trial, input = NONE) {
  for (let i = 0; i < 60; i++) {
    stepTimeTrial(trial, { player: input }, DT, CONFIG);
    const hit = trial.hits.find((h) => h.id === trial.player.id);
    if (hit) return hit;
  }
  return null;
}

/** El coche está libre de los demás coches (con la holgura de la reaparición) y del escenario. */
function assertClear(trial, pose) {
  const room = { length: car.length + CONFIG.respawn.clearance, width: car.width + CONFIG.respawn.clearance };
  for (const other of [...trial.traffic.vehicles, ...trial.traffic.wrecks]) {
    assert.ok(!carsOverlap(pose, other, room), `sin solaparse con el tráfico (${other.id})`);
  }
  assert.ok(!touchesScenery(pose, room, trial.scenery), 'sin tocar el escenario');
}

// ---------------------------------------------------------------------------------------------------------
// Golpe leve frente a fuerte (RF-069, RF-034…RF-036).

test('un toque leve con el tráfico frena y daña al jugador sin destruirlo; el tráfico sigue circulando', () => {
  const trial = quietTrial();
  const vehicle = addTrafficCar(trial, 600);
  behind(trial, vehicle, LIGHT_CLOSING);
  const before = trial.player.speed;
  const hit = untilHit(trial);
  assert.ok(hit, 'el choque se anota');
  assert.equal(hit.severity, ImpactSeverity.LIGHT);
  assert.equal(hit.destroyed, false);
  const { player, traffic } = trial;
  assert.equal(player.status, ParticipantStatus.EN_CARRERA, 'no se destruye');
  assert.ok(player.speed < before, 'el golpe lo frena');
  assert.ok(player.damage.level > 0 && player.damage.worst === ImpactSeverity.LIGHT, 'con daño leve');
  assert.equal(player.score.accidents, 0, 'no es un accidente grave');
  assert.deepEqual(traffic.vehicles, [vehicle], 'el coche de tráfico sigue en la calzada');
  assert.equal(traffic.wrecks.length, 0);
  assert.ok(vehicle.speed > TRAFFIC_SPEED, 'al coche de tráfico le afecta el golpe: lo empuja');
  assert.ok(!carsOverlap(player, vehicle, car), 'sin atravesarse');
  assert.ok(trial.trafficHits.every((h) => h.severity === ImpactSeverity.LIGHT && !h.destroyed));
});

test('un impacto por encima del umbral configurado destruye al jugador y al coche de tráfico, como en los circuitos', () => {
  const trial = quietTrial();
  const vehicle = addTrafficCar(trial, 600);
  behind(trial, vehicle, STRONG_CLOSING);
  const hit = untilHit(trial, GAS);
  assert.ok(hit);
  assert.ok(hit.speed >= CONFIG.impact.strongSpeed, 'por encima del umbral de `impact.strongSpeed`');
  assert.equal(hit.severity, ImpactSeverity.STRONG);
  assert.equal(hit.destroyed, true);
  const { player, traffic } = trial;
  assert.equal(player.status, ParticipantStatus.DESTRUIDO);
  assert.ok(player.wreck && player.wreck.timeLeft === LOCK, 'con el bloqueo de `destruction.lockDuration`');
  assert.equal(player.damage.worst, ImpactSeverity.STRONG, 'el mismo daño visual que en los circuitos');
  assert.equal(player.speed, 0, 'parado donde ha chocado');
  assert.equal(player.score.accidents, 1, 'cuenta como accidente grave (una vez)');
  // El coche de tráfico también se destruye: deja de circular y quedan sus restos donde ha chocado.
  assert.equal(traffic.vehicles.length, 0);
  assert.equal(traffic.wrecks.length, 1);
  const [wreck] = traffic.wrecks;
  assert.equal(wreck.id, vehicle.id);
  assert.ok(Math.hypot(wreck.x - player.x, wreck.z - player.z) < car.length + 1, 'en el sitio del accidente');
  assert.equal(wreck.wreck.timeLeft, LOCK, 'con el temporizador de su efecto de destrucción');
  assert.deepEqual(trial.trafficHits.map((h) => [h.id, h.severity, h.destroyed]), [[`traffic-${vehicle.id}`, ImpactSeverity.STRONG, true]]);
});

test('el umbral es el de la configuración: el mismo golpe es leve o fuerte según `impact.strongSpeed`', () => {
  const closing = CONFIG.impact.strongSpeed + 4;
  const outcome = (strongSpeed) => {
    const config = { ...CONFIG, impact: { ...CONFIG.impact, strongSpeed } };
    const trial = quietTrial();
    const vehicle = addTrafficCar(trial, 600);
    behind(trial, vehicle, closing);
    for (let i = 0; i < 60 && trial.hits.length === 0; i++) stepTimeTrial(trial, { player: NONE }, DT, config);
    return { player: trial.player.status, wrecks: trial.traffic.wrecks.length };
  };
  assert.deepEqual(outcome(CONFIG.impact.strongSpeed), { player: ParticipantStatus.DESTRUIDO, wrecks: 1 });
  assert.deepEqual(outcome(closing + 10), { player: ParticipantStatus.EN_CARRERA, wrecks: 0 });
});

test('los golpes y la destrucción del tráfico suenan como en los circuitos: golpe y explosiones', () => {
  const trial = quietTrial();
  const vehicle = addTrafficCar(trial, 600);
  const cues = new RaceSoundCues(CONFIG);
  cues.update(GameState.EN_CARRERA, trial);
  behind(trial, vehicle, STRONG_CLOSING);
  let events = [];
  for (let i = 0; i < 60 && events.length === 0; i++) {
    stepTimeTrial(trial, { player: NONE }, DT, CONFIG);
    events = cues.update(GameState.EN_CARRERA, trial).events.filter((e) => e.type === SoundCue.HIT || e.type === SoundCue.EXPLOSION);
  }
  const explosions = events.filter((e) => e.type === SoundCue.EXPLOSION);
  assert.equal(explosions.length, 2, 'la del jugador y la del coche de tráfico');
  assert.ok(explosions.every((e) => e.distance < car.length + 1), 'junto al jugador');
  const hits = events.filter((e) => e.type === SoundCue.HIT);
  assert.equal(hits.length, 1, 'los dos golpes juntos suenan como uno');
  assert.equal(hits[0].severity, ImpactSeverity.STRONG);
});

// ---------------------------------------------------------------------------------------------------------
// Puntos (RN-10).

test('golpear o destruir tráfico no da ni quita puntos; solo la destrucción del jugador penaliza', () => {
  // Golpe leve: los puntos no cambian.
  const light = quietTrial();
  const scoreBefore = light.player.score;
  const trialScoreBefore = light.score;
  behind(light, addTrafficCar(light, 600), LIGHT_CLOSING);
  assert.ok(untilHit(light));
  for (let i = 0; i < 30; i++) stepTimeTrial(light, { player: NONE }, DT, CONFIG);
  assert.deepEqual(light.player.score, scoreBefore);
  assert.deepEqual(light.score, trialScoreBefore, 'los puntos de la contrarreloj tampoco (RN-10, #158)');

  // Destruir un coche de tráfico sin destruirse (jugador protegido tras reaparecer): tampoco.
  const shielded = quietTrial();
  const target = addTrafficCar(shielded, 600);
  behind(shielded, target, STRONG_CLOSING);
  shielded.player.protection = createProtection(CONFIG.respawn);
  const before = shielded.player.score;
  untilHit(shielded);
  assert.equal(shielded.traffic.wrecks.length, 1, 'el coche de tráfico queda destruido');
  assert.equal(shielded.player.status, ParticipantStatus.EN_CARRERA, 'el jugador protegido, no');
  assert.deepEqual(shielded.player.score, before, 'sin puntos ni penalización');
  assert.equal(shielded.score.points, 0, 'la contrarreloj sigue a cero');

  // Destruirse contra el tráfico sí es un accidente grave: resta la penalización de `timeTrial.scoring` una vez.
  const crashed = quietTrial();
  behind(crashed, addTrafficCar(crashed, 600), STRONG_CLOSING);
  untilHit(crashed, GAS);
  for (let i = 0; i < 30; i++) stepTimeTrial(crashed, { player: NONE }, DT, CONFIG);
  assert.equal(crashed.score.accidents, 1);
  assert.equal(crashed.score.points, -CONFIG.timeTrial.scoring.accidentPenalty);
  assert.ok(shielded.player.protection, 'la protección sigue (RF-042)');
});

// ---------------------------------------------------------------------------------------------------------
// Bloqueo, reloj y reaparición (RF-038…RF-042, RN-04, RN-09, CA-14).

test('CA-14: tras un impacto fuerte con el tráfico, el reloj baja durante los 3 s y el jugador reaparece con su tramo', () => {
  const trial = quietTrial();
  const target = trial.track.checkpoints[0].distance + 60;
  driveTo(trial, target);
  assert.equal(trial.player.progress.checkpointIndex, 1, 'ha cruzado el primer checkpoint');
  assert.equal(trial.timer.checkpoints, 1, 'un tramo completado');
  const vehicle = addTrafficCar(trial, target + 30);
  behind(trial, vehicle, STRONG_CLOSING);
  untilHit(trial);
  const { player } = trial;
  assert.equal(player.status, ParticipantStatus.DESTRUIDO);
  const saved = { progress: player.progress, timer: trial.timer, score: player.score };

  // No conduce durante 3 s de tiempo activo, aunque pise el acelerador, y el reloj baja todo ese tiempo.
  const lockSteps = Math.round(LOCK / DT);
  const position = { x: player.x, z: player.z };
  for (let i = 0; i < lockSteps - 2; i++) {
    stepTimeTrial(trial, { player: GAS }, DT, CONFIG);
    assert.equal(player.status, ParticipantStatus.DESTRUIDO, 'bloqueado hasta los 3 s');
    assert.deepEqual({ x: player.x, z: player.z }, position, 'sin moverse');
  }
  let steps = lockSteps - 2;
  while (player.status === ParticipantStatus.DESTRUIDO && steps < lockSteps + 10) {
    stepTimeTrial(trial, { player: NONE }, DT, CONFIG);
    steps += 1;
  }
  assert.equal(player.status, ParticipantStatus.EN_CARRERA, 'reaparece');
  assert.ok(Math.abs(steps * DT - LOCK) <= 2 * DT, 'a los 3 s de tiempo activo');
  assert.ok(Math.abs(saved.timer.remaining - trial.timer.remaining - steps * DT) < 1e-6, 'el reloj ha bajado todo el bloqueo');
  assert.ok(Math.abs(trial.timer.elapsed - saved.timer.elapsed - steps * DT) < 1e-6, 'el tiempo total sigue, sin reiniciarse');

  // Conserva checkpoints, tramos, distancia válida y penalizaciones; no suma tiempo ni tramos por reaparecer.
  assert.equal(player.progress.checkpointIndex, saved.progress.checkpointIndex);
  assert.equal(player.progress.lapDistance, saved.progress.lapDistance);
  assert.equal(trial.timer.checkpoints, saved.timer.checkpoints);
  assert.deepEqual(player.score, saved.score);

  // En un lugar seguro de la ruta: sobre la calzada, sin adelantarse, bien orientado, libre y protegido.
  const { along, distance } = nearestOnCenterline(trial.track, player.x, player.z);
  assert.ok(distance <= trial.track.width / 2, 'sobre la calzada');
  assert.ok(along <= saved.progress.lapDistance + 0.01, 'no reaparece por delante');
  const road = pointAtDistance(trial.track, along);
  assert.ok(Math.abs(Math.atan2(Math.sin(player.heading - road.heading), Math.cos(player.heading - road.heading))) < 0.2, 'mirando hacia la meta');
  assertClear(trial, player);
  assert.equal(player.protection?.timeLeft, CONFIG.respawn.protectionDuration, 'con la protección configurada');
  assert.equal(player.damage.level, 0, 'coche nuevo');
});

test('la reaparición esquiva el tráfico y sus restos: no aparece encima de ningún coche ni delante de uno que llega', () => {
  const trial = quietTrial();
  const vehicle = addTrafficCar(trial, 800);
  behind(trial, vehicle, STRONG_CLOSING);
  untilHit(trial);
  assert.equal(trial.player.status, ParticipantStatus.DESTRUIDO);
  assert.equal(trial.traffic.wrecks.length, 1);
  // Coches parados ocupando el sitio preferido, en todos los carriles menos uno, y otro que llega por detrás.
  const at = trial.player.progress.lapDistance;
  for (const lane of [0, 1, 3, 4]) addTrafficCar(trial, at, { lane, speed: 0 });
  const incoming = addTrafficCar(trial, at - 30, { lane: CENTER_LANE, speed: TRAFFIC.speed.max });
  while (trial.player.status === ParticipantStatus.DESTRUIDO) {
    stepTimeTrial(trial, { player: NONE }, DT, CONFIG);
    // El que llega se detiene antes de alcanzar los restos para no cambiar el escenario de la prueba.
    incoming.cruiseSpeed = 0;
  }
  assertClear(trial, trial.player);
});

test('el reloj y el bloqueo se congelan si se pausa con el jugador destruido; al reanudar siguen sin saltos (RF-073)', () => {
  const machine = new GameStateMachine();
  const session = new RaceSession(machine, CONFIG, { random: createSeededRandom(4) });
  machine.openSelection();
  session.selectMode(GameMode.CONTRARRELOJ);
  session.confirmSelection();
  session.confirmSelection();
  session.selectRoute('bahia');
  session.confirmSelection();
  session.confirmSelection();
  for (let i = 0; i < COUNTDOWN_STEPS * 2 && machine.state !== GameState.EN_CARRERA; i++) session.step(DT, { player: NONE });
  const trial = session.race;
  trial.traffic.vehicles = [];
  trial.traffic.density = 0;
  const vehicle = addTrafficCar(trial, 600);
  behind(trial, vehicle, STRONG_CLOSING);
  for (let i = 0; i < 60 && trial.player.status !== ParticipantStatus.DESTRUIDO; i++) session.step(DT, { player: NONE });
  assert.equal(trial.player.status, ParticipantStatus.DESTRUIDO);
  for (let i = 0; i < 30; i++) session.step(DT, { player: NONE });

  assert.ok(session.pause());
  const frozen = { timer: trial.timer, wreck: trial.player.wreck, trafficWreck: trial.traffic.wrecks[0].wreck };
  for (let i = 0; i < 600; i++) session.step(DT, { player: GAS });
  assert.equal(trial.timer, frozen.timer, 'el tiempo restante no baja en la pausa');
  assert.equal(trial.player.wreck, frozen.wreck, 'el bloqueo tampoco avanza');
  assert.equal(trial.traffic.wrecks[0].wreck, frozen.trafficWreck, 'ni el efecto de los restos');
  assert.equal(trial.player.status, ParticipantStatus.DESTRUIDO);

  assert.ok(session.resume());
  session.step(DT, { player: NONE });
  assert.ok(Math.abs(frozen.timer.remaining - trial.timer.remaining - DT) < 1e-9, 'sigue sin saltos');
  assert.ok(Math.abs(frozen.wreck.timeLeft - trial.player.wreck.timeLeft - DT) < 1e-9);
});

test('si el reloj llega a cero con el jugador destruido, la partida termina con «Tiempo agotado»', () => {
  const trial = quietTrial();
  const vehicle = addTrafficCar(trial, 600);
  behind(trial, vehicle, STRONG_CLOSING);
  untilHit(trial);
  assert.equal(trial.player.status, ParticipantStatus.DESTRUIDO);
  trial.timer = { ...trial.timer, remaining: LOCK / 2 };
  let finished = 0;
  for (let i = 0; i < Math.round(LOCK / DT) && !trial.player.finished; i++) {
    finished += stepTimeTrial(trial, { player: GAS }, DT, CONFIG).finished.length;
  }
  assert.equal(finished, 1, 'termina una sola vez');
  assert.equal(trial.timer.outcome, TimeTrialOutcome.TIME_UP);
  assert.equal(trial.timer.remaining, 0);
  assert.equal(trial.player.status, ParticipantStatus.DESTRUIDO, 'aún destruido al acabarse el tiempo');
  assert.equal(trial.player.finishTime, trial.timer.elapsed);
});

// ---------------------------------------------------------------------------------------------------------
// Tráfico destruido: se retira y se repone fuera de la vista (RN-12).

/** Viewer (jugador) a `along` metros de la ruta, por el centro y mirando hacia la meta. */
function viewerAt(route, along) {
  return { ...poseAt(route, along), progress: { lapPosition: along } };
}

/** Destruye el coche `index` del tráfico con un golpe fuerte en este paso (estado de choque hecho a mano). */
function destroyVehicle(traffic, route, index, dt = DT) {
  const moves = moveTraffic(traffic, route, dt, CONFIG);
  const states = moves.map(({ next }, i) => (i === index ? { ...next, speed: 0, impactSpeed: CONFIG.impact.strongSpeed + 1 } : next));
  return { hits: settleTraffic(traffic, route, moves, states, CONFIG), vehicle: moves[index].vehicle };
}

test('un coche de tráfico destruido se retira solo fuera de la vista y lo sustituye otro lejos del accidente', () => {
  const route = buildRoute(routeDefinitions(CONFIG).find((r) => r.id === 'cumbre'));
  const traffic = createTraffic(route, CONFIG, createSeededRandom(9));
  let along = route.start.distance + 200;
  for (let i = 0; i < 5 / DT; i++) stepTraffic(traffic, route, viewerAt(route, along += 0), DT, CONFIG);
  // El coche más cercano por delante del jugador, a la vista.
  const viewer = viewerAt(route, along);
  const index = traffic.vehicles.findIndex((v) => v.along > along + 20 && !isHiddenFrom(viewer, v, RADIUS, CONFIG));
  assert.ok(index >= 0, 'hay un coche de tráfico a la vista');
  const count = traffic.vehicles.length;
  const { hits, vehicle } = destroyVehicle(traffic, route, index);
  assert.deepEqual(hits.map((h) => h.destroyed), [true]);
  assert.equal(traffic.vehicles.length, count - 1, 'deja de circular');
  const [wreck] = traffic.wrecks;
  assert.equal(wreck.id, vehicle.id);

  // Mientras el jugador lo ve, los restos se quedan; los repuestos aparecen fuera de su vista y lejos del accidente.
  let refilled = false;
  for (let i = 0; i < 3 / DT; i++) {
    const { added, cleared } = refreshTraffic(traffic, route, viewer, DT, CONFIG);
    assert.deepEqual(cleared, [], 'los restos no desaparecen a la vista');
    for (const v of added) {
      refilled = true;
      assert.ok(isHiddenFrom(viewer, v, RADIUS, CONFIG), 'aparece fuera de la vista');
      assert.ok(Math.abs(v.along - wreck.along) >= TRAFFIC.wreckClearance, 'nunca en el sitio del accidente');
      assert.notEqual(v.id, vehicle.id, 'es otro coche');
    }
  }
  assert.ok(refilled, 'se repone la densidad');
  assert.ok(traffic.vehicles.every((v) => v.id !== vehicle.id), 'el destruido no vuelve');
  assert.ok(traffic.vehicles.length + traffic.wrecks.length <= traffic.capacity, 'dentro de la reserva');

  // Cuando el jugador deja de verlos (ya lo ha pasado), se retiran.
  const past = viewerAt(route, wreck.along + 60);
  assert.ok(isHiddenFrom(past, wreck, RADIUS, CONFIG));
  const { cleared } = refreshTraffic(traffic, route, past, DT, CONFIG);
  assert.deepEqual(cleared.map((w) => w.id), [vehicle.id]);
  assert.equal(traffic.wrecks.length, 0);
});

test('los restos del tráfico no son sólidos ni se mueven, y el tráfico no los ve', () => {
  const trial = quietTrial();
  const vehicle = addTrafficCar(trial, 600);
  behind(trial, vehicle, STRONG_CLOSING);
  trial.player.protection = createProtection(CONFIG.respawn); // sin destruirse, para seguir conduciendo
  untilHit(trial);
  const [wreck] = trial.traffic.wrecks;
  const resting = { x: wreck.x, z: wreck.z, heading: wreck.heading };
  // El jugador vuelve atrás y pasa por encima de los restos sin chocar.
  behind(trial, wreck, 15, 15);
  trial.player.protection = null;
  let crossed = false;
  for (let i = 0; i < 90; i++) {
    stepTimeTrial(trial, { player: GAS }, DT, CONFIG);
    assert.deepEqual(trial.hits, [], 'sin golpes contra los restos');
    crossed ||= carsOverlap(trial.player, wreck, car);
  }
  assert.ok(crossed, 'los ha atravesado');
  assert.deepEqual({ x: wreck.x, z: wreck.z, heading: wreck.heading }, resting, 'quietos');
  // Un coche de tráfico del mismo carril tampoco frena por ellos (el jugador se aparta).
  Object.assign(trial.player, { ...poseAt(trial.track, wreck.along - 300), speed: 0, surfaceSample: null });
  const follower = addTrafficCar(trial, wreck.along - 20);
  const start = follower.along;
  for (let i = 0; i < 3 / DT; i++) stepTimeTrial(trial, { player: NONE }, DT, CONFIG);
  assert.ok(follower.along > start + 30, 'pasa por donde están los restos');
});

test('tras un golpe leve, el coche de tráfico vuelve a su carril y a su velocidad de crucero', () => {
  const trial = quietTrial();
  const vehicle = addTrafficCar(trial, 600, { speed: 18 });
  // Golpe de costado: el jugador entra en diagonal desde el carril de la izquierda.
  const pose = poseAt(trial.track, vehicle.along - 2, vehicle.offset - car.width - 0.6);
  Object.assign(trial.player, { ...pose, heading: pose.heading - 0.5, speed: 24, slideX: 0, slideZ: 0, surfaceSample: null });
  let touched = false;
  for (let i = 0; i < 30; i++) {
    stepTimeTrial(trial, { player: NONE }, DT, CONFIG);
    touched ||= trial.trafficHits.length > 0;
  }
  assert.ok(touched, 'el coche de tráfico recibe el golpe');
  assert.equal(trial.traffic.wrecks.length, 0, 'leve: no se destruye');
  assert.notEqual(vehicle.offset, trial.traffic.lanes[CENTER_LANE], 'el golpe lo saca de su carril');
  // El jugador se aparta y el coche de tráfico se recompone.
  Object.assign(trial.player, { ...poseAt(trial.track, vehicle.along - 200), speed: 0, surfaceSample: null });
  for (let i = 0; i < 10 / DT; i++) stepTimeTrial(trial, { player: NONE }, DT, CONFIG);
  assert.equal(vehicle.lane, CENTER_LANE);
  assert.equal(vehicle.offset, trial.traffic.lanes[CENTER_LANE], 'de vuelta en el centro de su carril');
  assert.ok(Math.abs(vehicle.speed - vehicle.cruiseSpeed) < 1e-6, 'a su velocidad de crucero');
  const road = pointAtDistance(trial.track, vehicle.along);
  assert.ok(Math.abs(forwardOf(vehicle.heading).x * forwardOf(road.heading).x + forwardOf(vehicle.heading).z * forwardOf(road.heading).z - 1) < 1e-3, 'mirando hacia la meta');
});

test('si un golpe deja coches de tráfico a la par cerrando la calzada, no se quedan atascados: se separan (RN-12)', () => {
  const route = buildRoute(routeDefinitions(CONFIG).find((r) => r.id === 'bahia'));
  const traffic = createTraffic(route, CONFIG, createSeededRandom(2));
  traffic.density = 0;
  const along = 800;
  traffic.vehicles = traffic.lanes.map((offset, lane) => ({
    id: lane + 1, along: along + lane * 3, lane, targetLane: null, offset, lateralSpeed: 0, speed: 14 + lane * 2,
    cruiseSpeed: 14 + lane * 2, laneChangeIn: 1000, look: 0, ...poseAt(route, along + lane * 3, offset),
  }));
  assert.notEqual(findBlockage(traffic.vehicles, traffic.lanes.length, TRAFFIC.passSpan), null, 'empiezan cerrando la calzada');
  const start = traffic.vehicles.map((v) => v.along);
  for (let i = 0; i < 10 / DT; i++) stepTraffic(traffic, route, viewerAt(route, along - 100), DT, CONFIG);
  traffic.vehicles.forEach((v, i) => assert.ok(v.along > start[i] + 50, `el coche ${v.id} avanza`));
  assert.equal(findBlockage(traffic.vehicles, traffic.lanes.length, TRAFFIC.passSpan), null, 'y la calzada vuelve a quedar abierta');
});

test('el tráfico es sólido en las cuatro rutas: el coche del jugador no lo atraviesa a ninguna velocidad', () => {
  for (const { id } of CONFIG.timeTrial.routes) {
    for (const closing of [LIGHT_CLOSING, STRONG_CLOSING, CONFIG.carPerformance.maxSpeed - TRAFFIC_SPEED]) {
      const trial = quietTrial(id);
      const vehicle = addTrafficCar(trial, 700);
      behind(trial, vehicle, closing, car.length + 3);
      for (let i = 0; i < 60; i++) {
        stepTimeTrial(trial, { player: GAS }, DT, CONFIG);
        for (const other of trial.traffic.vehicles) assert.ok(!carsOverlap(trial.player, other, car), `${id} a ${closing} m/s`);
      }
      assert.ok(trial.hits.length > 0 || trial.player.damage.level > 0, `${id}: ha chocado`);
    }
  }
});
