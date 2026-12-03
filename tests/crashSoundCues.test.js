// Derrapes, golpes y explosiones que avisa la lógica (RF-059, RNF-05), sin sonido ni renderizado: un inicio y
// un fin por derrape, golpes leves y fuertes con intensidad distinta, una sola explosión por accidente,
// distancia al jugador y nada en pausa.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config/config.js';
import { createCarState } from '../src/logic/driving.js';
import { GameState, GameStateMachine } from '../src/logic/gameState.js';
import { ImpactSeverity } from '../src/logic/impact.js';
import { ParticipantStatus } from '../src/logic/race.js';
import { RaceSession } from '../src/logic/raceSession.js';
import { RaceSoundCues, SoundCue } from '../src/logic/raceSoundCues.js';
import { createSeededRandom } from '../src/logic/random.js';
import { forwardOf } from '../src/logic/track.js';
import { DT, LOCK_STEPS, NONE, openRace, place, rockAhead, step } from './helpers/accidents.js';

const { audio: AUDIO, impact: IMPACT } = CONFIG;
const LEFT = Object.freeze({ ...NONE, accelerate: true, left: true });
const STRAIGHT = Object.freeze({ ...NONE, accelerate: true });
const SKID_TYPES = [SoundCue.SKID_START, SoundCue.SKID_END];

/** Carrera con la salida dada, los rivales aparcados lejos y, salvo que se pida, sin nada contra lo que chocar. */
function scene({ obstacles = false, config = CONFIG } = {}) {
  const race = openRace('llanura', config);
  if (!obstacles) race.scenery = { bounds: { minX: -5000, maxX: 5000, minZ: -5000, maxZ: 5000 }, obstacles: [] };
  const cues = new RaceSoundCues(config);
  cues.update(GameState.EN_CARRERA, race); // consume el aviso de salida
  // Como el bucle del juego: un paso de la carrera y después lo que debe sonar.
  const run = (count, inputs = {}) => {
    const events = [];
    for (let i = 0; i < count; i++) {
      step(race, inputs, config);
      events.push(...cues.update(GameState.EN_CARRERA, race).events);
    }
    return events;
  };
  return { race, cues, run, player: race.player };
}

const types = (events) => events.map((event) => event.type);
const ofType = (events, type) => events.filter((event) => event.type === type);

test('un derrape emite un solo aviso de inicio y otro de fin, no uno por paso (RF-059)', () => {
  const { race, run, player } = scene();
  place(race, player, 5, { speed: 42 });
  assert.deepEqual(types(run(30, { player: STRAIGHT })), [], 'en recta no derrapa');
  assert.deepEqual(types(run(60, { player: LEFT })), [SoundCue.SKID_START]);
  assert.deepEqual(types(run(60, { player: STRAIGHT })), [SoundCue.SKID_END]);
});

test('girar despacio o apenas no derrapa; deslizarse de costado tras un golpe, sí (umbrales de la configuración)', () => {
  const slow = scene();
  place(slow.race, slow.player, 5, { speed: AUDIO.skid.minSpeed * 0.5 });
  assert.deepEqual(slow.run(60, { player: { ...NONE, left: true } }), []);

  const tap = scene();
  place(tap.race, tap.player, 5, { speed: 42 });
  const short = Math.floor((AUDIO.skid.minSteer / CONFIG.carPerformance.steerResponse) / DT) - 1;
  assert.deepEqual(tap.run(short, { player: LEFT }), [], 'un toque no llega al umbral de dirección');

  const sliding = scene();
  place(sliding.race, sliding.player, 5);
  sliding.player.slideX = AUDIO.skid.minSlide * 1.5;
  assert.deepEqual(types(sliding.run(120)), SKID_TYPES);

  const demanding = { ...CONFIG, audio: { ...AUDIO, skid: { ...AUDIO.skid, minSpeed: 100 } } };
  const other = scene({ config: demanding });
  place(other.race, other.player, 5, { speed: 42 });
  assert.deepEqual(other.run(60, { player: LEFT }), []);
});

test('rondando el umbral, el derrape no se corta y vuelve en cada paso', () => {
  const { cues, race, player } = scene();
  const heard = [];
  player.speed = AUDIO.skid.minSpeed;
  for (let i = 0; i < 40; i++) {
    player.steer = i % 2 === 0 ? AUDIO.skid.minSteer : AUDIO.skid.minSteer * (AUDIO.skid.releaseRatio + 0.01);
    heard.push(...cues.update(GameState.EN_CARRERA, race).events);
  }
  assert.deepEqual(types(heard), [SoundCue.SKID_START]);
});

test('destruirse derrapando termina el derrape; los derrapes de los rivales no suenan', () => {
  const { race, run, cues, player } = scene();
  place(race, player, 5, { speed: 42 });
  assert.deepEqual(types(run(30, { player: LEFT })), [SoundCue.SKID_START]);
  rockAhead(race, player);
  const crash = run(2, { player: LEFT });
  assert.equal(player.status, ParticipantStatus.DESTRUIDO);
  assert.equal(ofType(crash, SoundCue.SKID_END).length, 1);

  const rival = race.participants.find((participant) => !participant.isPlayer);
  Object.assign(rival, { speed: 42, steer: 1, slideX: 20 });
  assert.deepEqual(cues.update(GameState.EN_CARRERA, race).events.filter((event) => SKID_TYPES.includes(event.type)), []);
});

/** Estrella el coche del jugador contra una roca a `speed` m/s y devuelve lo que se avisa. */
function crashAt(speed) {
  const current = scene({ obstacles: true });
  place(current.race, current.player, 5, { speed });
  rockAhead(current.race, current.player);
  return { ...current, events: current.run(3) };
}

test('un golpe leve y uno fuerte emiten avisos con intensidad distinta (RF-059)', () => {
  const [soft] = ofType(crashAt(6).events, SoundCue.HIT);
  const [harder] = ofType(crashAt(14).events, SoundCue.HIT);
  const [strong] = ofType(crashAt(30).events, SoundCue.HIT);
  assert.equal(soft.severity, ImpactSeverity.LIGHT);
  assert.equal(harder.severity, ImpactSeverity.LIGHT);
  assert.equal(strong.severity, ImpactSeverity.STRONG);
  assert.ok(soft.intensity > 0 && soft.intensity < harder.intensity && harder.intensity < strong.intensity);
  assert.equal(strong.intensity, 1);
  assert.equal(soft.distance, 0, 'el golpe del jugador suena donde está él');
});

test('una destrucción emite una única explosión aunque el accidente dure varios pasos', () => {
  const { events, run, player } = crashAt(30);
  assert.equal(ofType(events, SoundCue.EXPLOSION).length, 1);
  // Todo el bloqueo y la reaparición: nada más suena.
  assert.deepEqual(run(LOCK_STEPS + 30), []);
  assert.equal(player.status, ParticipantStatus.EN_CARRERA);
});

test('un roce que no llega a golpe no suena, y un golpe leve no destruye ni explota', () => {
  assert.deepEqual(crashAt(IMPACT.minSpeed * 0.5).events, []);
  const { events, player } = crashAt(10);
  assert.equal(ofType(events, SoundCue.EXPLOSION).length, 0);
  assert.equal(player.status, ParticipantStatus.EN_CARRERA);
});

test('el límite del circuito también suena al golpearlo', () => {
  const { race, run, player } = scene();
  place(race, player, 5, { speed: 12 });
  const forward = forwardOf(player.heading);
  const wall = { minX: -5000, maxX: 5000, minZ: -5000, maxZ: 5000 };
  const reach = CONFIG.race.car.length / 2 + 0.05;
  if (Math.abs(forward.x) > Math.abs(forward.z)) wall[forward.x > 0 ? 'maxX' : 'minX'] = player.x + Math.sign(forward.x) * reach;
  else wall[forward.z > 0 ? 'maxZ' : 'minZ'] = player.z + Math.sign(forward.z) * reach;
  race.scenery = { bounds: wall, obstacles: [] };
  assert.equal(ofType(run(3), SoundCue.HIT).length, 1);
});

/** Un rival lanzado contra el jugador parado, por detrás. */
function rearEnd(speed) {
  const current = scene();
  const rival = current.race.participants.find((participant) => !participant.isPlayer);
  place(current.race, current.player, 30);
  place(current.race, rival, 30 - CONFIG.race.car.length - 0.1, { speed });
  return { ...current, rival, events: current.run(3, { [rival.id]: NONE }) };
}

test('un choque entre dos coches suena una sola vez, aunque lo reciban los dos', () => {
  const { events } = rearEnd(12);
  assert.equal(ofType(events, SoundCue.HIT).length, 1);
  assert.equal(events[0].distance, 0);
});

test('un choque fuerte entre dos coches: un golpe y una explosión por cada coche destruido', () => {
  const { events, run, player, rival } = rearEnd(40);
  assert.equal(player.status, ParticipantStatus.DESTRUIDO);
  assert.equal(rival.status, ParticipantStatus.DESTRUIDO);
  assert.equal(ofType(events, SoundCue.HIT).length, 1);
  assert.equal(ofType(events, SoundCue.EXPLOSION).length, 2);
  assert.deepEqual(run(60), []);
});

test('un coche protegido que recibe un golpe fuerte suena como golpe leve y sin explosión (RF-042)', () => {
  const { race, run, player } = scene({ obstacles: true });
  place(race, player, 5, { speed: 30 });
  player.protection = { timeLeft: 2 };
  rockAhead(race, player);
  const events = run(2);
  assert.equal(events[0].severity, ImpactSeverity.LIGHT);
  assert.equal(ofType(events, SoundCue.EXPLOSION).length, 0);
});

test('los golpes y explosiones de los rivales llevan su distancia al coche del jugador', () => {
  for (const distance of [20, 90]) {
    const { race, run, player } = scene({ obstacles: true });
    const rival = race.participants.find((participant) => !participant.isPlayer);
    place(race, rival, 5, { speed: 30 });
    Object.assign(player, createCarState({ x: rival.x + distance, z: rival.z, heading: 0 }));
    rockAhead(race, rival);
    const events = run(2);
    assert.deepEqual(types(events), [SoundCue.HIT, SoundCue.EXPLOSION]);
    for (const event of events) assert.ok(Math.abs(event.distance - distance) < 1.5, `${event.distance} ~ ${distance}`);
  }
});

test('un coche que roza sin parar no vuelve a sonar hasta pasado el margen de la configuración', () => {
  const { race, cues, player } = scene();
  const times = [];
  for (let i = 0; i < 60; i++) {
    race.clock = { ...race.clock, raceTime: i * DT };
    race.hits = [{ id: player.id, speed: 6, severity: ImpactSeverity.LIGHT, destroyed: false }];
    if (cues.update(GameState.EN_CARRERA, race).events.length > 0) times.push(i * DT);
  }
  assert.ok(times.length > 1);
  times.slice(1).forEach((time, i) => assert.ok(time - times[i] >= AUDIO.hit.cooldown - 1e-9));
});

test('en pausa no se emiten avisos y al reanudar no vuelven los de antes (RF-026)', () => {
  const machine = new GameStateMachine();
  const session = new RaceSession(machine, CONFIG, { random: createSeededRandom(11) });
  const cues = new RaceSoundCues(CONFIG);
  machine.openSelection();
  machine.startRace();
  const frame = (dt = DT) => {
    session.step(dt, { player: NONE });
    return cues.update(machine.state, session.race);
  };
  while (machine.state !== GameState.EN_CARRERA) frame();
  const { race } = session;
  rockAhead(race, race.player);
  race.player.speed = 30;
  assert.equal(ofType(frame().events, SoundCue.EXPLOSION).length, 1);

  session.pause();
  for (let i = 0; i < 200; i++) assert.deepEqual(frame().events, []);
  session.resume();
  // El primer fotograma tras reanudar no avanza (como en `main.js`).
  assert.deepEqual(frame(0).events, []);
  assert.equal(ofType(frame().events, SoundCue.EXPLOSION).length, 0);
});

test('la carrera solo guarda los golpes del último paso', () => {
  const { race } = crashAt(30);
  assert.deepEqual(race.hits, []);
});
