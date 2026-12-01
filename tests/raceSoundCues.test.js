// Lo que la lógica pide que suene (RF-059, RNF-05): un aviso por cada número de la cuenta atrás y uno de
// salida, sin duplicados; el valor del motor sigue a la velocidad; y en pausa o fuera de la carrera, nada.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config/config.js';
import { GameState, GameStateMachine } from '../src/logic/gameState.js';
import { buildHudData } from '../src/logic/hudData.js';
import { GO_SIGNAL } from '../src/logic/raceClock.js';
import { RaceSession } from '../src/logic/raceSession.js';
import { RaceSoundCues, SoundCue } from '../src/logic/raceSoundCues.js';
import { createSeededRandom } from '../src/logic/random.js';
import { DT, NONE, wreck } from './helpers/accidents.js';
import { finishedSession } from './helpers/finishedSession.js';

const ACCELERATE = Object.freeze({ ...NONE, accelerate: true });
const BRAKE = Object.freeze({ ...NONE, brake: true });
const COUNTDOWN_STEPS = Math.round((CONFIG.race.countdown.steps * CONFIG.race.countdown.stepDuration) / DT);
const START = [
  { type: SoundCue.COUNTDOWN, value: 3 },
  { type: SoundCue.COUNTDOWN, value: 2 },
  { type: SoundCue.COUNTDOWN, value: 1 },
  { type: SoundCue.GO },
];

function startSession() {
  const machine = new GameStateMachine();
  const session = new RaceSession(machine, CONFIG, { random: createSeededRandom(7) });
  const cues = new RaceSoundCues(CONFIG);
  machine.openSelection();
  machine.startRace();
  // Como el bucle del juego: un paso de la partida y después lo que debe sonar.
  const frame = (input = NONE) => {
    session.step(DT, { player: input });
    return cues.update(machine.state, session.race);
  };
  const frames = (count, input) => Array.from({ length: count }, () => frame(input));
  return { machine, session, cues, frame, frames };
}

// Solo la señal de salida: en la carrera real los rivales ya chocan entre sí (véase `crashSoundCues.test.js`).
const isSignal = (event) => event.type === SoundCue.COUNTDOWN || event.type === SoundCue.GO;
const signalsOf = (list) => list.flatMap((cue) => cue.events).filter(isSignal);

test('cada número de la cuenta atrás y la salida se avisan una sola vez, a la vez que se ven (RF-059)', () => {
  const { session, frame } = startSession();
  const heard = [];
  for (let i = 0; i < COUNTDOWN_STEPS + 300; i++) {
    for (const event of frame().events.filter(isSignal)) {
      const shown = buildHudData(session.race, CONFIG.race.countdown).signal;
      assert.equal(event.type === SoundCue.GO ? GO_SIGNAL : event.value, shown, 'coincide con lo que se ve');
      heard.push(event);
    }
  }
  assert.deepEqual(heard, START);
});

test('el primer número se avisa en el primer fotograma y la salida en el paso en que se da (RF-021)', () => {
  const { session, cues, machine, frame } = startSession();
  assert.deepEqual(frame().events, [START[0]]);
  let started = false;
  for (let i = 0; i < COUNTDOWN_STEPS + 2 && !started; i++) {
    started = session.step(DT, {}).started;
    const { events } = cues.update(machine.state, session.race);
    assert.equal(events.some((event) => event.type === SoundCue.GO), started);
  }
  assert.ok(started);
});

test('el motor no suena en la cuenta atrás y desde la salida sigue a la velocidad del coche (RF-059)', () => {
  const { session, frames, frame } = startSession();
  const countdown = frames(COUNTDOWN_STEPS - 5, ACCELERATE);
  assert.ok(countdown.every((cue) => cue.engine === null));
  frames(10);
  assert.deepEqual(frame().engine, { speedRatio: 0 }, 'parado, al ralentí');

  const accelerating = frames(60, ACCELERATE).map((cue) => cue.engine.speedRatio);
  accelerating.slice(1).forEach((ratio, i) => assert.ok(ratio > accelerating[i], 'sube al acelerar'));
  const expected = Math.abs(session.race.player.speed) / CONFIG.carPerformance.maxSpeed;
  assert.ok(Math.abs(accelerating.at(-1) - expected) < 1e-9);

  const braking = frames(10, BRAKE).map((cue) => cue.engine.speedRatio);
  braking.slice(1).forEach((ratio, i) => assert.ok(ratio < braking[i], 'baja al frenar'));
});

test('el valor del motor se queda entre 0 y 1 y es positivo marcha atrás', () => {
  const { session, frames, frame } = startSession();
  frames(COUNTDOWN_STEPS + 5);
  session.race.player.speed = -CONFIG.carPerformance.maxReverseSpeed;
  const reverse = frame().engine.speedRatio;
  assert.ok(reverse > 0 && reverse <= 1);
  session.race.player.speed = CONFIG.carPerformance.maxSpeed * 3;
  assert.equal(frame().engine.speedRatio, 1);
});

test('con el coche destruido su motor no suena', () => {
  const { session, frames, frame } = startSession();
  frames(COUNTDOWN_STEPS + 60, ACCELERATE);
  wreck(session.race.player);
  assert.equal(frame().engine, null);
});

test('en pausa no se emite ningún sonido y al reanudar no se repiten avisos (RF-026)', () => {
  const { session, frames, frame } = startSession();
  const before = frames(COUNTDOWN_STEPS + 3, ACCELERATE); // pausa mientras aún se muestra la salida
  assert.deepEqual(signalsOf(before), START);
  assert.equal(session.pause(), true);
  for (const cue of frames(200, ACCELERATE)) assert.deepEqual(cue, { events: [], engine: null });
  assert.equal(session.resume(), true);
  const resumed = frame(ACCELERATE);
  assert.deepEqual(resumed.events.filter(isSignal), []);
  assert.ok(resumed.engine.speedRatio > 0);
});

test('reiniciar desde la pausa vuelve a avisar la cuenta atrás entera (RF-026)', () => {
  const { session, frames } = startSession();
  frames(COUNTDOWN_STEPS + 60, ACCELERATE);
  session.pause();
  session.restart();
  assert.deepEqual(signalsOf(frames(COUNTDOWN_STEPS + 60)), START);
});

test('al abandonar, en los resultados y sin carrera no suena nada', () => {
  const abandoned = startSession();
  abandoned.frames(COUNTDOWN_STEPS + 60, ACCELERATE);
  abandoned.session.pause();
  abandoned.session.abandon();
  assert.deepEqual(abandoned.frame(ACCELERATE), { events: [], engine: null });

  const { machine, session } = finishedSession();
  assert.equal(machine.state, GameState.RESULTADOS);
  assert.deepEqual(new RaceSoundCues(CONFIG).update(machine.state, session.race), { events: [], engine: null });
});
