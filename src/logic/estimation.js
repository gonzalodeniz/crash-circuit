// Ritmo reciente de cada participante y clasificación final con tiempos estimados y puntos (RF-054, RF-055,
// RF-051, RF-027, RN-02, RN-05, RN-06). Lógica pura, sin Three.js ni DOM (RNF-05). Vale igual para los diez
// y para cualquier modelo.
//
// El ritmo es la velocidad (m/s) a la que ha crecido el progreso válido (RN-01) últimamente: una media
// exponencial con el tiempo simulado, así que la pausa no la altera y estar parado o destruido la baja.
//
// La clasificación final es una foto del instante en que termina el jugador:
// - Quien ya ha terminado (el jugador incluido) conserva su tiempo real, por instante de llegada.
// - Para los demás, tiempo proyectado = cronómetro + distancia válida que les falta / ritmo reciente,
//   con el ritmo acotado entre un mínimo y un máximo. Van detrás, de menor a mayor tiempo proyectado.
// - Desempate entre estimados: el de la clasificación en vivo (más progreso válido y, si también empatan,
//   hueco de parrilla más adelantado).
// - Puntos (RN-06): los del puesto en esta clasificación (el real de quien ha llegado y el proyectado de los
//   demás) más las bonificaciones y menos las penalizaciones acumuladas en este instante. Los eventos futuros
//   no se proyectan. Los puntos de un estimado son provisionales, porque su puesto lo es.
import { scorePosition } from './scoring.js';
import { compareParticipants, rankParticipants } from './standings.js';

/**
 * Ritmo de un participante colocado en el progreso `progress`, antes de moverse.
 * - `progress`: progreso válido ya anotado, en m.
 * - `speed`: ritmo reciente suavizado, en m/s (sin acotar).
 * - `elapsed`: segundos de carrera anotados.
 */
export function createPace(progress) {
  return Object.freeze({ progress, speed: 0, elapsed: 0 });
}

/**
 * Anota el avance hasta `progress` en un paso de `dt` segundos. Mientras la carrera es más corta que la
 * constante `smoothingTime` el ritmo es la media desde la salida (así no arrastra el valor inicial);
 * después, una media exponencial con esa constante.
 * @param {ReturnType<typeof createPace>} pace no se modifica
 * @param {number} progress progreso válido tras el paso, en m
 * @param {number} dt segundos de carrera simulados en el paso
 * @param {{smoothingTime: number}} params sección `estimation` de CONFIG
 * @returns {ReturnType<typeof createPace>} el mismo objeto si no pasa el tiempo
 */
export function stepPace(pace, progress, dt, { smoothingTime }) {
  if (dt <= 0) return pace;
  const elapsed = pace.elapsed + dt;
  const instant = (progress - pace.progress) / dt;
  const weight = Math.max(dt / elapsed, 1 - Math.exp(-dt / smoothingTime));
  return Object.freeze({ progress, speed: pace.speed + (instant - pace.speed) * weight, elapsed });
}

/**
 * Anota el ritmo de quienes siguen en carrera. El de quien ha terminado ya no se usa y no cambia.
 * @param {{participants: Array}} race modifica `participant.pace`
 */
export function stepPaces(race, dt, params) {
  for (const participant of race.participants) {
    if (!participant.finished) participant.pace = stepPace(participant.pace, participant.progress.progress, dt, params);
  }
}

/**
 * Tiempo de carrera proyectado de quien no ha terminado. Siempre es mayor que el cronómetro actual, aunque
 * no le quede distancia o su ritmo esté en el máximo.
 * @param {{remaining: number, speed: number, raceTime: number}} state distancia válida pendiente (m), ritmo
 *   reciente (m/s) y cronómetro de carrera (s)
 * @param {{minPace: number, maxPace: number, minRemainingTime: number}} params sección `estimation` de CONFIG
 * @returns {number} segundos desde la salida
 */
export function estimateFinishTime({ remaining, speed, raceTime }, { minPace, maxPace, minRemainingTime }) {
  const pace = Math.min(Math.max(speed, minPace), maxPace);
  return raceTime + Math.max(remaining / pace, minRemainingTime);
}

/**
 * Clasificación final de todos los participantes en este instante. No modifica la carrera: los tiempos
 * reales se leen de `finishTime`, y las estimaciones y los puntos del puesto proyectado solo viven en el
 * resultado, que queda congelado.
 * @param {{participants: Array, totalLaps: number, track: {length: number}, clock: {raceTime: number}}} race
 * @param {object} params sección `estimation` de CONFIG
 * @param {{positionPoints: readonly number[]}} scoring sección `scoring` de CONFIG
 * @returns {ReadonlyArray<{position: number, id: string, name: string, isPlayer: boolean, time: number,
 *   estimated: boolean, points: number}>} `time` es el tiempo real de llegada o, si `estimated`, el
 *   proyectado; `points` son los puntos del piloto, provisionales si `estimated`
 */
export function buildFinalClassification(race, params, scoring) {
  const total = race.totalLaps * race.track.length;
  const arrived = rankParticipants(race.participants.filter((participant) => participant.finished)).map(
    (participant) => ({ participant, time: participant.finishTime, estimated: false }),
  );
  const pending = race.participants
    .filter((participant) => !participant.finished)
    .map((participant) => {
      const state = {
        remaining: total - participant.progress.progress,
        speed: participant.pace.speed,
        raceTime: race.clock.raceTime,
      };
      return { participant, time: estimateFinishTime(state, params), estimated: true };
    })
    .sort((a, b) => a.time - b.time || compareParticipants(a.participant, b.participant));
  return Object.freeze(
    [...arrived, ...pending].map(({ participant: { id, name, isPlayer, score }, time, estimated }, index) => {
      const position = index + 1;
      // La puntuación de quien ha llegado está cerrada y no cambia; a los demás se les puntúa el puesto proyectado.
      const { points } = scorePosition(score, position, false, scoring);
      return Object.freeze({ position, id, name, isPlayer, time, estimated, points });
    }),
  );
}
