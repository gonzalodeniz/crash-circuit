// Lo que la carrera quiere que se oiga (RF-059): avisos de la cuenta atrás y de la salida, el valor que mueve
// el motor del coche del jugador, el comienzo y el final de sus derrapes y los golpes y explosiones de los diez (y,
// en una ruta, los del tráfico).
// Lógica pura (RNF-05): no reproduce nada ni conoce el audio; lo hace `audio/gameAudio.js` a partir de lo que
// aquí se decide.
import { GameState } from './gameState.js';
import { ClockPhase, GO_SIGNAL, countdownSignal } from './raceClock.js';
import { groundSpeed } from './hudData.js';
import { ImpactSeverity } from './impact.js';
import { ParticipantStatus } from './race.js';

/** Avisos puntuales. Cada uno se emite una sola vez, en el paso en que ocurre. */
export const SoundCue = Object.freeze({
  COUNTDOWN: 'COUNTDOWN', // un número de la cuenta atrás (`value`: 3, 2, 1)
  GO: 'GO', // señal de salida
  SKID_START: 'SKID_START', // el coche del jugador empieza a derrapar
  SKID_END: 'SKID_END', // y deja de hacerlo
  HIT: 'HIT', // golpe: `severity` (`ImpactSeverity`), `intensity` (de 0 a 1) y `distance` (m al jugador)
  EXPLOSION: 'EXPLOSION', // un coche queda destruido: `distance` (m al jugador)
  CHECKPOINT: 'CHECKPOINT', // el jugador cruza un checkpoint válido en Contrarreloj y suma tiempo (RF-065)
});

// Estados en los que la carrera suena. En PAUSA, RESULTADOS y fuera de la carrera no se emite nada.
const AUDIBLE_STATES = new Set([GameState.CUENTA_ATRAS, GameState.EN_CARRERA]);

const SILENCE = Object.freeze({ events: Object.freeze([]), engine: null });

export class RaceSoundCues {
  #config;
  #race = null;
  #announced = null; // última señal de salida avisada (3, 2, 1 o `GO_SIGNAL`)
  #skidding = false;
  #lastHit = new Map(); // por participante, el instante de carrera de su último golpe avisado
  #checkpoints = 0; // checkpoints de la contrarreloj ya avisados

  /** @param {object} config CONFIG (secciones `race.countdown`, `carPerformance`, `impact` y `audio`) */
  constructor(config) {
    this.#config = config;
  }

  /**
   * Se llama después de cada paso de la partida. Los avisos de salida salen de la misma señal que muestra el
   * HUD, así que van a la vez que lo que se ve; los golpes son los del último paso (`race.hits`). Una carrera
   * nueva (repetir, reiniciar, otro circuito) empieza de cero.
   * @param {string} state estado de la partida (`GameState`)
   * @param {ReturnType<import('./race.js').createRace> | null} race carrera en curso
   * @returns {{events: ReadonlyArray<{type: string}>, engine: {speedRatio: number} | null}}
   *   `events`: avisos nuevos de este paso (`SoundCue`). `engine`: velocidad del coche del jugador como
   *   fracción (de 0 a 1) de la velocidad máxima; `null` si su motor no debe sonar (fuera de `EN_CARRERA` o
   *   coche destruido).
   */
  update(state, race) {
    if (race !== this.#race) {
      this.#race = race;
      this.#announced = null;
      this.#skidding = false;
      this.#lastHit.clear();
      this.#checkpoints = 0;
    }
    if (race === null || !AUDIBLE_STATES.has(state)) return SILENCE;
    const events = [
      ...this.#signalEvents(race),
      ...this.#checkpointEvents(race),
      ...this.#skidEvents(race.player),
      ...this.#crashEvents(race),
    ];
    return { events, engine: this.#engine(state, race.player) };
  }

  #signalEvents(race) {
    // Con la carrera en marcha la señal es siempre la salida, aunque ya no se muestre.
    const signal = race.clock.phase === ClockPhase.RUNNING ? GO_SIGNAL : countdownSignal(race.clock, this.#config.race.countdown);
    if (signal === this.#announced) return [];
    this.#announced = signal;
    return [signal === GO_SIGNAL ? { type: SoundCue.GO } : { type: SoundCue.COUNTDOWN, value: signal }];
  }

  // Un aviso por cada checkpoint que suma tiempo en la contrarreloj (`race.timer`); los circuitos no tienen reloj.
  #checkpointEvents(race) {
    const passed = race.timer?.checkpoints ?? 0;
    if (passed === this.#checkpoints) return [];
    const events = Array.from({ length: passed - this.#checkpoints }, () => ({ type: SoundCue.CHECKPOINT }));
    this.#checkpoints = passed;
    return events;
  }

  #skidEvents(player) {
    const skidding = this.#isSkidding(player);
    if (skidding === this.#skidding) return [];
    this.#skidding = skidding;
    return [{ type: skidding ? SoundCue.SKID_START : SoundCue.SKID_END }];
  }

  // Girando con fuerza y deprisa, o deslizándose de costado. Para dejar de derrapar hay que bajar más que lo
  // que hizo falta para empezar (`releaseRatio`).
  #isSkidding(player) {
    if (player.status !== ParticipantStatus.EN_CARRERA) return false;
    const { minSteer, minSpeed, minSlide, releaseRatio } = this.#config.audio.skid;
    const ratio = this.#skidding ? releaseRatio : 1;
    const turning = Math.abs(player.steer) >= minSteer * ratio && Math.abs(player.speed) >= minSpeed * ratio;
    return turning || Math.hypot(player.slideX, player.slideZ) >= minSlide * ratio;
  }

  // Una explosión por cada coche destruido en este paso y un golpe por cada choque. En una ruta cuentan también los
  // del tráfico (`race.trafficHits`, RF-069), que llevan dónde ha sido el golpe.
  #crashEvents(race) {
    const trafficHits = race.trafficHits ?? [];
    if (race.hits.length === 0 && trafficHits.length === 0) return [];
    const { player } = race;
    const carOf = new Map(race.participants.map((participant) => [participant.id, participant]));
    const distanceTo = (car) => Math.hypot(car.x - player.x, car.z - player.z);
    const placed = [
      ...race.hits.map((hit) => ({ ...hit, car: carOf.get(hit.id) })),
      ...trafficHits.map((hit) => ({ ...hit, car: { x: hit.x, z: hit.z, isPlayer: false } })),
    ];
    const explosions = placed
      .filter((hit) => hit.destroyed)
      .map((hit) => ({ type: SoundCue.EXPLOSION, distance: distanceTo(hit.car) }));
    const hits = this.#groupHits(this.#freshHits(placed, race.clock.raceTime)).map((group) => this.#hitEvent(group, distanceTo));
    return [...hits, ...explosions];
  }

  // Un coche que roza o empuja choca en muchos pasos seguidos: no vuelve a sonar hasta pasado `cooldown`.
  // Un golpe que destruye suena siempre.
  #freshHits(hits, now) {
    const { cooldown } = this.#config.audio.hit;
    return hits.filter((hit) => {
      if (!hit.destroyed && now - (this.#lastHit.get(hit.id) ?? -Infinity) < cooldown) return false;
      this.#lastHit.set(hit.id, now);
      return true;
    });
  }

  // El choque entre dos coches lo anotan los dos: los golpes juntos cuentan como uno. El jugador va primero,
  // así que su choque se oye donde está él.
  #groupHits(hits) {
    const { mergeDistance } = this.#config.audio.hit;
    const groups = [];
    for (const hit of [...hits].sort((a, b) => Number(b.car.isPlayer) - Number(a.car.isPlayer))) {
      const near = groups.find(([first]) => Math.hypot(first.car.x - hit.car.x, first.car.z - hit.car.z) <= mergeDistance);
      if (near) near.push(hit);
      else groups.push([hit]);
    }
    return groups;
  }

  // El golpe suena como el más fuerte del grupo. La intensidad va de 0 (el golpe más flojo) a 1 (en el
  // umbral de colisión o por encima, si es fuerte).
  #hitEvent(group, distanceTo) {
    const { minSpeed, strongSpeed } = this.#config.impact;
    const strong = group.some((hit) => hit.severity === ImpactSeverity.STRONG);
    const fastest = Math.max(...group.map((hit) => hit.speed));
    return {
      type: SoundCue.HIT,
      severity: strong ? ImpactSeverity.STRONG : ImpactSeverity.LIGHT,
      intensity: strong ? 1 : Math.min((fastest - minSpeed) / (strongSpeed - minSpeed), 1),
      distance: distanceTo(group[0].car),
    };
  }

  #engine(state, player) {
    if (state !== GameState.EN_CARRERA || player.status === ParticipantStatus.DESTRUIDO) return null;
    const speedRatio = Math.min(groundSpeed(player) / this.#config.carPerformance.maxSpeed, 1);
    return { speedRatio };
  }
}
