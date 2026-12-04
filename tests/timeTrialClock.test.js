// Reloj de tiempo restante de la contrarreloj (E9; RF-064…RF-067, RN-08, RN-09, RN-11 parcial, CA-11 y CA-12
// parciales, CA-13): arranque tras la cuenta atrás, descuento con el tiempo activo (también destruido), pausa,
// suma única por checkpoint, checkpoints omitidos o en sentido contrario, tope, fin por tiempo agotado y por ruta
// completada (con el caso límite del mismo paso), avisos visual y sonoro y resultados. Sin navegador.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config/config.js';
import { GameMode } from '../src/logic/gameMode.js';
import { GameState, GameStateMachine } from '../src/logic/gameState.js';
import { raceHudTexts } from '../src/logic/hudData.js';
import { createProgress } from '../src/logic/progress.js';
import { ParticipantStatus } from '../src/logic/race.js';
import { ClockPhase, formatRaceTime } from '../src/logic/raceClock.js';
import { RaceSession } from '../src/logic/raceSession.js';
import { RaceSoundCues, SoundCue } from '../src/logic/raceSoundCues.js';
import { createSeededRandom } from '../src/logic/random.js';
import { routeDefinitions } from '../src/logic/routeCatalog.js';
import { createTimeTrial, stepTimeTrial } from '../src/logic/timeTrial.js';
import {
  TimeTrialOutcome, checkpointNotice, createTimeTrialClock, routeTimes, stepTimeTrialClock,
} from '../src/logic/timeTrialClock.js';
import { buildTimeTrialResults, timeTrialResultsTexts } from '../src/logic/timeTrialResults.js';
import { pointAtDistance } from '../src/logic/track.js';
import { crashIntoRocks } from '../src/dev/perfScenario.js';
import { ResultsScreen } from '../src/ui/resultsScreen.js';
import { DT, NONE } from './helpers/accidents.js';
import { findByClass, withFakeDocument } from './helpers/fakeDocument.js';

const ROUTES = routeDefinitions(CONFIG);
const GAS = Object.freeze({ ...NONE, accelerate: true });
const COUNTDOWN_STEPS = Math.ceil((CONFIG.race.countdown.steps * CONFIG.race.countdown.stepDuration) / DT) + 1;
const EPS = 1e-9;
const MAX = CONFIG.timeTrial.maxRemainingTime;

/** Reloj de prueba: 10 s iniciales, +5 s por checkpoint y tope de 20 s. */
const clockOf = (remaining = 10) => ({ ...createTimeTrialClock({ initialTime: 10, checkpointBonus: 5 }, 20), remaining });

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
function placePlayer(trial, along, { speed = 1, reverse = false } = {}) {
  const center = pointAtDistance(trial.track, along);
  Object.assign(trial.player, {
    x: center.x, z: center.z, heading: center.heading + (reverse ? Math.PI : 0), speed, surfaceSample: null,
  });
}

/** Lleva al jugador metro a metro de `from` a `to` (hacia atrás si `to < from`), un paso por metro. */
function drive(trial, from, to, step = (t) => stepTimeTrial(t, { player: NONE }, DT, CONFIG)) {
  const sign = Math.sign(to - from);
  for (let d = from; sign * (to - d) >= 0 && !trial.player.finished; d += sign) {
    placePlayer(trial, d, { reverse: sign < 0 });
    step(trial);
  }
}

/** Deja al jugador en `along` como si hubiera llegado ahí sin cruzar nada válido (p. ej. atajando). */
function teleport(trial, along) {
  placePlayer(trial, along);
  trial.player.progress = createProgress(trial.track, trial.player);
}

function createSession() {
  const machine = new GameStateMachine();
  const session = new RaceSession(machine, CONFIG, { random: createSeededRandom(3) });
  machine.openSelection();
  session.selectMode(GameMode.CONTRARRELOJ);
  session.confirmSelection();
  session.confirmSelection();
  session.selectRoute('cumbre');
  session.confirmSelection();
  session.confirmSelection();
  for (let i = 0; i < COUNTDOWN_STEPS * 2 && machine.state !== GameState.EN_CARRERA; i++) session.step(DT, { player: GAS });
  assert.equal(machine.state, GameState.EN_CARRERA);
  return { machine, session };
}

// ---------------------------------------------------------------------------------------------------------
// Configuración (RN-11 parcial).

test('tiempo inicial, bonificación por checkpoint y tope están en la configuración con las propuestas (RN-11)', () => {
  assert.deepEqual(CONFIG.timeTrial.initialTime, { bahia: 75, pinar: 65, acantilado: 60, cumbre: 55 });
  assert.deepEqual(CONFIG.timeTrial.checkpointBonus, { bahia: 30, pinar: 25, acantilado: 20, cumbre: 18 });
  assert.equal(MAX, 99);
  // Una entrada por ruta; más difícil, menos tiempo y menos bonificación.
  const order = ['veryEasy', 'easy', 'medium', 'hard'];
  const sorted = [...ROUTES].sort((a, b) => order.indexOf(a.difficulty) - order.indexOf(b.difficulty));
  const times = sorted.map((route) => routeTimes(CONFIG.timeTrial, route.id));
  for (let i = 1; i < times.length; i++) {
    assert.ok(times[i].initialTime < times[i - 1].initialTime);
    assert.ok(times[i].checkpointBonus < times[i - 1].checkpointBonus);
  }
  assert.throws(() => routeTimes(CONFIG.timeTrial, 'desierto'), /no tiene tiempo inicial/);
  // La partida usa los de su ruta, leídos de la configuración.
  const config = structuredClone(CONFIG);
  config.timeTrial.initialTime.pinar = 42;
  config.timeTrial.checkpointBonus.pinar = 7;
  const trial = createTimeTrial(config, 'rayo', 'pinar');
  assert.equal(trial.timer.remaining, 42);
  assert.equal(trial.timer.checkpointBonus, 7);
});

// ---------------------------------------------------------------------------------------------------------
// Reloj aislado.

test('el reloj solo baja con tiempo activo: sin tiempo (antes de la salida o en pausa) no cambia (RN-09)', () => {
  const clock = clockOf();
  assert.equal(stepTimeTrialClock(clock, 0), clock);
  assert.equal(stepTimeTrialClock(clock, -1), clock);
  const later = stepTimeTrialClock(clock, 1.5);
  assert.equal(later.remaining, 8.5);
  assert.equal(later.elapsed, 1.5);
  assert.equal(later.outcome, null);
  assert.equal(clock.remaining, 10, 'no modifica el estado recibido');
});

test('cada checkpoint válido suma la bonificación una vez y cuenta un tramo; el tope nunca se supera', () => {
  let clock = stepTimeTrialClock(clockOf(), 1, { checkpoints: 1 });
  assert.equal(clock.remaining, 14);
  assert.equal(clock.checkpoints, 1);
  assert.equal(clock.sections, 1);
  assert.deepEqual(clock.lastBonus, { bonus: 5, at: 1 });
  clock = stepTimeTrialClock(clock, 1);
  assert.equal(clock.remaining, 13, 'sin cruce no suma');
  // Tope: 18 - 1 + 5 = 22 se queda en 20; el aviso dice lo que se ha sumado de verdad.
  clock = stepTimeTrialClock(clockOf(18), 1, { checkpoints: 1 });
  assert.equal(clock.remaining, 20);
  assert.equal(clock.lastBonus.bonus, 3);
  // El tiempo inicial tampoco pasa del tope.
  assert.equal(createTimeTrialClock({ initialTime: 150, checkpointBonus: 5 }, MAX).remaining, MAX);
});

test('al llegar a cero termina por «Tiempo agotado» y el tiempo total es justo el instante del cero (RF-066)', () => {
  let clock = clockOf();
  clock = stepTimeTrialClock(clock, 9.75);
  assert.equal(clock.outcome, null);
  clock = stepTimeTrialClock(clock, 0.5);
  assert.equal(clock.outcome, TimeTrialOutcome.TIME_UP);
  assert.equal(clock.remaining, 0);
  assert.ok(Math.abs(clock.elapsed - 10) < EPS, `total ${clock.elapsed}`);
  // Terminada, ya no cambia: ni el tiempo ni los cruces.
  assert.equal(stepTimeTrialClock(clock, 1, { checkpoints: 1, finish: true }), clock);
});

test('cruzar la meta con tiempo termina por «Ruta completada» y congela el tiempo total (RF-067)', () => {
  let clock = stepTimeTrialClock(clockOf(), 2, { checkpoints: 1 });
  clock = stepTimeTrialClock(clock, 1, { finish: true });
  assert.equal(clock.outcome, TimeTrialOutcome.ROUTE_COMPLETED);
  assert.equal(clock.elapsed, 3);
  assert.equal(clock.sections, 2, 'el checkpoint y la meta');
  assert.equal(clock.checkpoints, 1, 'la meta no suma tiempo');
  assert.equal(stepTimeTrialClock(clock, 5), clock, 'el tiempo total queda congelado');
});

test('caso límite: si en el mismo paso se cruza la meta y el reloj llega a cero, la ruta queda completada (supuesto)', () => {
  const clock = stepTimeTrialClock(clockOf(0.01), DT, { finish: true });
  assert.equal(clock.outcome, TimeTrialOutcome.ROUTE_COMPLETED);
  assert.equal(clock.remaining, 0);
  assert.equal(clock.elapsed, DT);
  // Igual con un checkpoint en el paso en que se acabaría el tiempo: suma y sigue.
  const saved = stepTimeTrialClock(clockOf(0.01), DT, { checkpoints: 1 });
  assert.equal(saved.outcome, null);
  assert.equal(saved.remaining, 5);
});

test('el aviso de checkpoint dura el tiempo configurado de tiempo activo (RF-065)', () => {
  const { duration } = CONFIG.ui.hud.checkpointNotice;
  assert.ok(duration > 0);
  let clock = clockOf();
  assert.equal(checkpointNotice(clock, duration), null);
  clock = stepTimeTrialClock(clock, 1, { checkpoints: 1 });
  assert.equal(checkpointNotice(clock, duration), 5);
  clock = stepTimeTrialClock(clock, duration - 0.1);
  assert.equal(checkpointNotice(clock, duration), 5);
  clock = stepTimeTrialClock(clock, 0.1);
  assert.equal(checkpointNotice(clock, duration), null);
});

// ---------------------------------------------------------------------------------------------------------
// En la partida.

test('el reloj arranca con el tiempo de la ruta al terminar la cuenta atrás y no baja antes (RF-064)', () => {
  for (const route of ROUTES) {
    const trial = createTimeTrial(CONFIG, 'jade', route.id);
    const { initialTime } = routeTimes(CONFIG.timeTrial, route.id);
    assert.equal(trial.timer.remaining, initialTime);
    while (trial.clock.phase === ClockPhase.COUNTDOWN) {
      stepTimeTrial(trial, { player: GAS }, DT, CONFIG);
      if (trial.clock.phase === ClockPhase.COUNTDOWN) assert.equal(trial.timer.remaining, initialTime, 'quieto en la cuenta atrás');
    }
    // En el paso de la salida baja solo lo que sobra de él tras la señal.
    assert.ok(Math.abs(trial.timer.remaining - (initialTime - trial.clock.raceTime)) < EPS);
    assert.ok(Math.abs(trial.timer.elapsed - trial.clock.raceTime) < EPS);
  }
});

test('el reloj baja con el tiempo activo, al ritmo de la simulación y sin depender de los FPS (RN-09)', () => {
  const trial = runningTrial();
  const start = trial.timer.remaining;
  for (let i = 0; i < 120; i++) stepTimeTrial(trial, { player: GAS }, DT, CONFIG);
  assert.ok(Math.abs(start - trial.timer.remaining - 2) < 1e-6);
  const slow = runningTrial();
  const slowStart = slow.timer.remaining;
  for (let i = 0; i < 60; i++) stepTimeTrial(slow, { player: GAS }, 1 / 30, CONFIG);
  assert.ok(Math.abs(slowStart - slow.timer.remaining - 2) < 1e-6);
});

test('el reloj no baja en la pausa y sigue al reanudar (RN-09)', () => {
  const { session } = createSession();
  for (let i = 0; i < 30; i++) session.step(DT, { player: GAS });
  assert.equal(session.pause(), true);
  const frozen = { ...session.race.timer };
  for (let i = 0; i < 600; i++) session.step(DT, { player: GAS });
  assert.deepEqual(session.race.timer, frozen);
  session.resume();
  for (let i = 0; i < 60; i++) session.step(DT, { player: GAS });
  assert.ok(Math.abs(frozen.remaining - session.race.timer.remaining - 1) < 1e-6);
});

test('el reloj sigue bajando con el jugador destruido: es el coste del accidente (RN-09)', () => {
  const trial = runningTrial();
  crashIntoRocks(trial, [trial.player], () => stepTimeTrial(trial, { player: NONE }, DT, CONFIG), CONFIG);
  assert.equal(trial.player.status, ParticipantStatus.DESTRUIDO);
  const before = trial.timer.remaining;
  let steps = 0;
  while (trial.player.status === ParticipantStatus.DESTRUIDO) {
    stepTimeTrial(trial, { player: GAS }, DT, CONFIG);
    steps += 1;
  }
  assert.ok(steps * DT >= CONFIG.destruction.lockDuration - DT);
  assert.ok(Math.abs(before - trial.timer.remaining - steps * DT) < 1e-6, 'baja todo el bloqueo');
});

test('cruzar un checkpoint en orden suma la bonificación una vez; volver a cruzarlo, no (RN-08, RF-065)', () => {
  const trial = runningTrial();
  const { checkpointBonus } = routeTimes(CONFIG.timeTrial, 'acantilado');
  const gate = trial.track.checkpoints[0].distance;
  drive(trial, gate - 30, gate - 2);
  const before = trial.timer.remaining;
  drive(trial, gate - 1, gate + 5);
  assert.equal(trial.timer.checkpoints, 1);
  assert.equal(trial.timer.sections, 1);
  const crossing = trial.timer.remaining;
  assert.ok(Math.abs(crossing - (before + checkpointBonus - 7 * DT)) < 1e-6, `${crossing}`);
  // Atrás y otra vez adelante sobre el mismo checkpoint: no suma.
  drive(trial, gate + 4, gate - 5);
  drive(trial, gate - 4, gate + 5);
  assert.equal(trial.timer.checkpoints, 1);
  assert.ok(trial.timer.remaining < crossing, 'solo baja');
});

test('un checkpoint cruzado marcha atrás o saltado no suma tiempo ni tramos (RN-08, CA-13)', () => {
  // En sentido contrario: desde más allá del primer checkpoint, sin haberlo cruzado, hacia la salida.
  const reverse = runningTrial();
  const first = reverse.track.checkpoints[0].distance;
  teleport(reverse, first + 10);
  const start = reverse.timer.remaining;
  drive(reverse, first + 10, first - 10);
  assert.equal(reverse.timer.checkpoints, 0);
  assert.equal(reverse.timer.sections, 0);
  assert.ok(reverse.timer.remaining < start);
  // Saltándose el primero: cruzar el segundo no suma.
  const skip = runningTrial();
  const second = skip.track.checkpoints[1].distance;
  teleport(skip, second - 20);
  drive(skip, second - 20, second + 10);
  assert.equal(skip.player.progress.checkpointIndex, 0);
  assert.equal(skip.timer.checkpoints, 0);
  assert.equal(skip.timer.sections, 0);
});

test('el tiempo restante nunca supera el tope al cruzar un checkpoint', () => {
  const trial = runningTrial('bahia');
  const gate = trial.track.checkpoints[0].distance;
  drive(trial, gate - 10, gate - 2);
  trial.timer = { ...trial.timer, remaining: MAX - 1 };
  drive(trial, gate - 1, gate + 3);
  assert.equal(trial.timer.checkpoints, 1);
  assert.ok(trial.timer.remaining <= MAX);
  assert.ok(trial.timer.remaining > MAX - 1, 'algo suma, hasta el tope');
});

test('si el reloj llega a cero, termina por «Tiempo agotado», se detienen los controles y se abren los resultados (RF-066, CA-12)', () => {
  const { machine, session } = createSession();
  const trial = session.race;
  const { initialTime } = routeTimes(CONFIG.timeTrial, 'cumbre');
  let finishedSteps = 0;
  for (let i = 0; i < (initialTime + 5) / DT && machine.state === GameState.EN_CARRERA; i++) {
    if (session.step(DT, { player: GAS }).playerFinished) finishedSteps += 1;
  }
  assert.equal(machine.state, GameState.RESULTADOS);
  assert.equal(finishedSteps, 1);
  assert.equal(trial.timer.outcome, TimeTrialOutcome.TIME_UP);
  assert.equal(trial.timer.remaining, 0);
  assert.ok(trial.timer.checkpoints === 0, 'sin llegar a ningún checkpoint');
  assert.ok(Math.abs(trial.timer.elapsed - initialTime) < 1e-6, 'el total es el tiempo inicial');
  assert.equal(trial.player.finished, true);
  assert.equal(trial.player.finishTime, trial.timer.elapsed);
  // Los controles ya no actúan: con el acelerador pisado el coche solo pierde velocidad.
  const speed = trial.player.speed;
  for (let i = 0; i < 60; i++) session.step(DT, { player: GAS });
  assert.ok(trial.player.speed < speed || speed === 0);
  assert.equal(trial.timer.elapsed, trial.player.finishTime, 'el total no cambia en los resultados');
  assert.equal(machine.state, GameState.RESULTADOS);
});

test('cruzar la meta tras todos los checkpoints con tiempo: «Ruta completada» y tiempo total congelado (RF-067, CA-11)', () => {
  const { machine, session } = createSession();
  const trial = session.race;
  const { checkpoints, finish, start } = trial.track;
  const step = () => session.step(DT, { player: NONE });
  drive(trial, start.distance, finish.distance + 10, step);
  assert.equal(machine.state, GameState.RESULTADOS);
  assert.equal(trial.timer.outcome, TimeTrialOutcome.ROUTE_COMPLETED);
  assert.equal(trial.timer.checkpoints, checkpoints.length);
  assert.equal(trial.timer.sections, CONFIG.timeTrial.sectionCount);
  assert.ok(trial.timer.remaining > 0);
  // Tiempo total: tiempo activo desde la salida, sin pausas.
  assert.ok(Math.abs(trial.timer.elapsed - trial.clock.raceTime) < 1e-6);
  const total = trial.timer.elapsed;
  for (let i = 0; i < 120; i++) session.step(DT, { player: NONE });
  assert.equal(trial.timer.elapsed, total);
  assert.equal(trial.player.finishTime, total);
});

test('cruzar la meta sin los checkpoints válidos no completa la ruta (RF-067, RN-08)', () => {
  const trial = runningTrial();
  const { finish } = trial.track;
  teleport(trial, finish.distance - 20);
  drive(trial, finish.distance - 20, finish.distance + 10);
  assert.equal(trial.timer.outcome, null);
  assert.equal(trial.player.finished, false);
  assert.equal(trial.timer.sections, 0);
});

test('caso límite en la partida: cruzar la meta en el paso en que el reloj llega a cero completa la ruta', () => {
  // Medio paso de tiempo restante justo antes del paso que cruza la meta.
  const atLimit = (secondsLeft, crossAt) => {
    const trial = runningTrial();
    const { finish, start } = trial.track;
    drive(trial, start.distance, finish.distance - 2);
    assert.equal(trial.timer.checkpoints, trial.track.checkpoints.length);
    trial.timer = { ...trial.timer, remaining: secondsLeft };
    drive(trial, crossAt(finish.distance), finish.distance + 3);
    return trial.timer.outcome;
  };
  assert.equal(atLimit(DT / 2, (d) => d + 1), TimeTrialOutcome.ROUTE_COMPLETED, 'quedaba tiempo antes del cruce');
  // Si el cero llega un paso antes de la meta, el tiempo se agota.
  assert.equal(atLimit(DT / 2, (d) => d - 1), TimeTrialOutcome.TIME_UP);
});

// ---------------------------------------------------------------------------------------------------------
// Avisos y resultados.

test('al cruzar un checkpoint válido hay un aviso visual en el HUD y uno sonoro, una sola vez (RF-065)', () => {
  const { machine, session } = createSession();
  const trial = session.race;
  const cues = new RaceSoundCues(CONFIG);
  const { checkpointBonus } = routeTimes(CONFIG.timeTrial, 'cumbre');
  const notice = CONFIG.ui.hud.checkpointNotice.format.replace('{bonus}', String(checkpointBonus));
  const gate = trial.track.checkpoints[0].distance;
  const events = [];
  const signals = [];
  drive(trial, gate - 20, gate + 20, () => {
    session.step(DT, { player: NONE });
    events.push(...cues.update(machine.state, trial).events);
    signals.push(raceHudTexts(trial, CONFIG).signal);
  });
  assert.equal(events.filter((event) => event.type === SoundCue.CHECKPOINT).length, 1);
  assert.ok(signals.includes(notice), `el HUD muestra «${notice}»`);
  // Pasado su tiempo, el aviso desaparece.
  for (let i = 0; i < (CONFIG.ui.hud.checkpointNotice.duration + 0.1) / DT; i++) session.step(DT, { player: NONE });
  assert.equal(raceHudTexts(trial, CONFIG).signal, '');
  assert.equal(cues.update(machine.state, trial).events.filter((event) => event.type === SoundCue.CHECKPOINT).length, 0);
});

test('los resultados muestran el estado final y el tiempo total con los textos de la configuración', () => {
  const texts = CONFIG.ui.timeTrialResults;
  const trial = runningTrial();
  assert.throws(() => buildTimeTrialResults(trial), /no ha terminado/);
  trial.timer = { ...trial.timer, outcome: TimeTrialOutcome.TIME_UP, elapsed: 61.234, sections: 2 };
  const timeUp = timeTrialResultsTexts(buildTimeTrialResults(trial), texts);
  assert.equal(timeUp.title, texts.title);
  assert.equal(timeUp.outcomeText, 'Tiempo agotado');
  assert.equal(timeUp.timeLabel, texts.timeLabel);
  assert.equal(timeUp.timeText, formatRaceTime(61.234));
  trial.timer = { ...trial.timer, outcome: TimeTrialOutcome.ROUTE_COMPLETED };
  assert.equal(timeTrialResultsTexts(buildTimeTrialResults(trial), texts).outcomeText, 'Ruta completada');

  withFakeDocument((container) => {
    const screen = new ResultsScreen(container, CONFIG.ui.results, { onRepeat() {}, onNewRace() {}, onMenu() {} });
    screen.showTimeTrial(timeUp);
    const [root] = findByClass(container, 'results');
    assert.equal(root.hidden, false);
    assert.equal(findByClass(container, 'results__title')[0].textContent, texts.title);
    assert.equal(findByClass(container, 'results__banner')[0].textContent, 'Tiempo agotado');
    assert.equal(findByClass(container, 'results__banner')[0].hidden, false);
    assert.equal(findByClass(container, 'results__time')[0].textContent, formatRaceTime(61.234));
    assert.equal(findByClass(container, 'results__classification')[0].hidden, true, 'sin clasificación');
    assert.equal(findByClass(container, 'results__button').length, 3, 'repetir, otra carrera y menú');
  });
});
