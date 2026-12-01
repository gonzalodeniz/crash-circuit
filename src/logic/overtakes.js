// Adelantamientos puntuables (RF-052, RF-051, RN-02, RN-06). Lógica pura, sin Three.js ni DOM (RNF-05).
// Vale igual para los diez participantes y para cualquier modelo (RN-07).
//
// Un adelantamiento es ganar un puesto frente a un rival concreto en la clasificación en vivo, que sale del
// progreso válido (RN-01): ni la marcha atrás, ni saltarse checkpoints, ni reaparecer cambian ese progreso
// a favor de quien lo hace, y pasar a un coche doblado no cambia el orden entre los dos.
//
// Por cada pareja se recuerda el orden consolidado (al principio, el de la parrilla). Cuando la
// clasificación lo contradice, quien va ahora delante tiene que seguir delante `overtakeHoldTime` segundos
// de carrera: entonces el orden nuevo queda consolidado y suma la bonificación. Si el rival recupera el
// puesto antes, no ha pasado nada (ni para uno ni para el otro).
//
// Regla antiabuso (RF-052): cada participante suma como mucho `overtakeMaxPerRival` veces por rival en toda
// la carrera, así que pasarse una y otra vez con el mismo no da más puntos.
//
// No suma quien, antes de cumplir el intervalo, queda destruido o cruza su meta final: el orden se
// consolida sin bonificación (al reaparecer no se cobra nada y la puntuación cerrada no cambia).
import { TIME_EPSILON } from './destruction.js';
import { awardOvertake } from './scoring.js';

const pairKey = (aheadId, behindId) => `${aheadId}>${behindId}`;

/**
 * Seguimiento de los adelantamientos de una carrera. Modificado en el sitio por `stepOvertakes`.
 * - `settled`: parejas `delante>detrás` con el orden consolidado.
 * - `pending`: por cada orden nuevo sin consolidar, los segundos que lleva mantenido.
 * - `awarded`: veces que ya ha puntuado cada `quien adelanta>rival`.
 * @param {string[]} standings clasificación de la parrilla (ids de primero a último)
 */
export function createOvertakeTracker(standings) {
  const settled = new Set();
  standings.forEach((id, index) => {
    for (const behindId of standings.slice(index + 1)) settled.add(pairKey(id, behindId));
  });
  return { settled, pending: new Map(), awarded: new Map() };
}

/**
 * Avanza `dt` segundos de carrera los adelantamientos y suma en `participant.score` los que se consolidan.
 * Se llama en cada paso con la clasificación y las puntuaciones al día. Sin tiempo de carrera transcurrido
 * (cuenta atrás, pausa) no cambia nada.
 * @param {{participants: Array, standings: string[], overtakes: ReturnType<typeof createOvertakeTracker>}} race
 * @param {number} dt segundos de carrera simulados en el paso
 * @param {{overtakeBonus: number, overtakeHoldTime: number, overtakeMaxPerRival: number}} params sección
 *   `scoring` de CONFIG
 */
export function stepOvertakes(race, dt, params) {
  if (dt <= 0) return;
  const { settled, pending, awarded } = race.overtakes;
  const byId = new Map(race.participants.map((participant) => [participant.id, participant]));
  race.standings.forEach((aheadId, index) => {
    const ahead = byId.get(aheadId);
    const canScore = !ahead.finished && ahead.wreck === null;
    for (const behindId of race.standings.slice(index + 1)) {
      const gain = pairKey(aheadId, behindId);
      const loss = pairKey(behindId, aheadId);
      pending.delete(loss); // quien va ahora detrás deja de mantener el puesto
      if (settled.has(gain)) continue;

      // El intervalo empieza a contar en el paso siguiente al del cruce.
      const held = pending.has(gain) ? pending.get(gain) + dt : 0;
      if (canScore && held < params.overtakeHoldTime - TIME_EPSILON) {
        pending.set(gain, held);
        continue;
      }
      pending.delete(gain);
      settled.delete(loss);
      settled.add(gain);
      const times = awarded.get(gain) ?? 0;
      if (!canScore || times >= params.overtakeMaxPerRival) continue;
      awarded.set(gain, times + 1);
      ahead.score = awardOvertake(ahead.score, params);
    }
  });
}
