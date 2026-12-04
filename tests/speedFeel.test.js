// Sensación de velocidad de la cámara (E9, #162 y #179; RF-075, RN-07, RNF-05): el campo de visión se abre con la
// velocidad entre un mínimo y un máximo configurables, con transición suave e igual a cualquier FPS; la vibración solo
// aparece a alta velocidad, es pequeña, lenta (balanceo, no temblor), no gira la imagen, es igual a cualquier FPS y se
// congela en la pausa; y nada de esto cambia la partida. Sin navegador. Que se note la velocidad sin marear se
// comprueba jugando.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config/config.js';
import { computeChaseCamera } from '../src/logic/chaseCamera.js';
import { GameMode } from '../src/logic/gameMode.js';
import { GameState } from '../src/logic/gameState.js';
import { createSeededRandom } from '../src/logic/random.js';
import { stepRace } from '../src/logic/race.js';
import { createRaceFromSetup } from '../src/logic/raceSetup.js';
import { rightOf } from '../src/logic/track.js';
import { createSpeedFeel, shakeOffset, shakeStrength, speedFov } from '../src/render/speedFeel.js';
import { DT, NONE } from './helpers/accidents.js';
import { openGame } from './helpers/connectedGame.js';
import { withFakeDocument, withFakeWindow } from './helpers/fakeDocument.js';

const SPEED_FEEL = CONFIG.render.speedFeel;
const { fov: FOV, shake: SHAKE } = SPEED_FEEL;
const MAX = CONFIG.carPerformance.maxSpeed;
const EPS = 1e-9;
const FULL_THROTTLE = Object.freeze({ accelerate: true, brake: false, left: false, right: false });
const CIRCUIT = Object.freeze({ mode: GameMode.CIRCUITO, carModelId: CONFIG.cars.models[1].id, trackId: 'llanura', laps: 1 });

/** Coche quieto en la pose dada, como los de la lógica. */
const carAt = (speed, heading = 0.7) => Object.freeze({ x: 3, z: -5, heading, speed, slideX: 0, slideZ: 0 });
const viewOf = (car) => {
  const { position, target } = computeChaseCamera(car, CONFIG.render.chaseCamera);
  return Object.freeze({ position: Object.freeze(position), target: Object.freeze(target) });
};

test('la configuración del campo de visión es coherente: parado se ve como antes y se abre poco (RF-075)', () => {
  assert.equal(FOV.min, CONFIG.render.camera.fov, 'parado, el mismo campo de visión que la cámara de siempre');
  assert.ok(FOV.max > FOV.min && FOV.max < 90, 'se abre, pero con moderación');
  assert.ok(FOV.fromSpeed >= 0 && FOV.fromSpeed < FOV.toSpeed && FOV.toSpeed <= 1);
  assert.ok(FOV.response > 0, 'con transición suave');
  assert.ok(SHAKE.fromSpeed > 0 && SHAKE.fromSpeed < 1, 'la vibración solo llega a alta velocidad');
  assert.ok(SHAKE.side >= 0 && SHAKE.side <= 0.1 && SHAKE.up >= 0 && SHAKE.up <= 0.1, 'vibración ligera');
});

test('velocidad → campo de visión: límites, monotonía y marcha atrás (RF-075)', () => {
  assert.equal(speedFov(0, MAX, FOV), FOV.min);
  assert.equal(speedFov(FOV.fromSpeed * MAX, MAX, FOV), FOV.min, 'hasta `fromSpeed` no se abre');
  assert.ok(Math.abs(speedFov(FOV.toSpeed * MAX, MAX, FOV) - FOV.max) < EPS);
  assert.ok(Math.abs(speedFov(MAX, MAX, FOV) - FOV.max) < EPS);
  assert.ok(Math.abs(speedFov(3 * MAX, MAX, FOV) - FOV.max) < EPS, 'nunca pasa del máximo');
  let previous = -Infinity;
  for (let i = 0; i <= 1000; i++) {
    const speed = (i / 1000) * 1.2 * MAX;
    const value = speedFov(speed, MAX, FOV);
    assert.ok(value >= FOV.min - EPS && value <= FOV.max + EPS, `dentro de los límites a ${speed} m/s`);
    assert.ok(value >= previous - EPS, `no decrece a ${speed} m/s`);
    if (speed > FOV.fromSpeed * MAX && speed < FOV.toSpeed * MAX) assert.ok(value > previous, 'crece entre los dos umbrales');
    assert.equal(speedFov(-speed, MAX, FOV), value, 'la marcha atrás cuenta por su valor absoluto');
    previous = value;
  }
  // Curva sin saltos: entre dos velocidades muy próximas el campo de visión casi no cambia.
  const step = MAX / 1000;
  for (let speed = 0; speed < MAX; speed += step) {
    assert.ok(speedFov(speed + step, MAX, FOV) - speedFov(speed, MAX, FOV) < 0.05);
  }
  // Con otros valores de configuración también se respetan los límites.
  const other = { min: 50, max: 80, fromSpeed: 0, toSpeed: 0.5 };
  assert.equal(speedFov(0, MAX, other), 50);
  assert.equal(speedFov(MAX, MAX, other), 80);
  assert.equal(speedFov(0.25 * MAX, MAX, other), 65);
});

test('la cámara se acerca al campo de visión de su velocidad sin saltos e igual a cualquier FPS (RF-075)', () => {
  const car = carAt(MAX);
  const view = viewOf(car);
  const feel = createSpeedFeel(SPEED_FEEL, MAX);
  assert.equal(feel.fov, FOV.min);
  const first = feel.frame(view, car, 1 / 60).fov;
  assert.ok(first > FOV.min && first - FOV.min < 0.1 * (FOV.max - FOV.min), 'un fotograma no da el salto entero');
  // Tras varias veces el tiempo de respuesta, prácticamente en el máximo; y sin pasarse.
  let fov = first;
  for (let t = 1 / 60; t < 6 * FOV.response; t += 1 / 60) {
    const next = feel.frame(view, car, 1 / 60).fov;
    assert.ok(next >= fov && next <= FOV.max + EPS);
    fov = next;
  }
  assert.ok(FOV.max - fov < 0.01 * (FOV.max - FOV.min));

  // Un segundo a 30, 60 o 144 FPS acaba en el mismo campo de visión.
  const after = (fps) => {
    const other = createSpeedFeel(SPEED_FEEL, MAX);
    let last = null;
    for (let i = 0; i < fps; i++) last = other.frame(view, carAt(0.6 * MAX), 1 / fps).fov;
    return last;
  };
  assert.ok(Math.abs(after(30) - after(60)) < 1e-6 && Math.abs(after(144) - after(60)) < 1e-6);

  // Al frenar se cierra también poco a poco, y `reset` vuelve al de un coche parado.
  const stopped = carAt(0);
  const closing = feel.frame(viewOf(stopped), stopped, 1 / 60).fov;
  assert.ok(closing < fov && closing > FOV.min);
  feel.reset();
  assert.equal(feel.fov, FOV.min);
  assert.equal(feel.frame(viewOf(stopped), stopped, 1 / 60).fov, FOV.min);
});

test('en pausa (paso 0) la cámara no se abre ni vibra (RF-075)', () => {
  const car = carAt(MAX);
  const view = viewOf(car);
  const feel = createSpeedFeel(SPEED_FEEL, MAX);
  for (let i = 0; i < 30; i++) feel.frame(view, car, 1 / 60);
  const before = feel.frame(view, car, 1 / 60);
  for (let i = 0; i < 100; i++) assert.deepEqual(feel.frame(view, car, 0), before);
});

test('la vibración: nada por debajo de su umbral, pequeña a la velocidad máxima y sin girar la imagen (RF-075, #179)', () => {
  assert.equal(shakeStrength(0, MAX, SHAKE), 0);
  assert.equal(shakeStrength(SHAKE.fromSpeed * MAX, MAX, SHAKE), 0);
  assert.equal(shakeStrength(MAX, MAX, SHAKE), 1);
  assert.equal(shakeStrength(-MAX, MAX, SHAKE), 1);
  for (let i = 0; i < 2000; i++) {
    const { side, up } = shakeOffset(i / 240, 1, SHAKE);
    assert.ok(Math.abs(side) <= SHAKE.side + EPS && Math.abs(up) <= SHAKE.up + EPS);
    const none = shakeOffset(i / 240, 0, SHAKE);
    assert.ok(none.side === 0 && none.up === 0, 'sin intensidad no se mueve');
  }

  // Por debajo del umbral, la vista es exactamente la de la cámara de seguimiento.
  const slow = carAt(0.5 * SHAKE.fromSpeed * MAX);
  const calm = createSpeedFeel(SPEED_FEEL, MAX);
  for (let i = 0; i < 120; i++) {
    const view = viewOf(slow);
    const result = calm.frame(view, slow, 1 / 60);
    assert.deepEqual(result.position, [...view.position]);
    assert.deepEqual(result.target, [...view.target]);
  }

  // A fondo se mueve, como mucho lo configurado, de lado (perpendicular al rumbo) y en vertical; y el punto de mira se
  // desplaza exactamente lo mismo que la cámara, así que la dirección de la vista no cambia: la imagen no gira.
  const fast = carAt(MAX, 1.1);
  const right = rightOf(fast.heading);
  const view = viewOf(fast);
  const feel = createSpeedFeel(SPEED_FEEL, MAX);
  let moved = false;
  for (let i = 0; i < 240; i++) {
    const { position, target } = feel.frame(view, fast, 1 / 60);
    const [dx, dy, dz] = position.map((value, axis) => value - view.position[axis]);
    const along = dx * Math.sin(fast.heading) + dz * Math.cos(fast.heading);
    const side = dx * right.x + dz * right.z;
    assert.ok(Math.abs(along) < 1e-9, 'no se acerca ni se aleja del coche');
    assert.ok(Math.abs(side) <= SHAKE.side + EPS && Math.abs(dy) <= SHAKE.up + EPS);
    const targetShift = target.map((value, axis) => value - view.target[axis]);
    targetShift.forEach((value, axis) => assert.ok(Math.abs(value - [dx, dy, dz][axis]) < 1e-9,
      'el punto de mira se desplaza igual que la cámara'));
    moved ||= Math.abs(side) > 0.1 * SHAKE.side;
  }
  assert.ok(moved, 'a la velocidad máxima vibra');

  // Con amplitudes 0 no hay vibración: ni la cámara ni el punto de mira se mueven.
  const still = createSpeedFeel({ ...SPEED_FEEL, shake: { ...SHAKE, side: 0, up: 0 } }, MAX);
  for (let i = 0; i < 240; i++) {
    const result = still.frame(view, fast, 1 / 60);
    assert.deepEqual(result.position, [...view.position]);
    assert.deepEqual(result.target, [...view.target]);
  }
});

test('la vibración es un balanceo lento: sus frecuencias no pasan del límite configurado, que es bajo (#179)', () => {
  assert.ok(SHAKE.maxFrequency > 0 && SHAKE.maxFrequency <= 4, 'el límite es de unos pocos Hz');
  assert.ok(SHAKE.frequencies.length > 0);
  for (const frequency of SHAKE.frequencies) {
    assert.ok(frequency > 0 && frequency <= SHAKE.maxFrequency, `${frequency} Hz no pasa de ${SHAKE.maxFrequency} Hz`);
  }
  // Ninguna componente va más rápida que el límite: entre dos instantes, el desplazamiento cambia como mucho lo que
  // cambiaría una onda de `maxFrequency` Hz con la amplitud entera (pendiente máxima 2π·f·amplitud).
  const step = 1 / 1000;
  for (let i = 0; i < 4000; i++) {
    const a = shakeOffset(i * step, 1, SHAKE);
    const b = shakeOffset((i + 1) * step, 1, SHAKE);
    const limit = (amplitude) => 2 * Math.PI * SHAKE.maxFrequency * amplitude * step + EPS;
    assert.ok(Math.abs(b.side - a.side) <= limit(SHAKE.side) && Math.abs(b.up - a.up) <= limit(SHAKE.up));
  }
});

test('la intensidad de la vibración: 0 por debajo del umbral, 1 a la velocidad máxima y nunca decrece (#179)', () => {
  assert.ok(SHAKE.fromSpeed > 0 && SHAKE.fromSpeed < 1, 'solo a alta velocidad');
  let previous = 0;
  for (let i = 0; i <= 1200; i++) {
    const speed = (i / 1000) * MAX;
    const strength = shakeStrength(speed, MAX, SHAKE);
    if (speed <= SHAKE.fromSpeed * MAX) assert.equal(strength, 0, `sin vibración a ${speed} m/s`);
    assert.ok(strength >= previous - EPS && strength <= 1, `no decrece a ${speed} m/s`);
    assert.equal(shakeStrength(-speed, MAX, SHAKE), strength, 'la marcha atrás cuenta por su valor absoluto');
    previous = strength;
  }
  assert.equal(previous, 1, 'por encima de la velocidad máxima sigue en 1');
});

test('la vibración depende del tiempo de juego y no de los FPS, y tras la pausa sigue sin saltos (#179)', () => {
  const car = carAt(MAX, 0.4);
  const view = viewOf(car);
  // Dos segundos a 20, 30, 60 o 144 FPS (y con pasos irregulares) dejan la cámara en el mismo sitio.
  const after = (steps) => {
    const feel = createSpeedFeel(SPEED_FEEL, MAX);
    let last = null;
    for (const dt of steps) last = feel.frame(view, car, dt);
    return last;
  };
  const even = (fps) => Array.from({ length: 2 * fps }, () => 1 / fps);
  const reference = after(even(60));
  const irregular = [];
  for (let total = 0; total < 2 - 1e-9;) {
    const dt = Math.min(2 - total, [1 / 144, 1 / 25, 1 / 60, 1 / 90][irregular.length % 4]);
    irregular.push(dt);
    total += dt;
  }
  for (const other of [after(even(20)), after(even(30)), after(even(144)), after(irregular)]) {
    other.position.forEach((value, axis) => assert.ok(Math.abs(value - reference.position[axis]) < 1e-6));
    other.target.forEach((value, axis) => assert.ok(Math.abs(value - reference.target[axis]) < 1e-6));
  }

  // Una pausa (pasos de 0) en mitad de la carrera no cambia nada: al reanudar, la cámara sigue exactamente como si
  // no se hubiera pausado.
  const paused = createSpeedFeel(SPEED_FEEL, MAX);
  const playing = createSpeedFeel(SPEED_FEEL, MAX);
  for (let i = 0; i < 50; i++) assert.deepEqual(paused.frame(view, car, 1 / 60), playing.frame(view, car, 1 / 60));
  const frozen = paused.frame(view, car, 0);
  for (let i = 0; i < 300; i++) assert.deepEqual(paused.frame(view, car, 0), frozen, 'en pausa no se mueve');
  for (let i = 0; i < 50; i++) assert.deepEqual(paused.frame(view, car, 1 / 60), playing.frame(view, car, 1 / 60));
});

test('la sensación de velocidad no cambia la partida: la carrera es igual con ella y sin ella (RN-07, RNF-05)', () => {
  const setup = { carModelId: CIRCUIT.carModelId, trackId: CIRCUIT.trackId, laps: 1 };
  const plain = createRaceFromSetup(CONFIG, setup, createSeededRandom(7));
  const felt = createRaceFromSetup(CONFIG, setup, createSeededRandom(7));
  const feel = createSpeedFeel(SPEED_FEEL, MAX);
  let opened = false;
  for (let i = 0; i < 60 * 12; i++) {
    stepRace(plain, { [plain.player.id]: FULL_THROTTLE }, DT, CONFIG);
    stepRace(felt, { [felt.player.id]: FULL_THROTTLE }, DT, CONFIG);
    opened ||= feel.frame(computeChaseCamera(felt.player, CONFIG.render.chaseCamera), felt.player, DT).fov > FOV.min;
  }
  assert.ok(opened, 'la cámara se ha abierto');
  assert.deepStrictEqual(felt, plain);
});

test('en la partida conectada la cámara se abre al acelerar, se congela en pausa y vuelve al reiniciar (RF-075)', () => {
  withFakeWindow(() => withFakeDocument((container) => {
    const game = openGame(container, { seed: 5 });
    const { machine, session, click } = game;
    click('menu__start', CONFIG.ui.menu.startLabel);
    game.startFromSelection(31, CIRCUIT);
    game.step(NONE);
    assert.equal(game.camera().fov, FOV.min, 'en la parrilla, el campo de visión de un coche parado');
    game.drive(8);
    const camera = game.camera();
    assert.ok(camera.fov > FOV.min, 'lanzado, el campo de visión se ha abierto');
    assert.ok(camera.fov <= FOV.max);
    assert.equal(camera.fov, game.speedFeel.fov);
    assert.ok(Math.abs(camera.projectionMatrix.elements[5] - 1 / Math.tan((camera.fov * Math.PI) / 360)) < 1e-6,
      'la proyección usa el campo de visión nuevo');

    game.pressPause();
    game.step(NONE);
    assert.equal(machine.state, GameState.PAUSA);
    const frozen = { fov: camera.fov, position: camera.position.toArray() };
    for (let i = 0; i < 60; i++) {
      game.step(NONE);
      assert.equal(camera.fov, frozen.fov);
      assert.deepEqual(camera.position.toArray(), frozen.position);
    }

    game.expectNewRace(32, CIRCUIT, () => click('pause__button', CONFIG.ui.pause.restartLabel));
    game.step(NONE);
    assert.equal(game.camera().fov, FOV.min, 'la carrera nueva empieza con la cámara de un coche parado');
    assert.equal(session.race.clock.raceTime, 0);
  }));
});
