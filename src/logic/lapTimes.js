// Tiempos por vuelta y mejora de la vuelta personal (RF-051, RN-01, RN-06). Lógica pura, sin Three.js ni
// DOM (RNF-05). Vale igual para los diez participantes y para cualquier modelo (RN-07).
//
// El tiempo de una vuelta es el del cronómetro de carrera (tiempo simulado) entre dos cruces válidos de la
// meta, así que incluye el bloqueo de una destrucción ocurrida en ella. La primera vuelta se cuenta desde
// que el coche cruza la meta al salir (los diez recorren lo mismo, sea cual sea su hueco de parrilla).
//
// Reglas antifraude:
// - Solo cuentan las vueltas válidas, las que suman en `progress.laps` (checkpoints en orden y meta, RN-01).
//   Cruzar la meta sin ellos no cierra la vuelta ni reinicia su tiempo.
// - La primera vuelta solo fija la referencia.
// - Hay que rebajar la mejor vuelta anterior al menos `fastLapMinImprovement` segundos.
import { TIME_EPSILON } from './destruction.js';

/**
 * Tiempos de un participante al crear la carrera.
 * - `lapStart`: cronómetro al empezar la vuelta en curso, o `null` si todavía no ha cruzado la salida.
 * - `best`: mejor tiempo en s de sus vueltas válidas, o `null` si no ha completado ninguna.
 */
export function createLapTimes() {
  return Object.freeze({ lapStart: null, best: null });
}

/**
 * Anota lo que ocurre con las vueltas al pasar el progreso de `before` a `after`.
 * @param {ReturnType<typeof createLapTimes>} times no se modifica
 * @param {{started: boolean, laps: number}} before progreso antes del paso
 * @param {{started: boolean, laps: number}} after progreso después del paso
 * @param {number} raceTime cronómetro de carrera del paso, en s
 * @param {{fastLapMinImprovement: number}} params sección `scoring` de CONFIG
 * @returns {{times: ReturnType<typeof createLapTimes>, improved: boolean}} `times` es el mismo objeto si no
 *   cambia nada; `improved` es verdadero si se ha completado una vuelta que mejora la mejor anterior
 */
export function stepLapTimes(times, before, after, raceTime, params) {
  const completed = after.laps > before.laps;
  const departed = after.started && !before.started;
  if (!completed && !departed) return { times, improved: false };

  const { lapStart, best } = times;
  if (!completed || lapStart === null) {
    return { times: Object.freeze({ lapStart: raceTime, best }), improved: false };
  }
  const lapTime = raceTime - lapStart;
  // Con la mejora mínima a cero sigue haciendo falta ser más rápido, no solo igualar.
  const gain = best === null ? 0 : best - lapTime;
  const improved = gain > TIME_EPSILON && gain >= params.fastLapMinImprovement - TIME_EPSILON;
  return {
    times: Object.freeze({ lapStart: raceTime, best: best === null ? lapTime : Math.min(best, lapTime) }),
    improved,
  };
}
