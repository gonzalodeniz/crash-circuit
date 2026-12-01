// Lo que la carrera quiere que se oiga (RF-059): avisos de la cuenta atrás y de la salida, y el valor que
// mueve el motor del coche del jugador. Lógica pura (RNF-05): no reproduce nada ni conoce el audio; lo hace
// `audio/gameAudio.js` a partir de lo que aquí se decide.
import { GameState } from './gameState.js';
import { ClockPhase, GO_SIGNAL, countdownSignal } from './raceClock.js';
import { groundSpeed } from './hudData.js';
import { ParticipantStatus } from './race.js';

/** Avisos puntuales: cada uno se emite una sola vez por carrera. */
export const SoundCue = Object.freeze({
  COUNTDOWN: 'COUNTDOWN', // un número de la cuenta atrás (`value`: 3, 2, 1)
  GO: 'GO', // señal de salida
});

// Estados en los que la carrera suena. En PAUSA, RESULTADOS y fuera de la carrera no se emite nada.
const AUDIBLE_STATES = new Set([GameState.CUENTA_ATRAS, GameState.EN_CARRERA]);

const SILENCE = Object.freeze({ events: Object.freeze([]), engine: null });

export class RaceSoundCues {
  #config;
  #race = null;
  #announced = null; // última señal de salida avisada (3, 2, 1 o `GO_SIGNAL`)

  /** @param {object} config CONFIG (secciones `race.countdown` y `carPerformance`) */
  constructor(config) {
    this.#config = config;
  }

  /**
   * Se llama después de cada paso de la partida. Los avisos salen de la misma señal que muestra el HUD, así
   * que van a la vez que lo que se ve. Una carrera nueva (repetir, reiniciar, otro circuito) los repite.
   * @param {string} state estado de la partida (`GameState`)
   * @param {ReturnType<import('./race.js').createRace> | null} race carrera en curso
   * @returns {{events: ReadonlyArray<{type: string, value?: number}>, engine: {speedRatio: number} | null}}
   *   `events`: avisos nuevos de este paso. `engine`: velocidad del coche del jugador como fracción (de 0 a 1)
   *   de la velocidad máxima; `null` si su motor no debe sonar (fuera de `EN_CARRERA` o coche destruido).
   */
  update(state, race) {
    if (race !== this.#race) {
      this.#race = race;
      this.#announced = null;
    }
    if (race === null || !AUDIBLE_STATES.has(state)) return SILENCE;
    return { events: this.#newEvents(race), engine: this.#engine(state, race.player) };
  }

  #newEvents(race) {
    // Con la carrera en marcha la señal es siempre la salida, aunque ya no se muestre.
    const signal = race.clock.phase === ClockPhase.RUNNING ? GO_SIGNAL : countdownSignal(race.clock, this.#config.race.countdown);
    if (signal === this.#announced) return [];
    this.#announced = signal;
    return [signal === GO_SIGNAL ? { type: SoundCue.GO } : { type: SoundCue.COUNTDOWN, value: signal }];
  }

  #engine(state, player) {
    if (state !== GameState.EN_CARRERA || player.status === ParticipantStatus.DESTRUIDO) return null;
    const speedRatio = Math.min(groundSpeed(player) / this.#config.carPerformance.maxSpeed, 1);
    return { speedRatio };
  }
}
