// Reloj de tiempo restante de la contrarreloj (RF-064…RF-067, RN-08, RN-09, RN-11). Lógica pura, sin Three.js
// ni DOM (RNF-05): avanza solo con el tiempo activo que le pasa la partida, así que la pausa (que no avanza la
// partida) lo congela y antes de la salida (tiempo activo cero) no baja.
//
// Reglas:
// - Arranca con el tiempo inicial de la ruta y baja con el tiempo activo, también con el jugador destruido.
// - El primer cruce válido de cada checkpoint (RN-08, lo decide `progress.js`) suma la bonificación de la ruta y
//   cuenta como tramo; el tiempo restante nunca supera el tope.
// - Al llegar a cero termina la partida: «Tiempo agotado».
// - Al cruzar la meta tras todos los checkpoints termina la partida: «Ruta completada».
// - Un paso de simulación no dice en qué instante exacto se cruza una puerta. Un cruce cuenta si al empezar el
//   paso quedaba tiempo (supuesto de la issue #154): si en el mismo paso se cruza la meta y el reloj llega a cero,
//   la ruta queda completada. Igual con un checkpoint: su bonificación se suma.
// - El tiempo total es el tiempo activo desde la salida hasta el final. Con «Tiempo agotado» es justo el instante
//   en que el reloj llega a cero, aunque caiga a mitad de un paso.

/** Cómo termina la contrarreloj. */
export const TimeTrialOutcome = Object.freeze({
  ROUTE_COMPLETED: 'ROUTE_COMPLETED', // cruza la meta con tiempo restante (RF-067)
  TIME_UP: 'TIME_UP', // el reloj llega a cero antes (RF-066)
});

/**
 * Tiempo inicial y bonificación por checkpoint de una ruta, de la configuración (RN-11). Lanza un error si la
 * ruta no tiene alguno de los dos.
 * @param {object} timeTrialConfig sección `timeTrial` de CONFIG
 * @param {string} routeId identificador de la ruta
 */
export function routeTimes(timeTrialConfig, routeId) {
  const initialTime = timeTrialConfig.initialTime[routeId];
  const checkpointBonus = timeTrialConfig.checkpointBonus[routeId];
  if (!Number.isFinite(initialTime) || !Number.isFinite(checkpointBonus)) {
    throw new Error(`La ruta ${routeId} no tiene tiempo inicial ni bonificación por checkpoint`);
  }
  return { initialTime, checkpointBonus };
}

/**
 * Reloj al empezar la partida, con el tiempo inicial de la ruta (acotado por el tope).
 * @param {{initialTime: number, checkpointBonus: number}} times tiempos de la ruta (`routeTimes`)
 * @param {number} maxRemainingTime tope del tiempo restante (`timeTrial.maxRemainingTime`)
 */
export function createTimeTrialClock({ initialTime, checkpointBonus }, maxRemainingTime) {
  return {
    remaining: Math.min(initialTime, maxRemainingTime), // s que quedan
    elapsed: 0, // s de tiempo activo desde la salida; al terminar queda congelado (tiempo total)
    checkpointBonus, // s que suma cada checkpoint válido de esta ruta
    maxRemainingTime,
    checkpoints: 0, // checkpoints que han sumado tiempo (cada uno, una sola vez)
    sections: 0, // tramos completados: esos checkpoints más la meta
    lastBonus: null, // último checkpoint que sumó tiempo: `{bonus, at}` (`at`: `elapsed` del cruce), para el aviso
    outcome: null, // `TimeTrialOutcome` al terminar; `null` mientras sigue
  };
}

/**
 * Avanza el reloj `activeTime` segundos de tiempo activo con las puertas cruzadas en ese paso. No modifica el
 * estado recibido. Si la partida ya ha terminado, no cambia nada.
 * @param {ReturnType<typeof createTimeTrialClock>} clock reloj actual
 * @param {number} activeTime segundos activos del paso (cero antes de la salida y en la pausa)
 * @param {{checkpoints: number, finish: boolean}} crossed checkpoints cruzados en orden por primera vez en este
 *   paso y si se ha cruzado la meta tras todos ellos (RN-08)
 */
export function stepTimeTrialClock(clock, activeTime, { checkpoints = 0, finish = false } = {}) {
  if (clock.outcome !== null) return clock;
  const step = Math.max(activeTime, 0);
  if (step === 0 && checkpoints === 0 && !finish) return clock;
  // Un cruce solo vale si quedaba tiempo al empezar el paso (supuesto de la issue).
  const counts = clock.remaining > 0;
  const validCheckpoints = counts ? checkpoints : 0;
  const unclamped = clock.remaining - step;
  let remaining = Math.max(unclamped, 0);
  let { lastBonus } = clock;
  if (validCheckpoints > 0) {
    const bonus = validCheckpoints * clock.checkpointBonus;
    const before = remaining;
    remaining = Math.min(remaining + bonus, clock.maxRemainingTime);
    lastBonus = { bonus: remaining - before, at: clock.elapsed + step };
  }
  const next = {
    ...clock,
    remaining,
    elapsed: clock.elapsed + step,
    checkpoints: clock.checkpoints + validCheckpoints,
    sections: clock.sections + validCheckpoints,
    lastBonus,
  };
  if (counts && finish) {
    return { ...next, sections: next.sections + 1, outcome: TimeTrialOutcome.ROUTE_COMPLETED };
  }
  if (remaining <= 0) {
    // El total llega justo hasta el instante en que el reloj se queda a cero, aunque caiga a mitad del paso.
    return { ...next, remaining: 0, elapsed: clock.elapsed + step + Math.min(unclamped, 0), outcome: TimeTrialOutcome.TIME_UP };
  }
  return next;
}

/**
 * Bonificación que se avisa en este instante (RF-065): los segundos sumados por el último checkpoint válido
 * mientras no han pasado `duration` segundos de tiempo activo desde el cruce, o `null` si no hay aviso.
 * @param {ReturnType<typeof createTimeTrialClock>} clock
 * @param {number} duration segundos que dura el aviso (`ui.hud.checkpointNotice.duration`)
 */
export function checkpointNotice(clock, duration) {
  const { lastBonus } = clock;
  if (lastBonus === null || clock.elapsed - lastBonus.at >= duration) return null;
  return lastBonus.bonus;
}
