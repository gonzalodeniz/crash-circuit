// Puntuación de los participantes (RF-047, RF-051, RF-053, RN-06). Lógica pura, sin Three.js ni DOM
// (RNF-05). Vale igual para los diez participantes y para cualquier modelo (RN-07).
//
// `points = positionPoints + overtakeBonus + fastLapBonus - accidentPenalty`, con cada componente
// registrado por separado y todos los valores en la sección `scoring` de la configuración.
// - Posición: durante la carrera, los puntos del puesto en la clasificación en vivo (valor provisional);
//   al llegar a la meta quedan fijos los del puesto de llegada.
// - Accidentes: cada destrucción resta una vez la penalización. No hay mínimo: puede quedar en negativo.
// - Adelantamientos: cada adelantamiento válido suma una vez la bonificación; cuáles valen lo decide
//   `overtakes.js`.
// - Vueltas rápidas: cada vuelta que mejora la mejor personal suma una vez la bonificación; cuáles valen lo
//   decide `lapTimes.js`.
// La puntuación se cierra al cruzar la meta final y desde entonces no cambia. Quién se destruye y cuándo
// se llega lo decide `race.js`.
import { positionOf } from './standings.js';

// Único punto donde se calcula el total, a partir de los componentes.
function buildScore(fields) {
  const { positionPoints, overtakeBonus, fastLapBonus, accidentPenalty } = fields;
  const points = positionPoints + overtakeBonus + fastLapBonus - accidentPenalty;
  return Object.freeze({ ...fields, points });
}

/**
 * Puntuación de un participante al crear la carrera: todo a cero.
 * - `position`: puesto del que salen `positionPoints`, o `null` antes de la salida.
 * - `overtakes`: adelantamientos que han puntuado.
 * - `fastLaps`: vueltas rápidas que han puntuado.
 * - `accidents`: destrucciones que han penalizado.
 * - `accidentPenalty`: puntos restados por ellas (en positivo).
 * - `closed`: el participante ha llegado y su puntuación ya no cambia.
 * - `points`: total según RN-06.
 */
export function createScore() {
  return buildScore({
    position: null,
    positionPoints: 0,
    overtakes: 0,
    overtakeBonus: 0,
    fastLaps: 0,
    fastLapBonus: 0,
    accidents: 0,
    accidentPenalty: 0,
    closed: false,
  });
}

/**
 * Puntos de un puesto según la tabla de la configuración (cero si la tabla no llega a ese puesto).
 * @param {number} position puesto, empezando en 1
 * @param {{positionPoints: readonly number[]}} params sección `scoring` de CONFIG
 */
export function positionPointsFor(position, params) {
  return params.positionPoints[position - 1] ?? 0;
}

/**
 * Anota el puesto actual y sus puntos. Con `finished`, es el puesto de llegada y cierra la puntuación.
 * @param {ReturnType<typeof createScore>} score no se modifica
 * @param {number} position puesto en la clasificación, empezando en 1
 * @param {boolean} finished el participante ha cruzado su meta final
 * @param {{positionPoints: readonly number[]}} params sección `scoring` de CONFIG
 * @returns {ReturnType<typeof createScore>} el mismo objeto si no cambia nada
 */
export function scorePosition(score, position, finished, params) {
  if (score.closed || (score.position === position && !finished)) return score;
  return buildScore({ ...score, position, positionPoints: positionPointsFor(position, params), closed: finished });
}

/**
 * Suma la bonificación de un adelantamiento válido (RF-052). Se llama una vez por adelantamiento. Con la
 * puntuación cerrada no suma nada.
 * @param {ReturnType<typeof createScore>} score no se modifica
 * @param {{overtakeBonus: number}} params sección `scoring` de CONFIG
 * @returns {ReturnType<typeof createScore>} el mismo objeto si no cambia nada
 */
export function awardOvertake(score, params) {
  if (score.closed) return score;
  return buildScore({
    ...score,
    overtakes: score.overtakes + 1,
    overtakeBonus: score.overtakeBonus + params.overtakeBonus,
  });
}

/**
 * Suma la bonificación de una vuelta que mejora la mejor personal (RF-051). Se llama una vez por vuelta. Con
 * la puntuación cerrada no suma nada.
 * @param {ReturnType<typeof createScore>} score no se modifica
 * @param {{fastLapBonus: number}} params sección `scoring` de CONFIG
 * @returns {ReturnType<typeof createScore>} el mismo objeto si no cambia nada
 */
export function awardFastLap(score, params) {
  if (score.closed) return score;
  return buildScore({
    ...score,
    fastLaps: score.fastLaps + 1,
    fastLapBonus: score.fastLapBonus + params.fastLapBonus,
  });
}

/**
 * Resta la penalización de una destrucción (RF-053). Se llama una vez por destrucción. Con la puntuación
 * cerrada no resta nada.
 * @param {ReturnType<typeof createScore>} score no se modifica
 * @param {{accidentPenalty: number}} params sección `scoring` de CONFIG
 * @returns {ReturnType<typeof createScore>} el mismo objeto si no cambia nada
 */
export function penalizeAccident(score, params) {
  if (score.closed) return score;
  return buildScore({
    ...score,
    accidents: score.accidents + 1,
    accidentPenalty: score.accidentPenalty + params.accidentPenalty,
  });
}

/**
 * Actualiza `participant.score` de todos con la clasificación en vivo (`race.standings`). Quien acaba de
 * llegar queda con los puntos de su puesto de llegada: los que lleguen después van por detrás de él.
 * @param {{participants: Array, standings: string[]}} race carrera con la clasificación al día
 * @param {{positionPoints: readonly number[]}} params sección `scoring` de CONFIG
 */
export function updateScores(race, params) {
  for (const participant of race.participants) {
    participant.score = scorePosition(participant.score, positionOf(race, participant.id), participant.finished, params);
  }
}
