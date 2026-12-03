// Criterio de entrega de E6, de extremo a extremo: la información permanece sincronizada con lo que ocurre
// en la carrera y la puntuación responde a los eventos reales (RF-043…RF-048, RF-051, RF-053, RN-06,
// CA-01). Una carrera completa con la sesión real y semilla fija en la que el HUD se contrasta en cada paso
// y, al final, el desglose se compara con los eventos observados desde fuera de la puntuación.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config/config.js';
import { GameState, GameStateMachine } from '../src/logic/gameState.js';
import { buildHudData, hudTexts } from '../src/logic/hudData.js';
import { ParticipantStatus } from '../src/logic/race.js';
import { formatRaceTime } from '../src/logic/raceClock.js';
import { buildRaceResults, resultsTexts } from '../src/logic/raceResults.js';
import { RaceSession } from '../src/logic/raceSession.js';
import { createSeededRandom } from '../src/logic/random.js';
import { createScore } from '../src/logic/scoring.js';
import { DT, NONE, rockAhead } from './helpers/accidents.js';
import { playerPilot } from './helpers/playerPilot.js';

const SCORING = CONFIG.scoring;
const HUD = CONFIG.ui.hud;
const LAPS = 3;
const MAX_STEPS = 60 * 900;

// Lo que fuerza los eventos (con la configuración real del juego):
// - El jugador va despacio en la primera vuelta y los rivales, que salen por delante, se escapan.
// - Al acabarla, los rivales se apartan de la pista y se quedan parados con su progreso: el jugador les
//   adelanta al superarlo, y con la calzada libre mejora la segunda vuelta.
// - En la tercera, una roca delante cuando va lanzado: se destruye.
const FIRST_LAP_SPEED = 20; // m/s
const CRASH_FROM_SPEED = CONFIG.impact.strongSpeed + 5;
const ROCK_STEPS = 30; // pasos que se deja la roca antes de retirarla y volver a intentarlo

/** Saca a los rivales de la pista, parados; devuelve las entradas que los mantienen así. */
function pullOver(race) {
  const rivals = race.participants.filter((p) => !p.isPlayer);
  rivals.forEach((rival, i) => Object.assign(rival, { x: 1000 + i * 10, z: -1000, speed: 0, slideX: 0, slideZ: 0 }));
  return Object.fromEntries(rivals.map((rival) => [rival.id, NONE]));
}

/** Posición según RN-02, calculada aquí: llegados por instante de llegada y el resto por progreso válido. */
function expectedPosition(race) {
  const { player } = race;
  const isAhead = (other) => {
    if (other.finished !== player.finished) return other.finished;
    const difference = player.finished
      ? player.finishTime - other.finishTime
      : other.progress.progress - player.progress.progress;
    return difference > 0 || (difference === 0 && other.gridIndex < player.gridIndex);
  };
  return 1 + race.participants.filter((other) => other !== player && isAhead(other)).length;
}

/**
 * Observa la carrera desde fuera y cuenta lo que ocurre sin mirar los contadores de la puntuación:
 * destrucciones (cambios de estado), vueltas que mejoran la mejor (cronómetro entre cierres de vuelta) y, para
 * cada punto de adelantamiento, que haya un rival al que el jugador lleva por delante el intervalo exigido.
 */
function createWitness(race) {
  const { player } = race;
  const holdSteps = Math.round(SCORING.overtakeHoldTime / DT);
  const rivals = race.participants.filter((p) => !p.isPlayer);
  const streaks = new Map(); // rival -> pasos seguidos con el jugador por delante
  const seenAhead = new Set(); // rivales que han estado por delante del jugador
  const rewarded = new Set();
  const events = { destructions: 0, lapTimes: [], fastLaps: 0, overtakes: 0 };
  let lapStart = null;
  let previous = { started: false, laps: 0, status: player.status };

  return {
    events,
    observe() {
      const { progress, status } = player;
      if (status === ParticipantStatus.DESTRUIDO && previous.status !== status) events.destructions++;
      if (progress.laps > previous.laps) {
        const time = race.clock.raceTime - lapStart;
        const best = Math.min(...events.lapTimes);
        if (events.lapTimes.length > 0 && best - time >= SCORING.fastLapMinImprovement) events.fastLaps++;
        events.lapTimes.push(time);
      }
      if (progress.laps > previous.laps || (progress.started && !previous.started)) lapStart = race.clock.raceTime;

      const own = race.standings.indexOf(player.id);
      for (const rival of rivals) {
        if (race.standings.indexOf(rival.id) < own) {
          seenAhead.add(rival.id);
          streaks.set(rival.id, 0);
        } else if (seenAhead.has(rival.id)) {
          streaks.set(rival.id, streaks.get(rival.id) + 1);
        }
      }
      while (events.overtakes < player.score.overtakes) {
        const held = rivals.find((rival) => !rewarded.has(rival.id) && (streaks.get(rival.id) ?? 0) >= holdSteps);
        assert.ok(held, 'cada punto de adelantamiento responde a un puesto ganado y mantenido');
        rewarded.add(held.id);
        events.overtakes++;
      }
      previous = { started: progress.started, laps: progress.laps, status };
    },
  };
}

/** El HUD que pinta `game.js`, contrastado con el estado de la carrera en este paso. */
function assertHudInSync(race, events, raceSteps) {
  const { player, clock } = race;
  const hud = hudTexts(buildHudData(race, CONFIG.race.countdown), HUD);
  const position = expectedPosition(race);
  const at = `a los ${clock.raceTime.toFixed(2)} s`;

  assert.equal(hud.position, HUD.positionFormat.replace('{position}', position).replace('{total}', 10), `posición ${at}`);
  assert.equal(hud.lap, `${HUD.lapLabel} ${Math.min(player.progress.laps + 1, LAPS)}/${LAPS}`, `vuelta ${at}`);

  assert.ok(Math.abs(clock.raceTime - raceSteps * DT) <= DT + 1e-6, `el cronómetro sigue a la simulación ${at}`);
  assert.equal(hud.time, formatRaceTime(player.finishTime ?? clock.raceTime), `tiempo ${at}`);

  const metersPerSecond = player.status === ParticipantStatus.DESTRUIDO
    ? 0
    : Math.hypot(
      Math.sin(player.heading) * player.speed + player.slideX,
      Math.cos(player.heading) * player.speed + player.slideZ,
    );
  assert.equal(hud.speed, `${Math.round(metersPerSecond * HUD.speed.factor)} ${HUD.speed.unit}`, `velocidad ${at}`);

  const { seconds } = race.leaderGap;
  assert.ok(seconds >= 0, `diferencia nunca negativa ${at}`);
  if (position === 1) assert.equal(seconds, 0, `liderando no hay diferencia ${at}`);
  const gap = seconds.toFixed(HUD.gap.decimals).replace('.', HUD.gap.decimalSeparator);
  assert.equal(hud.gap, HUD.gap.format.replace('{gap}', gap), `diferencia ${at}`);

  // Antes de la salida no hay puntos; después, los del puesto más lo ocurrido.
  const points = raceSteps === 0
    ? 0
    : SCORING.positionPoints[position - 1] +
      events.overtakes * SCORING.overtakeBonus +
      events.fastLaps * SCORING.fastLapBonus -
      events.destructions * SCORING.accidentPenalty;
  assert.equal(hud.points, HUD.pointsFormat.replace('{points}', points), `puntos ${at}`);
  return hud;
}

test('E6: el HUD sigue a la carrera en cada paso y el desglose final cuadra con lo ocurrido (CA-01)', () => {
  const machine = new GameStateMachine();
  const session = new RaceSession(machine, CONFIG, { random: createSeededRandom(6) });
  let shown = null; // lo que `game.js` enseña al entrar en los resultados
  machine.onChange((from, to) => {
    if (to !== GameState.RESULTADOS) return;
    const results = buildRaceResults(session.race);
    shown = { results, view: resultsTexts(results, CONFIG.ui.results) };
  });
  machine.openSelection();
  session.selectTrack('sierra'); // el circuito medio
  session.selectLaps(LAPS);
  session.confirmSelection(); // modo Circuito, preseleccionado (RF-061)
  session.confirmSelection(); // coche
  session.confirmSelection(); // circuito y vueltas
  session.confirmSelection(); // resumen

  const race = session.race;
  const { player } = race;
  const drive = playerPilot(race, 6, DT);
  const witness = createWitness(race);
  let raceSteps = 0;
  let rock = null; // escenario original mientras la roca está puesta
  let hud = null;
  let parked = null; // entradas de los rivales una vez apartados

  for (let i = 0; i < MAX_STEPS && machine.state !== GameState.RESULTADOS; i++) {
    const input = drive();
    const lapsDone = player.progress.laps;
    const slow = lapsDone === 0 && player.speed >= FIRST_LAP_SPEED;

    if (parked === null && lapsDone === 1) parked = pullOver(race);

    const readyToCrash = lapsDone === 2 && witness.events.destructions === 0 && player.speed >= CRASH_FROM_SPEED;
    if (rock === null && readyToCrash) {
      rock = { scenery: race.scenery, steps: 0 };
      rockAhead(race, player);
    }

    session.step(DT, { ...parked, [player.id]: slow ? { ...input, accelerate: false } : input });
    if (machine.state !== GameState.CUENTA_ATRAS) raceSteps++;
    if (rock !== null && (player.status === ParticipantStatus.DESTRUIDO || ++rock.steps >= ROCK_STEPS)) {
      race.scenery = rock.scenery;
      rock = null;
    }

    witness.observe();
    hud = assertHudInSync(race, witness.events, raceSteps);
  }

  assert.equal(machine.state, GameState.RESULTADOS, 'la carrera termina');
  const { events } = witness;
  assert.ok(events.overtakes >= 1, 'al menos un adelantamiento mantenido');
  assert.ok(events.fastLaps >= 1, 'al menos una vuelta mejorada');
  assert.ok(events.destructions >= 1, 'al menos una destrucción');
  assert.equal(events.lapTimes.length, LAPS);

  const { results, view } = shown;
  const position = expectedPosition(race);
  const positionPoints = SCORING.positionPoints[position - 1];
  const overtakeBonus = events.overtakes * SCORING.overtakeBonus;
  const fastLapBonus = events.fastLaps * SCORING.fastLapBonus;
  const accidentPenalty = events.destructions * SCORING.accidentPenalty;
  const total = positionPoints + overtakeBonus + fastLapBonus - accidentPenalty;

  assert.equal(results.player.position, position);
  assert.deepEqual(
    { ...results.score },
    {
      position,
      positionPoints,
      overtakes: events.overtakes,
      overtakeBonus,
      fastLaps: events.fastLaps,
      fastLapBonus,
      accidents: events.destructions,
      accidentPenalty,
      closed: true,
      points: total,
    },
  );
  assert.deepEqual(
    view.score.rows.map((row) => row.valueText),
    [`+${positionPoints}`, `+${overtakeBonus}`, `+${fastLapBonus}`, `-${accidentPenalty}`],
  );
  assert.equal(view.score.totalText, String(total));
  assert.equal(hud.points, HUD.pointsFormat.replace('{points}', view.score.totalText), 'coincide con el HUD en la meta');

  // Los demás siguen corriendo: ni los puntos ni el desglose del jugador cambian.
  const closed = player.score;
  for (let i = 0; i < 60 * 30; i++) {
    session.step(DT, parked);
    raceSteps++;
    witness.observe();
    assertHudInSync(race, events, raceSteps);
  }
  assert.equal(player.score, closed);

  // Repetir: puntos y desglose a cero.
  machine.repeatRace();
  assert.notEqual(session.race, race);
  assert.deepEqual(session.race.player.score, createScore());
  assertHudInSync(session.race, { overtakes: 0, fastLaps: 0, destructions: 0 }, 0);
  assert.throws(() => buildRaceResults(session.race), /solo existen cuando el jugador ha terminado/);
});
