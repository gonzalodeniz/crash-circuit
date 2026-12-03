// Pausar y reanudar (RF-026, RN-04, CA-06): la sesión solo pausa en EN_CARRERA y en pausa no avanza nada;
// al reanudar, la carrera sigue como si la pausa no hubiera existido.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { CONFIG } from '../src/config/config.js';
import { GameState, GameStateMachine } from '../src/logic/gameState.js';
import { ParticipantStatus } from '../src/logic/race.js';
import { RaceSession } from '../src/logic/raceSession.js';
import { createSeededRandom } from '../src/logic/random.js';
import { KeyboardInput } from '../src/ui/keyboardInput.js';
import { PauseMenu } from '../src/ui/pauseMenu.js';
import { DT, LOCK_STEPS, NONE, wreck } from './helpers/accidents.js';
import { playerPilot } from './helpers/playerPilot.js';

const MAX_STEPS = 60 * 600;
const PAUSE_STEPS = Math.round(10 / DT); // diez segundos de reloj de pared en pausa
const ALL_ARROWS = Object.freeze({ accelerate: true, brake: true, left: true, right: true });

/** Sesión con la carrera ya en la parrilla; la misma semilla da la misma carrera. */
function startSession({ seed = 11, trackId = 'sierra', laps = 3 } = {}) {
  const machine = new GameStateMachine();
  const session = new RaceSession(machine, CONFIG, { random: createSeededRandom(seed) });
  machine.openSelection();
  session.selectTrack(trackId);
  session.selectLaps(laps);
  machine.startRace();
  return { machine, session };
}

function runUntilRacing({ machine, session }) {
  for (let i = 0; i < MAX_STEPS && machine.state !== GameState.EN_CARRERA; i++) session.step(DT, {});
  assert.equal(machine.state, GameState.EN_CARRERA);
}

const advance = (session, steps, input = NONE) => {
  for (let i = 0; i < steps; i++) session.step(DT, { player: input });
};

/** Pausa, deja pasar `steps` pasos con todas las flechas pulsadas y comprueba que no cambia nada. */
function pauseFor({ machine, session }, steps = PAUSE_STEPS) {
  assert.equal(session.pause(), true);
  assert.equal(machine.state, GameState.PAUSA);
  const before = structuredClone(session.race);
  for (let i = 0; i < steps; i++) {
    assert.deepEqual(session.step(DT, { player: ALL_ARROWS }), { started: false, finished: [], playerFinished: false });
  }
  // La carrera entera: coches, rivales, progreso, vueltas, cronómetro, reapariciones, protecciones,
  // puntos, adelantamientos pendientes, tiempos por vuelta y diferencia con el líder.
  assert.deepStrictEqual(structuredClone(session.race), before);
  assert.equal(session.resume(), true);
  assert.equal(machine.state, GameState.EN_CARRERA);
}

test('la pausa solo se puede activar en EN_CARRERA', () => {
  const machine = new GameStateMachine();
  const session = new RaceSession(machine, CONFIG, { random: createSeededRandom(2) });
  const rejected = (state) => {
    assert.equal(machine.state, state);
    assert.equal(session.togglePause(), false, state);
    assert.equal(session.pause(), false, state);
    assert.equal(session.resume(), false, state);
    assert.throws(() => machine.pause(), /Solo se puede pausar/);
    assert.throws(() => machine.resume(), /Solo se puede reanudar/);
    assert.equal(machine.state, state);
  };
  rejected(GameState.MENU);
  machine.openSelection();
  rejected(GameState.SELECCION);
  machine.startRace();
  rejected(GameState.PARRILLA);
  session.step(DT, {});
  rejected(GameState.CUENTA_ATRAS);
  runUntilRacing({ machine, session });
  assert.equal(session.resume(), false, 'sin pausa no hay nada que reanudar');
  assert.equal(session.togglePause(), true);
  assert.equal(machine.state, GameState.PAUSA);
  assert.equal(session.pause(), false);
  assert.equal(session.togglePause(), true);
  assert.equal(machine.state, GameState.EN_CARRERA);
  machine.finishRace();
  rejected(GameState.RESULTADOS);
});

test('en pausa no cambia nada y al reanudar la carrera sigue como si no hubiera habido pausa (CA-06)', () => {
  const paused = startSession();
  const control = startSession();
  const run = (ctx, pauses) => {
    runUntilRacing(ctx);
    const drive = playerPilot(ctx.session.race, 11, DT);
    for (let i = 0; i < 60 * 60; i++) {
      if (pauses.has(i)) pauseFor(ctx, 120);
      ctx.session.step(DT, { player: drive() });
    }
  };
  run(paused, new Set([1, 90, 600, 1500, 2400, 3300]));
  run(control, new Set());
  assert.equal(paused.session.race.clock.raceTime, control.session.race.clock.raceTime);
  assert.deepStrictEqual(structuredClone(paused.session.race), structuredClone(control.session.race));
  // La carrera comparada tiene movimiento, progreso y puntos de verdad.
  assert.ok(control.session.race.participants.some((p) => p.progress.laps >= 1));
  assert.notEqual(control.session.race.player.score.points, 0);
});

test('un coche destruido pausado 10 s sigue necesitando los 3 s activos para reaparecer (RN-04)', () => {
  for (const id of ['player', 'ai-1']) {
    const ctx = startSession();
    runUntilRacing(ctx);
    advance(ctx.session, 60);
    const car = ctx.session.race.participants.find((p) => p.id === id);
    wreck(car);
    const activeBefore = 60;
    advance(ctx.session, activeBefore);
    const { timeLeft } = car.wreck;
    pauseFor(ctx);
    assert.equal(car.status, ParticipantStatus.DESTRUIDO, id);
    assert.equal(car.wreck.timeLeft, timeLeft, id);
    let steps = 0;
    while (car.status === ParticipantStatus.DESTRUIDO && steps < 2 * LOCK_STEPS) {
      advance(ctx.session, 1);
      steps++;
    }
    assert.ok(Math.abs(activeBefore + steps - LOCK_STEPS) <= 1, `${id}: ${activeBefore + steps} pasos activos`);
    // La protección tras reaparecer también se congela (RF-042).
    assert.ok(car.protection, `${id}: protegido`);
    const protection = structuredClone(car.protection);
    pauseFor(ctx);
    assert.deepEqual(car.protection, protection, id);
  }
});

/** `window` falso para probar la entrada de teclado sin navegador. */
function withFakeKeyboard(controls, body) {
  const listeners = new Map();
  const previous = globalThis.window;
  globalThis.window = {
    addEventListener: (type, listener) => listeners.set(type, listener),
    removeEventListener: (type) => listeners.delete(type),
  };
  try {
    let presses = 0;
    const keyboard = new KeyboardInput(controls, { onPause: () => presses++ });
    const send = (type, code, extra = {}) => {
      let prevented = false;
      listeners.get(type)({ code, ...extra, preventDefault: () => (prevented = true) });
      return prevented;
    };
    body({ keyboard, send, presses: () => presses });
    keyboard.dispose();
    assert.equal(listeners.size, 0);
  } finally {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  }
}

test('las teclas de pausa salen de la configuración y no actúan sobre el navegador durante la carrera (RF-010)', () => {
  withFakeKeyboard(CONFIG.controls, ({ keyboard, send, presses }) => {
    for (const code of CONFIG.controls.pause) {
      assert.equal(send('keydown', code), false, 'fuera de la carrera, el navegador las recibe');
    }
    assert.equal(presses(), 0);
    keyboard.setEnabled(true);
    for (const paused of [false, true]) {
      keyboard.setPaused(paused);
      const before = presses();
      for (const code of CONFIG.controls.pause) assert.equal(send('keydown', code), true, code);
      assert.equal(presses(), before + CONFIG.controls.pause.length);
    }
    const before = presses();
    assert.equal(send('keydown', 'KeyP', { repeat: true }), true);
    for (const modifier of ['ctrlKey', 'metaKey', 'altKey']) {
      assert.equal(send('keydown', 'KeyP', { [modifier]: true }), false, `${modifier}+P es del navegador`);
    }
    assert.equal(presses(), before, 'ni la repetición ni los atajos alternan la pausa');
  });
  withFakeKeyboard({ ...CONFIG.controls, pause: ['KeyX'] }, ({ keyboard, send, presses }) => {
    keyboard.setEnabled(true);
    assert.equal(send('keydown', 'KeyP'), false);
    assert.equal(send('keydown', 'KeyX'), true);
    assert.equal(presses(), 1);
  });
});

test('al pausar se olvidan las teclas pulsadas y en pausa las flechas no se registran', () => {
  const { accelerate, steerLeft } = CONFIG.controls;
  withFakeKeyboard(CONFIG.controls, ({ keyboard, send }) => {
    keyboard.setEnabled(true);
    send('keydown', accelerate);
    assert.deepEqual([...keyboard.pressedKeys], [accelerate]);
    keyboard.setPaused(true);
    assert.equal(keyboard.pressedKeys.size, 0);
    assert.equal(send('keydown', steerLeft), true, 'la flecha tampoco actúa sobre el navegador en pausa');
    send('keydown', accelerate, { repeat: true });
    assert.equal(keyboard.pressedKeys.size, 0);
    keyboard.setPaused(false);
    assert.equal(keyboard.pressedKeys.size, 0, 'nada se queda pulsado al reanudar');
    send('keydown', steerLeft);
    assert.deepEqual([...keyboard.pressedKeys], [steerLeft]);
  });
});

test('el menú de pausa usa los textos de la configuración y cada opción avisa al activarse (RF-026)', () => {
  const element = () => ({
    children: [],
    listeners: {},
    focused: 0,
    append(...nodes) {
      this.children.push(...nodes);
    },
    setAttribute() {},
    addEventListener(type, listener) {
      this.listeners[type] = listener;
    },
    removeEventListener(type, listener) {
      if (this.listeners[type] === listener) delete this.listeners[type];
    },
    focus() {
      this.focused++;
    },
    remove() {},
  });
  const previous = globalThis.document;
  globalThis.document = { createElement: element };
  try {
    const container = element();
    const chosen = [];
    const texts = { title: 'Alto', resumeLabel: 'Seguir', restartLabel: 'Otra vez', abandonLabel: 'Salir' };
    const menu = new PauseMenu(container, texts, {
      onResume: () => chosen.push('resume'),
      onRestart: () => chosen.push('restart'),
      onAbandon: () => chosen.push('abandon'),
    });
    const [root] = container.children;
    const [title, ...buttons] = root.children;
    assert.equal(root.hidden, true);
    assert.equal(title.textContent, texts.title);
    assert.deepEqual(
      buttons.map((button) => button.textContent),
      [texts.resumeLabel, texts.restartLabel, texts.abandonLabel],
    );
    for (const button of buttons) {
      assert.equal(button.type, 'button', 'un botón nativo se activa con ratón y con Intro o Espacio');
    }
    menu.show();
    assert.equal(root.hidden, false);
    assert.deepEqual(buttons.map((button) => button.focused), [1, 0, 0], 'el foco va a «Reanudar»');
    for (const button of buttons) button.listeners.click();
    assert.deepEqual(chosen, ['resume', 'restart', 'abandon']);
    menu.hide();
    assert.equal(root.hidden, true);
    menu.dispose();
    for (const button of buttons) assert.equal(button.listeners.click, undefined);
  } finally {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  }
});

test('ninguna tecla de pausa está fija en el código fuera de la configuración', async () => {
  const src = new URL('../src/', import.meta.url);
  const files = (await readdir(src, { recursive: true })).filter((file) => file.endsWith('.js'));
  for (const file of files.filter((name) => name !== 'config/config.js')) {
    assert.doesNotMatch(await readFile(new URL(file, src), 'utf8'), /['"](Escape|KeyP)['"]/, file);
  }
});
