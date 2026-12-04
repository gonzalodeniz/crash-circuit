import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CONFIG } from '../src/config/config.js';
import { GameState, GameStateMachine } from '../src/logic/gameState.js';
import { buildHudData, groundSpeed, hudTexts } from '../src/logic/hudData.js';
import { ParticipantStatus, stepRace } from '../src/logic/race.js';
import { createRaceFromSetup } from '../src/logic/raceSetup.js';
import { RaceSession } from '../src/logic/raceSession.js';
import { createSeededRandom } from '../src/logic/random.js';
import { positionOf } from '../src/logic/standings.js';
import { RaceHud } from '../src/ui/raceHud.js';
import { DT, held, openRace, place, step, waitRespawn, wreck } from './helpers/accidents.js';

const HUD = CONFIG.ui.hud;
const GAS = Object.freeze({ accelerate: true, brake: false, left: false, right: false });
const BRAKE = Object.freeze({ accelerate: false, brake: true, left: false, right: false });

const data = (race) => buildHudData(race, CONFIG.race.countdown);
const texts = (race, hud = HUD) => hudTexts(data(race), hud);
const positionText = (position, total = 10) =>
  HUD.positionFormat.replace('{position}', position).replace('{total}', total);

/** Avanza `seconds` con las entradas indicadas (el resto de coches, sin entrada). */
function run(race, seconds, inputs = {}) {
  for (let i = 0; i < Math.round(seconds / DT); i++) step(race, inputs);
}

function newRace(laps = 3) {
  return createRaceFromSetup(CONFIG, { carModelId: 'rayo', trackId: 'llanura', laps }, createSeededRandom(1));
}

test('antes de la salida: posición de parrilla, vuelta 1, tiempo cero y velocidad cero (RF-043…RF-046)', () => {
  const race = newRace();
  const before = { position: CONFIG.grid.playerSlotIndex + 1, time: 0, speed: 0 };
  for (let i = 0; i < 30; i++) stepRace(race, { [race.player.id]: GAS }, DT, CONFIG);
  const hud = data(race);
  assert.equal(hud.position, before.position);
  assert.equal(hud.total, 10);
  assert.equal(hud.time, before.time);
  assert.equal(hud.speed, before.speed);
  assert.deepEqual(texts(race), {
    signal: String(CONFIG.race.countdown.steps),
    position: positionText(before.position),
    points: HUD.pointsFormat.replace('{points}', '0'),
    lap: `${HUD.lapLabel} 1/3`,
    time: '00:00.00',
    speed: `0 ${HUD.speed.unit}`,
    gap: HUD.gap.format.replace('{gap}', `0${HUD.gap.decimalSeparator}0`),
    // Los datos de la contrarreloj no se ven en Circuito.
    remaining: '',
    lowTime: false,
    section: '',
  });
});

test('la señal de salida usa el texto de la configuración y después desaparece', () => {
  const race = newRace();
  while (!stepRace(race, held(race), DT, CONFIG).started);
  assert.equal(texts(race).signal, HUD.goLabel);
  run(race, CONFIG.race.countdown.goDisplayDuration + 0.1);
  assert.equal(texts(race).signal, '');
});

test('la posición sigue a la clasificación en vivo al adelantar y al ser adelantado (RF-043, RN-02)', () => {
  const race = openRace();
  const player = race.player;
  const rival = race.participants.find((p) => !p.isPlayer);
  place(race, player, 40, { lateral: -4 });
  place(race, rival, 50, { lateral: 4 });
  step(race);
  assert.equal(texts(race).position, positionText(2));

  for (let i = 0; i < 600 && texts(race).position !== positionText(1); i++) {
    step(race, { [player.id]: GAS });
    assert.equal(data(race).position, positionOf(race, player.id));
  }
  assert.equal(texts(race).position, positionText(1), 'ha adelantado');
  assert.ok(player.progress.progress > rival.progress.progress);

  // Al soltar y frenar, el rival acelera y le adelanta.
  run(race, 2, { [player.id]: BRAKE });
  for (let i = 0; i < 900 && data(race).position !== 2; i++) step(race, { [rival.id]: GAS });
  assert.equal(texts(race).position, positionText(2), 'le han adelantado');
});

test('una llegada a la meta queda reflejada en la posición (RF-043, RN-02)', () => {
  const race = openRace('llanura', CONFIG, 1);
  const player = race.player;
  const rival = race.participants.find((p) => !p.isPlayer);
  place(race, player, race.track.length - 40, { lateral: -4 });
  place(race, rival, race.track.length - 3, { lateral: 4, speed: 30 });
  step(race);
  assert.equal(data(race).position, 2);
  for (let i = 0; i < 120 && !rival.finished; i++) step(race, { [rival.id]: GAS });
  assert.ok(rival.finished);

  // El jugador llega después: aunque su progreso alcance al del rival ya llegado, sigue por detrás.
  for (let i = 0; i < 600 && !player.finished; i++) {
    step(race, { [player.id]: GAS });
    assert.equal(texts(race).position, positionText(2));
  }
  assert.ok(player.finished && player.finishTime > rival.finishTime);
  assert.equal(data(race).position, positionOf(race, player.id));
});

test('la posición no mejora con marcha atrás, saltándose checkpoints, rebotando ni al reaparecer (RN-01)', () => {
  const race = openRace();
  const player = race.player;
  const rival = race.participants.find((p) => !p.isPlayer);
  place(race, rival, 60, { lateral: 4 });
  place(race, player, 40, { lateral: -4 });
  step(race);
  assert.equal(data(race).position, 2);
  const stays = (label) => assert.equal(data(race).position, 2, label);

  // Marcha atrás.
  for (let i = 0; i < 120; i++) {
    step(race, { [player.id]: BRAKE });
    stays('marcha atrás');
  }
  // Aparecer más adelante sin haber pasado por los checkpoints.
  const ahead = race.track.length * 0.7;
  const jump = { ...player };
  place(race, jump, ahead);
  Object.assign(player, { x: jump.x, z: jump.z, heading: jump.heading, speed: 10, surfaceSample: null });
  for (let i = 0; i < 60; i++) {
    step(race, { [player.id]: GAS });
    stays('atajo');
  }
  // Rebote contra el límite exterior.
  Object.assign(player, { x: race.scenery.bounds.maxX - 3, z: 0, heading: Math.PI / 2, speed: 10, surfaceSample: null });
  for (let i = 0; i < 60; i++) {
    step(race, { [player.id]: GAS });
    stays('rebote');
  }
  // Destrucción y reaparición.
  wreck(player);
  stays('destruido');
  waitRespawn(race, player);
  assert.equal(player.status, ParticipantStatus.EN_CARRERA);
  stays('reaparecido');
});

test('el contador de vueltas no pasa del total en la última vuelta (RF-044)', () => {
  const race = openRace('llanura', CONFIG, 3);
  const player = race.player;
  place(race, player, race.track.length - 3, { speed: 30, laps: 2 });
  step(race);
  assert.equal(texts(race).lap, `${HUD.lapLabel} 3/3`);
  for (let i = 0; i < 120 && !player.finished; i++) step(race, { [player.id]: GAS });
  assert.ok(player.finished);
  assert.equal(texts(race).lap, `${HUD.lapLabel} 3/3`);
});

test('la velocidad cambia al acelerar, frenar, salirse de la pista y chocar (RF-046)', () => {
  const race = openRace();
  const player = race.player;
  place(race, player, 40);
  run(race, 1, { [player.id]: GAS });
  const fast = data(race).speed;
  assert.ok(fast > 10);
  assert.equal(fast, Math.abs(player.speed));

  run(race, 0.2, { [player.id]: BRAKE });
  assert.ok(data(race).speed < fast, 'al frenar baja');

  // Fuera de la calzada, a la misma velocidad de partida, baja.
  place(race, player, 40, { lateral: race.track.width, speed: 40 });
  run(race, 0.5, { [player.id]: GAS });
  assert.ok(player.offRoad);
  assert.ok(data(race).speed < 40, 'fuera de la pista baja');

  // Contra el límite exterior, a poca velocidad (golpe leve).
  Object.assign(player, { x: race.scenery.bounds.maxX - 3, z: 0, heading: Math.PI / 2, speed: 10, slideX: 0, slideZ: 0 });
  player.surfaceSample = null;
  const before = data(race).speed;
  run(race, 0.3);
  assert.ok(data(race).speed < before, 'al chocar baja');
});

test('con el coche destruido la velocidad es cero (RF-046)', () => {
  const race = openRace();
  const player = race.player;
  place(race, player, 40, { speed: 30 });
  assert.ok(data(race).speed > 0);
  wreck(player);
  step(race, { [player.id]: GAS });
  assert.equal(texts(race).speed, `0 ${HUD.speed.unit}`);
});

test('la velocidad es la real sobre la pista: sin signo marcha atrás y con el deslizamiento de un golpe (RF-012)', () => {
  const car = { heading: 0, speed: -5, slideX: 0, slideZ: 0 };
  assert.equal(groundSpeed(car), 5);
  assert.equal(groundSpeed({ ...car, speed: 3, slideX: 4 }), 5);
  assert.equal(groundSpeed({ ...car, speed: 0, slideX: 0, slideZ: -2 }), 2);
});

test('la velocidad se convierte con el factor y la unidad de la configuración y se redondea', () => {
  const race = openRace();
  place(race, race.player, 40, { speed: 20 });
  assert.equal(texts(race).speed, `${Math.round(20 * HUD.speed.factor)} ${HUD.speed.unit}`);
  const other = { ...HUD, speed: { unit: 'mph', factor: 2.23694, format: '{unit}: {speed}' } };
  assert.equal(texts(race, other).speed, 'mph: 45');
});

test('el tiempo sale de la simulación: no avanza antes de la salida, sin pasos ni en pausa (RF-045)', () => {
  const stateMachine = new GameStateMachine();
  const session = new RaceSession(stateMachine, CONFIG, { random: createSeededRandom(1) });
  stateMachine.openSelection();
  stateMachine.startRace();
  const time = () => texts(session.race).time;
  session.step(DT, {});
  assert.equal(time(), '00:00.00', 'cuenta atrás');
  while (stateMachine.state !== GameState.EN_CARRERA) session.step(DT, {});
  for (let i = 0; i < 90; i++) session.step(DT, {});
  const running = time();
  assert.notEqual(running, '00:00.00');
  session.step(0, {});
  assert.equal(time(), running, 'paso de tiempo cero');
  assert.equal(time(), running, 'leer el HUD no avanza el tiempo');
  stateMachine.transitionTo(GameState.PAUSA);
  session.step(DT, {});
  assert.equal(time(), running, 'en pausa');
});

test('el HUD de la interfaz pinta tal cual los textos que recibe (RNF-05)', () => {
  const element = () => ({
    children: [],
    textContent: '',
    append(...nodes) {
      this.children.push(...nodes);
    },
    setAttribute() {},
  });
  const previous = globalThis.document;
  globalThis.document = { createElement: element };
  try {
    const container = element();
    const hud = new RaceHud(container);
    const race = openRace();
    const shown = texts(race);
    hud.update(shown);
    const all = (node) => [node, ...node.children.flatMap(all)];
    const byClass = Object.fromEntries(all(container).map((node) => [node.className, node.textContent]));
    assert.equal(byClass.hud__position, shown.position);
    assert.equal(byClass.hud__points, shown.points);
    assert.equal(byClass.hud__gap, shown.gap);
    assert.equal(byClass.hud__lap, shown.lap);
    assert.equal(byClass.hud__timer, shown.time);
    assert.equal(byClass.hud__speed, shown.speed);
    assert.equal(byClass.hud__signal, shown.signal);
  } finally {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  }
});

test('con la pausa abierta la señal de salida no se ve, para no quedar debajo del menú (RNF-08)', () => {
  const element = () => ({
    children: [],
    textContent: '',
    append(...nodes) {
      this.children.push(...nodes);
    },
    setAttribute() {},
  });
  const previous = globalThis.document;
  globalThis.document = { createElement: element };
  try {
    const container = element();
    const hud = new RaceHud(container);
    const all = (node) => [node, ...node.children.flatMap(all)];
    const signal = all(container).find((node) => node.className === 'hud__signal');
    hud.update({ ...texts(openRace()), signal: HUD.goLabel });
    hud.setPaused(true);
    assert.equal(signal.hidden, true);
    assert.equal(signal.textContent, HUD.goLabel, 'la señal no se pierde: sigue al reanudar si le queda tiempo');
    hud.setPaused(false);
    assert.equal(signal.hidden, false);
    const others = all(container).filter((node) => node.className?.startsWith('hud__') && node !== signal);
    assert.ok(others.every((node) => !node.hidden), 'el resto del HUD sigue a la vista bajo la pausa');
  } finally {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  }

  // `game.js` oculta la señal al entrar en la pausa y la devuelve al salir (reanudar, reiniciar o abandonar).
  const game = readFileSync(new URL('../src/game.js', import.meta.url), 'utf8');
  const pauseIn = game.slice(game.indexOf('if (to === GameState.PAUSA)'), game.indexOf('pauseMenu.show()'));
  const pauseOut = game.slice(game.indexOf('if (from === GameState.PAUSA)'), game.indexOf('if (to === GameState.PAUSA)'));
  assert.match(pauseIn, /hud\.setPaused\(true\)/);
  assert.match(pauseOut, /hud\.setPaused\(false\)/);
});
