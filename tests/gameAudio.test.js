// Sonido del juego (RF-059, RNF-09, RNF-04), con un Web Audio falso: se activa con una interacción, suena lo
// que pide la lógica, calla en pausa, libera sus nodos y, sin audio, el juego sigue sin errores.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { GameAudio, distanceGain, engineTone } from '../src/audio/gameAudio.js';
import { CONFIG } from '../src/config/config.js';
import { GameState, GameStateMachine } from '../src/logic/gameState.js';
import { ImpactSeverity } from '../src/logic/impact.js';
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

const only = (...events) => ({ events, engine: null });
const SKID_START = { type: SoundCue.SKID_START };
const SKID_END = { type: SoundCue.SKID_END };
const hit = (severity, intensity, distance = 0) => ({ type: SoundCue.HIT, severity, intensity, distance });
const explosion = (distance = 0) => ({ type: SoundCue.EXPLOSION, distance });
/** Volumen máximo con el que suena una fuente: la ganancia que hay detrás de ella o de su filtro. */
const gainOf = (source) => (source.outputs[0].kind === 'gain' ? source.outputs[0] : source.outputs[0].outputs[0]).gain;

function unlocked() {
  const setup = createAudio();
  setup.audio.unlock();
  return setup;
}

test('el derrape suena una vez mientras dura y se apaga y libera al terminar (RF-059)', () => {
  const { audio, context } = unlocked();
  audio.update(only(SKID_START));
  audio.update(only());
  audio.update(only(SKID_START));
  assert.equal(context.noises.length, 1);
  const [noise] = context.noises;
  assert.equal(noise.loop, true);
  assert.equal(noise.stopAt, null, 'sin final programado mientras se derrapa');
  assert.equal(gainOf(noise).target, AUDIO.skid.volume);
  assert.equal(noise.outputs[0].frequency.value, AUDIO.skid.frequency);

  audio.update(only(SKID_END));
  assert.equal(gainOf(noise).target, 0);
  assert.equal(noise.stopAt, AUDIO.skid.release);
  noise.onended();
  assert.deepEqual(connected(context), []);
  audio.update(only(SKID_END)); // sin derrape en curso no hace nada
  audio.update(only(SKID_START));
  assert.equal(context.noises.length, 2);
});

test('un golpe leve y uno fuerte se distinguen en volumen, duración y tono, según la configuración', () => {
  const { audio, context } = unlocked();
  audio.update(only(hit(ImpactSeverity.LIGHT, 0), hit(ImpactSeverity.LIGHT, 1), hit(ImpactSeverity.STRONG, 1)));
  const [soft, medium, strong] = context.noises;
  const { light, strong: heavy } = AUDIO.hit;
  assert.equal(gainOf(soft).peak, light.volume.min);
  assert.equal(gainOf(medium).peak, light.volume.max);
  assert.equal(gainOf(strong).peak, heavy.volume.max);
  assert.ok(gainOf(strong).peak > gainOf(medium).peak);
  assert.equal(soft.stopAt, light.duration);
  assert.equal(strong.stopAt, heavy.duration);
  assert.ok(strong.outputs[0].frequency.value < soft.outputs[0].frequency.value, 'más grave');
  for (const noise of context.noises) noise.onended();
  assert.deepEqual(connected(context), [], 'cada golpe se libera al terminar');
  assert.equal(soft.buffer, strong.buffer, 'el ruido se genera una sola vez');
});

test('la explosión es un solo sonido, con ruido y un golpe grave, que se libera entero', () => {
  const { audio, context } = unlocked();
  audio.update(only(explosion()));
  assert.equal(context.noises.length, 1);
  assert.equal(context.oscillators.length, 1);
  const [noise] = context.noises;
  const [boom] = context.oscillators;
  assert.equal(gainOf(noise).peak, AUDIO.explosion.volume);
  assert.equal(gainOf(boom).peak, AUDIO.explosion.thump.volume);
  assert.equal(boom.frequency.target, AUDIO.explosion.thump.frequency.end);
  assert.equal(noise.stopAt, AUDIO.explosion.duration);
  assert.equal(boom.stopAt, AUDIO.explosion.duration);
  noise.onended();
  assert.deepEqual(connected(context), []);
});

test('con el reloj del audio en marcha, los golpes y explosiones terminados se desconectan solos y no se acumulan (RNF-04)', () => {
  const { audio, context } = unlocked();
  const longest = Math.max(AUDIO.explosion.duration, AUDIO.hit.strong.duration, AUDIO.hit.light.duration);
  audio.update(cruising(0.5));
  const engineNodes = connected(context).length;
  // Cien choques, cada uno cuando ya ha terminado el anterior, como en muchas carreras con destrucciones.
  for (let i = 0; i < 100; i++) {
    audio.update({ events: [hit(ImpactSeverity.STRONG, 1), explosion(), hit(ImpactSeverity.LIGHT, 0.5, 30)], engine: { speedRatio: 0.5 } });
    assert.ok(connected(context).length > engineNodes, 'suenan');
    context.advance(longest + DT);
    assert.equal(connected(context).length, engineNodes, `choque ${i + 1}: solo queda el motor`);
  }
});

test('cuanto más lejos, menos volumen; fuera de alcance no suena', () => {
  const { full, silent } = AUDIO.distance;
  assert.equal(distanceGain(0, AUDIO.distance), 1);
  assert.equal(distanceGain(full, AUDIO.distance), 1);
  assert.equal(distanceGain((full + silent) / 2, AUDIO.distance), 0.5);
  assert.equal(distanceGain(silent, AUDIO.distance), 0);
  assert.equal(distanceGain(silent * 3, AUDIO.distance), 0);

  const { audio, context } = unlocked();
  audio.update(only(explosion(30), explosion(120), explosion(silent + 1), hit(ImpactSeverity.STRONG, 1, silent + 1)));
  assert.equal(context.noises.length, 2);
  const [near, far] = context.noises;
  assert.ok(gainOf(near).peak > gainOf(far).peak);
  assert.equal(gainOf(far).peak, AUDIO.explosion.volume * distanceGain(120, AUDIO.distance));
});

test('no suenan más golpes y explosiones a la vez que el máximo configurado; ganan los que más se oyen', () => {
  const { audio, context } = unlocked();
  const sounding = () => context.noises.filter((noise) => noise.connected);
  for (let i = 0; i < AUDIO.maxCrashSounds; i++) audio.update(only(explosion(100)));
  audio.update(only(explosion(150))); // se oye menos que todos: no entra
  assert.equal(context.noises.length, AUDIO.maxCrashSounds);
  audio.update(only(explosion(0))); // el del jugador sustituye al más flojo
  assert.equal(context.noises.length, AUDIO.maxCrashSounds + 1);
  assert.equal(sounding().length, AUDIO.maxCrashSounds);
  assert.ok(sounding().includes(context.noises.at(-1)));
  // Al terminar uno queda sitio para otro.
  context.noises.at(-1).onended();
  audio.update(only(explosion(150)));
  assert.equal(sounding().length, AUDIO.maxCrashSounds);
  // El motor, los pitidos y el derrape no ocupan sitio.
  audio.update({ events: [SKID_START, { type: SoundCue.GO }], engine: { speedRatio: 1 } });
  assert.equal(sounding().length, AUDIO.maxCrashSounds + 1);
  assert.equal(context.playing.filter((node) => node.kind === 'oscillator' && node.type === AUDIO.engine.wave).length, 1);
});

test('en pausa los golpes y explosiones se descartan y no vuelven al reanudar (RF-026)', () => {
  const { audio, context } = unlocked();
  audio.update({ events: [SKID_START, hit(ImpactSeverity.LIGHT, 1), explosion()], engine: { speedRatio: 1 } });
  const [skid, thud, boom] = context.noises;
  audio.handleStateChange(GameState.PAUSA);
  assert.equal(context.state, 'suspended');
  for (const noise of [thud, boom]) assert.ok(noise.stopped && !noise.connected);
  audio.update(only(explosion()));
  assert.equal(context.noises.length, 3, 'en pausa no se programa nada');
  audio.handleStateChange(GameState.EN_CARRERA);
  assert.ok(thud.stopped && boom.stopped);
  assert.ok(skid.connected && !skid.stopped, 'el derrape y el motor siguen donde estaban');
});

test('reiniciar, abandonar, cambiar de circuito y los resultados detienen y liberan derrapes y choques (RNF-04)', () => {
  for (const state of [GameState.RESULTADOS, GameState.PARRILLA, GameState.MENU, GameState.SELECCION]) {
    const { audio, context } = unlocked();
    audio.update(only(SKID_START, hit(ImpactSeverity.STRONG, 1), explosion()));
    audio.update(only(SKID_END, SKID_START)); // uno apagándose y otro en curso
    audio.handleStateChange(state);
    assert.deepEqual(context.playing, [], state);
    assert.deepEqual(connected(context), [], state);
    // En la carrera siguiente vuelve a haber sitio y derrape.
    audio.update(only(SKID_START));
    assert.equal(context.playing.length, 1, state);
  }
  const { audio, context } = unlocked();
  audio.update(only(SKID_START, explosion()));
  audio.dispose();
  assert.deepEqual(connected(context), []);
});

test('game.js activa el sonido con una interacción y lo conecta con el estado y la lógica', async () => {
  const source = await readFile(new URL('../src/game.js', import.meta.url), 'utf8');
  assert.match(source, /'pointerdown', 'keydown'[^\n]*audio\.unlock\(\)/);
  assert.match(source, /audio\.handleStateChange\(to\)/);
  assert.match(source, /audio\.update\(soundCues\.update\(stateMachine\.state, session\.race\)\)/);
  assert.match(source, /audio\.setHidden\(document\.hidden\)/);
});
