// HUD y minimapa de la contrarreloj (E9, #155; RF-070, RF-071, RF-063 parcial): tiempo restante destacado con el
// aviso de poco tiempo (umbral de la configuración), tramo actual sobre el total, tiempo total, velocidad y puntos,
// sin posición ni diferencia con el líder; y el minimapa de cada ruta entera, abierta, con sus checkpoints, la meta y
// el jugador. En modo Circuito el HUD y el minimapa siguen como en E8. Sin navegador.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CONFIG } from '../src/config/config.js';
import { GameMode } from '../src/logic/gameMode.js';
import { GameState, GameStateMachine } from '../src/logic/gameState.js';
import {
  buildHudData, buildTimeTrialHudData, groundSpeed, hudTexts, raceHudTexts, timeTrialHudTexts,
} from '../src/logic/hudData.js';
import { buildMinimapLayout, minimapMarkers } from '../src/logic/minimap.js';
import { createProgress } from '../src/logic/progress.js';
import { ClockPhase, formatRaceTime } from '../src/logic/raceClock.js';
import { RaceSession } from '../src/logic/raceSession.js';
import { createSeededRandom } from '../src/logic/random.js';
import { createRaceFromSetup, defaultRaceSetup } from '../src/logic/raceSetup.js';
import { routeDefinitions } from '../src/logic/routeCatalog.js';
import { createTimeTrial, stepTimeTrial } from '../src/logic/timeTrial.js';
import { stepTimeTrialClock } from '../src/logic/timeTrialClock.js';
import { forwardOf, pointAtDistance, routeSectionCount } from '../src/logic/track.js';
import { RaceHud } from '../src/ui/raceHud.js';
import { RaceMinimap } from '../src/ui/raceMinimap.js';
import { DT, NONE } from './helpers/accidents.js';
import { allElements, findByClass, withFakeDocument } from './helpers/fakeDocument.js';

const HUD = CONFIG.ui.hud;
const MINIMAP = CONFIG.ui.minimap;
const ROUTES = routeDefinitions(CONFIG);
const GAS = Object.freeze({ ...NONE, accelerate: true });
const COUNTDOWN_STEPS = Math.ceil((CONFIG.race.countdown.steps * CONFIG.race.countdown.stepDuration) / DT) + 1;
const EPS = 1e-9;

const dataOf = (trial, config = CONFIG) => buildTimeTrialHudData(trial, config);
const textsOf = (trial) => raceHudTexts(trial, CONFIG);
const remainingText = (seconds) => HUD.timeTrial.remaining.format.replace('{seconds}', seconds);
const sectionText = (section, total) =>
  HUD.timeTrial.sectionFormat.replace('{section}', section).replace('{total}', total);

/** Contrarreloj sin sesión, ya con la salida dada. */
function runningTrial(routeId = 'acantilado') {
  const trial = createTimeTrial(CONFIG, 'trueno', routeId);
  for (let i = 0; i < COUNTDOWN_STEPS; i++) stepTimeTrial(trial, { player: NONE }, DT, CONFIG);
  assert.equal(trial.clock.phase, ClockPhase.RUNNING);
  // Sin tráfico: desde #157 es sólido y estorbaría lo que se prueba aquí (sus choques, en `trafficCollisions.test.js`).
  trial.traffic.vehicles = [];
  trial.traffic.density = 0;
  return trial;
}

/** Coloca al jugador a `along` metros de la ruta, mirando hacia la meta (`reverse`: hacia la salida). */
function placePlayer(trial, along, { reverse = false } = {}) {
  const center = pointAtDistance(trial.track, along);
  Object.assign(trial.player, {
    x: center.x, z: center.z, heading: center.heading + (reverse ? Math.PI : 0), speed: 1, surfaceSample: null,
  });
}

/** Lleva al jugador metro a metro de `from` a `to` (hacia atrás si `to < from`), un paso por metro. */
function drive(trial, from, to) {
  const sign = Math.sign(to - from);
  for (let d = from; sign * (to - d) >= 0 && !trial.player.finished; d += sign) {
    placePlayer(trial, d, { reverse: sign < 0 });
    stepTimeTrial(trial, { player: NONE }, DT, CONFIG);
  }
}

/** Reloj con exactamente `remaining` segundos, sin tocar el resto del estado. */
const withRemaining = (trial, remaining) => {
  trial.timer = { ...trial.timer, remaining };
  return trial;
};

// --- Configuración ------------------------------------------------------------------------------------------

test('el umbral del aviso de poco tiempo y los textos del HUD de contrarreloj están en la configuración', () => {
  assert.equal(CONFIG.timeTrial.lowTimeThreshold, 10, 'propuesta: por debajo de 10 s');
  const { remaining, sectionFormat, totalTimeFormat } = HUD.timeTrial;
  assert.match(remaining.format, /\{seconds\}/);
  assert.ok(Number.isInteger(remaining.decimals) && remaining.decimals >= 0);
  assert.match(sectionFormat, /\{section\}.*\{total\}/);
  assert.match(totalTimeFormat, /\{time\}/);
});

// --- Datos y textos del HUD --------------------------------------------------------------------------------

test('el HUD de contrarreloj muestra tiempo restante, tramo, velocidad con su unidad, tiempo total y puntos (RF-070)', () => {
  const trial = runningTrial();
  for (let i = 0; i < 90; i++) stepTimeTrial(trial, { player: GAS }, DT, CONFIG);
  const data = dataOf(trial);
  assert.equal(data.remaining, trial.timer.remaining);
  assert.equal(data.time, trial.timer.elapsed);
  assert.equal(data.speed, groundSpeed(trial.player));
  assert.ok(data.speed > 0, 'el coche avanza');
  assert.equal(data.points, 0, 'sin tramos completados ni accidentes, cero puntos (RN-10)');

  const texts = textsOf(trial);
  assert.deepEqual(texts, timeTrialHudTexts(data, HUD));
  const { decimals, decimalSeparator } = HUD.timeTrial.remaining;
  const shown = (Math.floor(trial.timer.remaining * 10 ** decimals) / 10 ** decimals).toFixed(decimals);
  assert.equal(texts.remaining, remainingText(shown.replace('.', decimalSeparator)));
  assert.equal(texts.section, sectionText(1, CONFIG.timeTrial.sectionCount));
  assert.equal(texts.time, HUD.timeTrial.totalTimeFormat.replace('{time}', formatRaceTime(trial.timer.elapsed)));
  assert.equal(texts.speed, `${Math.round(data.speed * HUD.speed.factor)} ${HUD.speed.unit}`);
  assert.equal(texts.points, HUD.pointsFormat.replace('{points}', '0'));
  for (const key of ['remaining', 'section', 'time', 'speed', 'points']) assert.notEqual(texts[key], '', key);
});

test('el HUD de contrarreloj no muestra posición, diferencia con el líder ni vueltas (RF-070)', () => {
  const trial = runningTrial();
  const data = dataOf(trial);
  for (const key of ['position', 'total', 'gap', 'progress', 'totalLaps']) assert.equal(key in data, false, key);
  const texts = textsOf(trial);
  assert.equal(texts.position, '');
  assert.equal(texts.gap, '');
  assert.equal(texts.lap, '');
});

test('antes de la salida: tiempo inicial de la ruta, tramo 1, tiempo total cero y la cuenta atrás', () => {
  for (const route of ROUTES) {
    const trial = createTimeTrial(CONFIG, 'rayo', route.id);
    for (let i = 0; i < 10; i++) stepTimeTrial(trial, { player: GAS }, DT, CONFIG);
    const data = dataOf(trial);
    assert.equal(data.remaining, CONFIG.timeTrial.initialTime[route.id], route.id);
    assert.equal(data.section, 1);
    assert.equal(data.totalSections, CONFIG.timeTrial.sectionCount);
    assert.equal(data.time, 0);
    assert.equal(data.lowTime, false);
    assert.equal(textsOf(trial).signal, String(CONFIG.race.countdown.steps));
  }
});

test('el tramo es «tramos completados + 1» y sube al cruzar cada checkpoint válido, sin pasar del total (RF-063)', () => {
  const trial = runningTrial('pinar');
  const { checkpoints, finish } = trial.track;
  const total = routeSectionCount(trial.track);
  assert.equal(total, CONFIG.timeTrial.sectionCount);
  let from = trial.track.start.distance;
  checkpoints.forEach((gate, index) => {
    drive(trial, from, gate.distance - 2);
    assert.equal(dataOf(trial).section, index + 1, `antes del checkpoint ${index + 1}`);
    drive(trial, gate.distance - 1, gate.distance + 2);
    assert.equal(dataOf(trial).section, index + 2, `tras el checkpoint ${index + 1}`);
    assert.equal(textsOf(trial).section, sectionText(index + 2, total));
    from = gate.distance + 3;
  });
  drive(trial, from, finish.distance + 2);
  assert.equal(trial.player.finished, true, 'ruta completada');
  assert.equal(trial.timer.sections, total);
  assert.equal(dataOf(trial).section, total, 'sin pasar del total al cruzar la meta');
});

test('el tramo no sube al retroceder sobre un checkpoint ni al saltárselo (RN-08)', () => {
  const trial = runningTrial();
  const [first, second] = trial.track.checkpoints;
  drive(trial, trial.track.start.distance, first.distance + 3);
  assert.equal(dataOf(trial).section, 2);
  // Marcha atrás sobre el checkpoint y de nuevo hacia delante: el mismo tramo.
  drive(trial, first.distance + 3, first.distance - 3);
  drive(trial, first.distance - 3, first.distance + 3);
  assert.equal(dataOf(trial).section, 2);
  // Aparece pasado el segundo sin cruzarlo: no cuenta.
  placePlayer(trial, second.distance + 20);
  trial.player.progress = createProgress(trial.track, trial.player);
  stepTimeTrial(trial, { player: NONE }, DT, CONFIG);
  assert.equal(dataOf(trial).section, 2);
});

test('el tramo sale del reloj: un checkpoint que suma tiempo es un tramo completado', () => {
  const total = routeSectionCount(runningTrial().track);
  for (let crossed = 0; crossed <= total + 1; crossed++) {
    const copy = runningTrial();
    copy.timer = stepTimeTrialClock(copy.timer, DT, { checkpoints: Math.min(crossed, total - 1), finish: crossed >= total });
    assert.equal(dataOf(copy).section, Math.min(copy.timer.sections + 1, total), `${crossed} puertas`);
    assert.ok(dataOf(copy).section <= total);
  }
});

test('el aviso de poco tiempo se activa por debajo del umbral configurado, no en el umbral (RF-070)', () => {
  const threshold = CONFIG.timeTrial.lowTimeThreshold;
  const trial = runningTrial();
  const low = (remaining) => dataOf(withRemaining(trial, remaining)).lowTime;
  assert.equal(low(threshold + 5), false);
  assert.equal(low(threshold + 0.01), false);
  assert.equal(low(threshold), false, 'justo en el umbral, todavía no');
  assert.equal(low(threshold - 0.01), true);
  assert.equal(low(1), true);
  assert.equal(low(0), true);
  assert.equal(textsOf(withRemaining(trial, threshold - 1)).lowTime, true, 'llega a los textos del HUD');
  assert.equal(textsOf(withRemaining(trial, threshold + 1)).lowTime, false);
  // El umbral se lee de la configuración.
  const config = { ...CONFIG, timeTrial: { ...CONFIG.timeTrial, lowTimeThreshold: 30 } };
  assert.equal(dataOf(withRemaining(trial, 25), config).lowTime, true);
  assert.equal(dataOf(withRemaining(trial, 25)).lowTime, false);
});

test('el aviso llega solo al bajar el reloj y el tiempo que se ve cruza el umbral a la vez que el aviso', () => {
  const trial = runningTrial('cumbre');
  const threshold = CONFIG.timeTrial.lowTimeThreshold;
  let warned = false;
  while (!trial.player.finished) {
    stepTimeTrial(trial, { player: NONE }, DT, CONFIG);
    const data = dataOf(trial);
    const shown = Number(textsOf(trial).remaining.match(/[\d,]+/)[0].replace(',', '.'));
    assert.ok(shown <= data.remaining + EPS, 'nunca se ve más tiempo del que queda');
    assert.equal(data.lowTime, shown < threshold, `con ${shown} s`);
    if (data.lowTime) warned = true;
    else assert.equal(warned, false, 'sin más tiempo, el aviso no se apaga');
  }
  assert.equal(warned, true);
  assert.equal(textsOf(trial).remaining, remainingText(`0${HUD.timeTrial.remaining.decimalSeparator}0`));
});

test('el tiempo restante se muestra truncado con los decimales y el separador de la configuración', () => {
  const trial = runningTrial();
  const sep = HUD.timeTrial.remaining.decimalSeparator;
  const cases = [[75, '75,0'], [9.96, '9,9'], [9.9, '9,9'], [10, '10,0'], [0.04, '0,0'], [0, '0,0']];
  for (const [remaining, expected] of cases) {
    assert.equal(textsOf(withRemaining(trial, remaining)).remaining, remainingText(expected.replace(',', sep)), `${remaining}`);
  }
  // Una suma de pasos que deja 9,9 como 9,8999… sigue mostrando 9,9.
  assert.equal(textsOf(withRemaining(trial, 10 - 0.1 - 1e-12)).remaining, remainingText(`9${sep}9`));
  const hud = { ...HUD, timeTrial: { ...HUD.timeTrial, remaining: { format: '{seconds}', decimals: 0, decimalSeparator: '.' } } };
  assert.equal(timeTrialHudTexts(dataOf(withRemaining(trial, 9.96)), hud).remaining, '9');
});

test('el tiempo total es el tiempo activo y se congela en la pausa; el tiempo restante también (RF-070)', () => {
  const machine = new GameStateMachine();
  const session = new RaceSession(machine, CONFIG, { random: createSeededRandom(4) });
  machine.openSelection();
  session.selectMode(GameMode.CONTRARRELOJ);
  session.confirmSelection();
  session.confirmSelection();
  session.selectRoute('bahia');
  session.confirmSelection();
  session.confirmSelection();
  for (let i = 0; i < COUNTDOWN_STEPS * 2 && machine.state !== GameState.EN_CARRERA; i++) session.step(DT, { player: GAS });
  for (let i = 0; i < 120; i++) session.step(DT, { player: GAS });
  const before = textsOf(session.race);
  assert.equal(before.time, HUD.timeTrial.totalTimeFormat.replace('{time}', formatRaceTime(session.race.timer.elapsed)));
  assert.ok(session.race.timer.elapsed > 1.9);
  session.pause();
  for (let i = 0; i < 120; i++) session.step(DT, { player: GAS });
  const paused = textsOf(session.race);
  assert.equal(paused.time, before.time);
  assert.equal(paused.remaining, before.remaining);
  assert.equal(paused.section, before.section);
});

test('en modo Circuito el HUD es el de E8: posición, vuelta y diferencia con el líder, sin datos de contrarreloj', () => {
  const race = createRaceFromSetup(CONFIG, defaultRaceSetup(CONFIG), createSeededRandom(1));
  const texts = raceHudTexts(race, CONFIG);
  assert.deepEqual(texts, hudTexts(buildHudData(race, CONFIG.race.countdown), HUD));
  assert.match(texts.position, /\/10$/);
  assert.notEqual(texts.lap, '');
  assert.notEqual(texts.gap, '');
  assert.equal(texts.remaining, '');
  assert.equal(texts.section, '');
  assert.equal(texts.lowTime, false);
});

// --- HUD en la interfaz -------------------------------------------------------------------------------------

test('la interfaz pinta el tiempo restante, el tramo y el tiempo total, y cambia de aspecto con el aviso', () => {
  withFakeDocument((container) => {
    const hud = new RaceHud(container);
    const trial = runningTrial();
    const text = (className) => findByClass(container, className)[0].textContent;
    hud.update(textsOf(trial));
    const [remaining] = findByClass(container, 'hud__remaining');
    assert.equal(remaining.textContent, textsOf(trial).remaining);
    assert.equal(text('hud__section'), textsOf(trial).section);
    assert.equal(text('hud__timer'), textsOf(trial).time);
    assert.equal(text('hud__speed'), textsOf(trial).speed);
    assert.equal(text('hud__points'), textsOf(trial).points);
    assert.equal(text('hud__position'), '');
    assert.equal(text('hud__gap'), '');
    assert.equal(remaining.className.includes('hud__remaining--low'), false);

    hud.update(textsOf(withRemaining(trial, CONFIG.timeTrial.lowTimeThreshold - 1)));
    assert.equal(remaining.className, 'hud__remaining hud__remaining--low', 'aviso de poco tiempo');
    hud.update(textsOf(withRemaining(trial, CONFIG.timeTrial.lowTimeThreshold + 20)));
    assert.equal(remaining.className, 'hud__remaining', 'sin aviso (p. ej. otra partida)');

    // En Circuito no hay tiempo restante ni tramo (texto vacío: no se ven).
    hud.update(raceHudTexts(createRaceFromSetup(CONFIG, defaultRaceSetup(CONFIG), createSeededRandom(1)), CONFIG));
    assert.equal(remaining.textContent, '');
    assert.equal(text('hud__section'), '');
    assert.equal(remaining.className, 'hud__remaining');
  });
});

test('el tiempo restante es el dato más destacado del HUD y el aviso tiene su propio aspecto (styles.css)', () => {
  const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  // Todas las declaraciones de las reglas cuyo selector termina en `selector` (también en listas de selectores).
  const rule = (selector) => {
    const pattern = new RegExp(`(^|\\n)${selector.replace(/[.]/g, '\\.')} \\{([^}]*)\\}`, 'g');
    const bodies = [...css.matchAll(pattern)].map((match) => match[2]);
    assert.ok(bodies.length > 0, `styles.css tiene ${selector}`);
    return bodies.join('\n');
  };
  // Tamaños con clamp(mínimo, preferido, máximo): el del tiempo restante es mayor que el de los demás datos. Un
  // tamaño puede venir de una variable (el del tiempo restante se declara en `.hud`, porque lo usa también la señal).
  const variables = (body) => body.replace(/var\((--[\w-]+)\)/g, (_, name) => css.match(new RegExp(`${name}: ([^;]+);`))[1]);
  const sizes = (body) => variables(body).match(/font-size: clamp\(([\d.]+)rem, ([\d.]+)vmin, ([\d.]+)rem\)/).slice(1).map(Number);
  const remaining = sizes(rule('.hud__remaining'));
  for (const other of [sizes(rule('.hud__speed')), sizes(rule('.hud__panel'))]) {
    remaining.forEach((value, i) => assert.ok(value > other[i], `${remaining} frente a ${other}`));
  }
  const low = rule('.hud__remaining--low');
  assert.match(low, /background: var\(--hud-warning-bg\)/);
  assert.match(low, /color: var\(--hud-warning-text\)/);
  assert.match(low, /animation:/);
});

// --- Minimapa ------------------------------------------------------------------------------------------------

const reach = (kind) => kind.radius + kind.outlineWidth / 2;

function assertInside(point, margin, label) {
  for (const value of [point.x, point.y]) {
    assert.ok(value >= margin - EPS && value <= MINIMAP.size - margin + EPS, `${label}: ${value} fuera del minimapa`);
  }
}

test('el minimapa de cada ruta la muestra entera, abierta y sin recortar (RF-071)', () => {
  assert.equal(ROUTES.length, 4);
  for (const route of ROUTES) {
    const trial = createTimeTrial(CONFIG, 'rayo', route.id);
    const layout = buildMinimapLayout(trial, MINIMAP);
    assert.equal(layout.closed, false, `${route.id}: ruta abierta`);
    assert.equal(layout.road.length, trial.track.points.length, `${route.id}: trazado completo`);
    for (const point of layout.road) assertInside(point, layout.roadWidth / 2, route.id);
    // Referenciado a las coordenadas de la ruta: cada punto, en su sitio.
    trial.track.points.forEach(({ x, z }, i) => {
      const expected = layout.transform.toMap(x, z);
      assert.ok(Math.hypot(layout.road[i].x - expected.x, layout.road[i].y - expected.y) < EPS);
    });
    // Se ajusta a la extensión de la ruta: su dimensión mayor ocupa buena parte del cuadrado.
    const span = (key) => Math.max(...layout.road.map((p) => p[key])) - Math.min(...layout.road.map((p) => p[key]));
    assert.ok(Math.max(span('x'), span('y')) > MINIMAP.size * 0.6, `${route.id}: se ve grande`);
    // Cualquier punto del límite (de donde no sale el coche) deja el marcador del jugador entero.
    const { minX, maxX, minZ, maxZ } = trial.scenery.bounds;
    for (const x of [minX, maxX]) {
      for (const z of [minZ, maxZ]) assertInside(layout.transform.toMap(x, z), reach(MINIMAP.player), route.id);
    }
  }
});

test('el minimapa de cada ruta tiene sus checkpoints en orden y la meta, cruzando la calzada (RF-071, RF-063)', () => {
  for (const route of ROUTES) {
    const trial = createTimeTrial(CONFIG, 'rayo', route.id);
    const layout = buildMinimapLayout(trial, MINIMAP);
    const gates = [...trial.track.checkpoints, trial.track.finish];
    assert.deepEqual(
      layout.gates.map((gate) => gate.kind),
      [...trial.track.checkpoints.map(() => 'checkpoint'), 'finish'],
      route.id,
    );
    assert.equal(layout.gates.length, routeSectionCount(trial.track));
    layout.gates.forEach((line, i) => {
      const gate = gates[i];
      const center = layout.transform.toMap(gate.x, gate.z);
      const mid = { x: (line.from.x + line.to.x) / 2, y: (line.from.y + line.to.y) / 2 };
      assert.ok(Math.hypot(mid.x - center.x, mid.y - center.y) < EPS, `${route.id}: puerta ${i} en su sitio`);
      // Perpendicular al recorrido y más larga que la calzada dibujada.
      const dx = line.to.x - line.from.x;
      const dy = line.to.y - line.from.y;
      const forward = forwardOf(gate.heading);
      assert.ok(Math.abs(dx * forward.x + dy * forward.z) < 1e-6, `${route.id}: puerta ${i} cruza la calzada`);
      assert.ok(Math.hypot(dx, dy) >= layout.roadWidth + 2 * MINIMAP.gates.overhang - EPS);
      assertInside(line.from, 0, `${route.id}: puerta ${i}`);
      assertInside(line.to, 0, `${route.id}: puerta ${i}`);
    });
  }
});

test('el minimapa de la ruta tiene un solo marcador, el del jugador, en su sitio real (RF-071)', () => {
  const trial = runningTrial('bahia');
  const { transform } = buildMinimapLayout(trial, MINIMAP);
  const before = minimapMarkers(trial, transform);
  assert.equal(before.length, 1);
  assert.equal(before[0].isPlayer, true);
  for (let i = 0; i < 90; i++) stepTimeTrial(trial, { player: GAS }, DT, CONFIG);
  const [marker] = minimapMarkers(trial, transform);
  const expected = transform.toMap(trial.player.x, trial.player.z);
  assert.ok(Math.hypot(marker.x - expected.x, marker.y - expected.y) < EPS);
  assert.ok(Math.hypot(marker.x - before[0].x, marker.y - before[0].y) > 0, 'sigue al coche');
});

test('en modo Circuito el minimapa es el de E8: trazado cerrado, sin puertas y diez marcadores', () => {
  const race = createRaceFromSetup(CONFIG, defaultRaceSetup(CONFIG), createSeededRandom(1));
  const layout = buildMinimapLayout(race, MINIMAP);
  assert.equal(layout.closed, true);
  assert.deepEqual(layout.gates, []);
  assert.equal(minimapMarkers(race, layout.transform).length, 10);
});

test('la interfaz dibuja la ruta abierta con sus puertas y el jugador, y reutiliza los elementos al cambiar de modo', () => {
  withFakeDocument((container) => {
    const minimap = new RaceMinimap(container, MINIMAP);
    const [root] = container.children;
    const svg = root.children[0];
    const visible = (className) =>
      findByClass(root, className).filter((element) => element.attributes.display !== 'none');
    const draw = (race) => {
      const layout = buildMinimapLayout(race, MINIMAP);
      minimap.setLayout(layout);
      minimap.update(minimapMarkers(race, layout.transform));
      return layout;
    };

    const trial = createTimeTrial(CONFIG, 'rayo', 'acantilado');
    const layout = draw(trial);
    const path = allElements(root).find((element) => element.tagName === 'path');
    assert.equal(path.attributes.d.endsWith(' Z'), false, 'ruta sin cerrar');
    assert.equal(path.attributes.d.split(' L ').length, trial.track.points.length);
    assert.equal(svg.attributes['aria-label'], MINIMAP.routeLabel);
    const checkpoints = visible('minimap__gate--checkpoint');
    const finish = visible('minimap__gate--finish');
    assert.equal(checkpoints.length, trial.track.checkpoints.length);
    assert.equal(finish.length, 1);
    assert.equal(checkpoints[0].attributes.stroke, MINIMAP.gates.checkpoint.color);
    assert.equal(finish[0].attributes.stroke, MINIMAP.gates.finish.color);
    assert.equal(Number(finish[0].attributes.x1), Math.round(layout.gates.at(-1).from.x * 100) / 100);
    const outlines = visible('minimap__gate-outline');
    assert.equal(outlines.length, layout.gates.length, 'cada raya con su borde oscuro');
    assert.ok(outlines.every((outline) => outline.attributes.stroke === MINIMAP.gates.checkpoint.outlineColor));
    const markers = findByClass(root, 'minimap__marker');
    assert.equal(markers.length, 1);
    assert.equal(markers[0].attributes.fill, MINIMAP.player.color, 'marcador del jugador');
    // Las puertas quedan por debajo de los marcadores.
    const order = allElements(svg);
    assert.ok(order.indexOf(finish[0]) < order.indexOf(markers[0]));

    // Circuito: cerrado, sin puertas visibles, diez marcadores.
    const count = allElements(root).length;
    draw(createRaceFromSetup(CONFIG, defaultRaceSetup(CONFIG), createSeededRandom(1)));
    assert.ok(path.attributes.d.endsWith(' Z'));
    assert.equal(svg.attributes['aria-label'], MINIMAP.label);
    assert.equal(visible('minimap__gate').length, 0);
    assert.equal(findByClass(root, 'minimap__marker').length, 10);

    // Otra ruta: las mismas rayas, sin crear ni acumular.
    const lines = allElements(root).filter((element) => element.tagName === 'line');
    draw(createTimeTrial(CONFIG, 'rayo', 'cumbre'));
    assert.deepEqual(allElements(root).filter((element) => element.tagName === 'line'), lines);
    assert.equal(allElements(root).length, count, 'mismos elementos que con la primera ruta');
    assert.equal(visible('minimap__gate').length, routeSectionCount(createTimeTrial(CONFIG, 'rayo', 'cumbre').track));
  });
});
