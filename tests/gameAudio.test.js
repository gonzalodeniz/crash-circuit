// Sonido del juego (RF-059, RNF-09, RNF-04), con un Web Audio falso: se activa con una interacción, suena lo
// que pide la lógica, calla en pausa, libera sus nodos y, sin audio, el juego sigue sin errores.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { GameAudio, engineTone } from '../src/audio/gameAudio.js';
import { CONFIG } from '../src/config/config.js';
import { GameState, GameStateMachine } from '../src/logic/gameState.js';
import { RaceSession } from '../src/logic/raceSession.js';
import { RaceSoundCues, SoundCue } from '../src/logic/raceSoundCues.js';
import { createSeededRandom } from '../src/logic/random.js';
import { DT, NONE } from './helpers/accidents.js';
import { createFakeAudioContext } from './helpers/fakeAudioContext.js';

const { audio: AUDIO } = CONFIG;
const COUNTDOWN_STEPS = Math.round((CONFIG.race.countdown.steps * CONFIG.race.countdown.stepDuration) / DT);
const COUNTDOWN_CUE = { events: [{ type: SoundCue.COUNTDOWN, value: 3 }], engine: null };
const GO_CUE = { events: [{ type: SoundCue.GO }], engine: { speedRatio: 0 } };
const cruising = (speedRatio) => ({ events: [], engine: { speedRatio } });

function createAudio(options) {
  const context = createFakeAudioContext(options);
  let created = 0;
  const audio = new GameAudio(AUDIO, {
    createContext: () => {
      created++;
      return context;
    },
  });
  return { audio, context, created: () => created };
}

/** Nodos creados que siguen conectados, sin contar el volumen general (el primero). */
const connected = (context) => context.nodes.slice(1).filter((node) => node.connected);
const engineOscillator = (context) => context.playing.find((node) => node.type === AUDIO.engine.wave);

test('el audio no se crea hasta la primera interacción del jugador (RNF-09)', () => {
  const { audio, context, created } = createAudio();
  audio.handleStateChange(GameState.PARRILLA);
  audio.update(COUNTDOWN_CUE);
  assert.equal(created(), 0);
  audio.unlock();
  audio.unlock();
  assert.equal(created(), 1);
  assert.equal(context.state, 'running');
});

test('sin interacción de por medio no hay música ni ningún sonido de fondo (RF-059)', () => {
  const { audio, context } = createAudio();
  audio.unlock();
  for (const state of [GameState.MENU, GameState.SELECCION, GameState.RESULTADOS]) {
    audio.handleStateChange(state);
    audio.update({ events: [], engine: null });
  }
  assert.equal(context.oscillators.length, 0);
});

test('cada aviso suena una vez, con el volumen de la configuración, y la salida suena distinta', () => {
  const { audio, context } = createAudio();
  audio.unlock();
  audio.update(COUNTDOWN_CUE);
  audio.update({ events: [{ type: SoundCue.GO }], engine: null });
  assert.equal(context.oscillators.length, 2);
  const [beep, go] = context.oscillators;
  for (const [oscillator, sound] of [[beep, AUDIO.countdown], [go, AUDIO.go]]) {
    assert.equal(oscillator.frequency.value, sound.frequency);
    assert.equal(oscillator.type, sound.wave);
    assert.equal(oscillator.stopAt, sound.duration, 'tiene fin');
    assert.equal(oscillator.outputs[0].gain.peak, sound.volume);
  }
  assert.notEqual(beep.frequency.value, go.frequency.value);
  assert.equal(context.nodes[0].gain.value, AUDIO.masterVolume);
  // Al terminar, cada pitido se desconecta solo.
  beep.onended();
  go.onended();
  assert.deepEqual(connected(context), []);
});

test('el tono y el volumen del motor siguen a la velocidad según la configuración (RF-059)', () => {
  const { audio, context } = createAudio();
  audio.unlock();
  const { engine } = AUDIO;
  assert.deepEqual(engineTone(0, engine), { frequency: engine.frequency.idle, volume: engine.volume.idle, cutoff: engine.cutoff.idle });
  assert.deepEqual(engineTone(1, engine), { frequency: engine.frequency.max, volume: engine.volume.max, cutoff: engine.cutoff.max });

  for (const ratio of [0, 0.5, 1, 0.25]) {
    audio.update(cruising(ratio));
    const oscillator = engineOscillator(context);
    const tone = engineTone(ratio, engine);
    assert.equal(oscillator.frequency.target, tone.frequency);
    const filter = oscillator.outputs[0];
    assert.equal(filter.frequency.target, tone.cutoff);
    assert.equal(filter.outputs[0].gain.target, tone.volume);
  }
  assert.equal(context.playing.length, 2, 'el motor se reutiliza: no se crea otro en cada fotograma');
  audio.update({ events: [], engine: null });
  assert.deepEqual(connected(context), [], 'sin motor (coche destruido) se libera');
});

test('en pausa se congela todo el audio y al reanudar vuelve (RF-026)', () => {
  const { audio, context } = createAudio();
  audio.unlock();
  audio.update(GO_CUE);
  const sounding = context.playing.length;
  audio.handleStateChange(GameState.PAUSA);
  assert.equal(context.state, 'suspended');
  audio.unlock(); // un clic en el menú de pausa no lo reactiva
  audio.update(COUNTDOWN_CUE);
  audio.update(cruising(1));
  assert.equal(context.state, 'suspended');
  assert.equal(context.playing.length, sounding, 'en pausa no se programa nada');
  audio.handleStateChange(GameState.EN_CARRERA);
  assert.equal(context.state, 'running');
  assert.equal(context.playing.length, sounding, 'los mismos sonidos siguen donde estaban');
});

test('resultados, reiniciar y abandonar detienen y liberan todos los sonidos (RNF-04)', () => {
  for (const state of [GameState.RESULTADOS, GameState.PARRILLA, GameState.MENU, GameState.SELECCION]) {
    const { audio, context } = createAudio();
    audio.unlock();
    audio.update(GO_CUE); // salida sonando y motor en marcha
    audio.handleStateChange(GameState.PAUSA);
    audio.handleStateChange(state);
    assert.deepEqual(context.playing, [], state);
    assert.deepEqual(connected(context), [], state);
    assert.ok(context.oscillators.every((node) => node.stopped), state);
    assert.equal(context.state, 'running', `${state}: listo para la carrera siguiente`);
  }
});

test('con la sesión real, repetir carreras no acumula nodos de sonido (RNF-04)', async () => {
  const machine = new GameStateMachine();
  const session = new RaceSession(machine, CONFIG, { random: createSeededRandom(3) });
  const cues = new RaceSoundCues(CONFIG);
  const { audio, context } = createAudio();
  machine.onChange((from, to) => audio.handleStateChange(to));
  audio.unlock();
  const frames = (count) => {
    for (let i = 0; i < count; i++) {
      session.step(DT, { player: { ...NONE, accelerate: true } });
      audio.update(cues.update(machine.state, session.race));
    }
  };
  machine.openSelection();
  machine.startRace();
  for (let race = 0; race < 3; race++) {
    const before = context.oscillators.length;
    frames(COUNTDOWN_STEPS + 60);
    // Tres pitidos, la salida y los dos osciladores del motor; ninguno más.
    assert.equal(context.oscillators.length - before, 6);
    assert.ok(context.playing.length > 0);
    session.pause();
    session.restart();
    assert.deepEqual(connected(context), []);
  }
  frames(COUNTDOWN_STEPS + 60);
  session.pause();
  session.abandon();
  assert.deepEqual(connected(context), []);
});

test('con la pestaña oculta no suena y al volver se reanuda, salvo en pausa', () => {
  const { audio, context } = createAudio();
  audio.unlock();
  audio.setHidden(true);
  assert.equal(context.state, 'suspended');
  audio.setHidden(false);
  assert.equal(context.state, 'running');
  audio.handleStateChange(GameState.PAUSA);
  audio.setHidden(true);
  audio.setHidden(false);
  assert.equal(context.state, 'suspended');
});

test('si el navegador bloquea el audio no se programa nada y no hay errores (RNF-09)', () => {
  const { audio, context } = createAudio({ blocked: true });
  audio.unlock();
  audio.update(COUNTDOWN_CUE);
  audio.update(GO_CUE);
  audio.handleStateChange(GameState.PAUSA);
  audio.handleStateChange(GameState.MENU);
  assert.equal(context.oscillators.length, 0, 'nada acumulado que suene de golpe después');
});

test('sin Web Audio, o si falla, el juego sigue sin sonido y sin excepciones (RNF-09)', (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  const unsupported = new GameAudio(AUDIO, { createContext: () => null });
  const throwing = new GameAudio(AUDIO, {
    createContext: () => {
      throw new Error('sin dispositivo de audio');
    },
  });
  const broken = new GameAudio(AUDIO, {
    createContext: () => ({
      ...createFakeAudioContext(),
      createOscillator() {
        throw new Error('fallo');
      },
    }),
  });
  const withoutGlobal = new GameAudio(AUDIO); // Node no tiene `AudioContext`
  for (const audio of [unsupported, throwing, broken, withoutGlobal]) {
    audio.unlock();
    audio.update(GO_CUE);
    audio.handleStateChange(GameState.PAUSA);
    audio.handleStateChange(GameState.MENU);
    audio.setHidden(true);
    audio.unlock();
    audio.dispose();
  }
  assert.equal(warn.mock.callCount(), 2, 'cada fallo se avisa una sola vez');
});

test('dispose detiene los sonidos y cierra el audio', () => {
  const { audio, context } = createAudio();
  audio.unlock();
  audio.update(GO_CUE);
  audio.dispose();
  assert.deepEqual(connected(context), []);
  assert.equal(context.nodes[0].connected, false);
  assert.equal(context.state, 'closed');
});

test('main.js activa el sonido con una interacción y lo conecta con el estado y la lógica', async () => {
  const source = await readFile(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.match(source, /'pointerdown', 'keydown'[^\n]*audio\.unlock\(\)/);
  assert.match(source, /audio\.handleStateChange\(to\)/);
  assert.match(source, /audio\.update\(soundCues\.update\(stateMachine\.state, session\.race\)\)/);
  assert.match(source, /audio\.setHidden\(document\.hidden\)/);
});
