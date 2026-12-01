// Carrera completa de las pruebas de resultados. No es una prueba (no termina en `.test.js`).
import assert from 'node:assert/strict';
import { CONFIG } from '../../src/config/config.js';
import { GameState, GameStateMachine } from '../../src/logic/gameState.js';
import { RaceSession } from '../../src/logic/raceSession.js';
import { createSeededRandom } from '../../src/logic/random.js';
import { DT } from './accidents.js';
import { playerPilot } from './playerPilot.js';

export const MAX_STEPS = 60 * 900;

/** Carrera de la sesión real, con azar con semilla, hasta que termina el jugador. */
export function finishedSession({ seed = 1, trackId = 'ribera', laps = 3, config = CONFIG } = {}) {
  const machine = new GameStateMachine();
  const session = new RaceSession(machine, config, { random: createSeededRandom(seed) });
  machine.openSelection();
  session.selectTrack(trackId);
  session.selectLaps(laps);
  machine.startRace();
  const { race } = session;
  const drive = playerPilot(race, seed, DT);
  for (let i = 0; i < MAX_STEPS && machine.state !== GameState.RESULTADOS; i++) {
    assert.equal(race.finalClassification, null, 'no hay clasificación final antes de que termine el jugador');
    session.step(DT, { player: drive() });
  }
  assert.equal(machine.state, GameState.RESULTADOS);
  return { machine, session, race };
}
