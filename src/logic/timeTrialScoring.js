// Puntuación de la contrarreloj (RN-10, RF-070 y RF-072 parciales). Lógica pura, sin Three.js ni DOM (RNF-05).
//
// `points = sectionPoints + remainingTimeBonus - accidentPenalty`, con cada componente por separado y todos los
// valores en `timeTrial.scoring` de la configuración (propuestas de la sección 4 de los requisitos).
// - Tramos: cada tramo completado (checkpoint válido o meta, RN-08; lo cuenta `timeTrialClock.js`) suma una vez.
// - Tiempo restante: solo al completar la ruta, por cada segundo entero que quede en el reloj (supuesto de la issue
//   #158: redondeo hacia abajo, para que los puntos sean siempre enteros). Con «Tiempo agotado» vale 0.
// - Accidentes: cada destrucción del jugador resta una vez, también la que causa un golpe con el tráfico. No hay
//   mínimo: el total puede quedar en negativo.
// Esquivar o golpear tráfico no suma ni resta nada (RN-10): solo cuentan los tramos, el reloj y las destrucciones.
import { TimeTrialOutcome } from './timeTrialClock.js';

// Margen frente al error de redondeo de la suma de pasos: 12 s guardados como 11,999… siguen siendo 12 s enteros.
// Es el mismo que usa el HUD al truncar el tiempo restante, así que la bonificación cuadra con lo que se ve.
const WHOLE_SECOND_TOLERANCE = 1e-6;

/** Segundos enteros de un tiempo restante, redondeando hacia abajo (nunca negativos). */
export function wholeSeconds(seconds) {
  return Math.floor(Math.max(seconds, 0) + WHOLE_SECOND_TOLERANCE);
}

/**
 * Puntuación de la contrarreloj a partir de lo ocurrido.
 * @param {{sections: number, accidents: number, outcome: string|null, remaining: number}} facts tramos
 *   completados, destrucciones del jugador, cómo ha terminado (`TimeTrialOutcome`, o `null` si sigue) y segundos
 *   que quedan en el reloj
 * @param {{sectionPoints: number, remainingTimeBonus: number, accidentPenalty: number}} params sección
 *   `timeTrial.scoring` de CONFIG
 * @returns {{sections: number, sectionPoints: number, bonusSeconds: number, remainingTimeBonus: number,
 *   accidents: number, accidentPenalty: number, points: number}} cada componente con las veces que ha ocurrido
 *   (`bonusSeconds`: segundos que han puntuado) y el total; la penalización va en positivo
 */
export function timeTrialScore({ sections, accidents, outcome, remaining }, params) {
  const bonusSeconds = outcome === TimeTrialOutcome.ROUTE_COMPLETED ? wholeSeconds(remaining) : 0;
  const sectionPoints = sections * params.sectionPoints;
  const remainingTimeBonus = bonusSeconds * params.remainingTimeBonus;
  const accidentPenalty = accidents * params.accidentPenalty;
  return Object.freeze({
    sections,
    sectionPoints,
    bonusSeconds,
    remainingTimeBonus,
    accidents,
    accidentPenalty,
    points: sectionPoints + remainingTimeBonus - accidentPenalty,
  });
}

/**
 * Puntuación de una contrarreloj en este instante: los tramos y el final del reloj (`trial.timer`) y las
 * destrucciones del jugador (`player.score.accidents`, que anota `race.js` al destruirse; solo se usa ese
 * contador, no sus puntos, que son los del modo Circuito).
 * @param {{timer: {sections: number, outcome: string|null, remaining: number}, player: {score: {accidents: number}}}} trial
 * @param {object} params sección `timeTrial.scoring` de CONFIG
 */
export function scoreTimeTrial(trial, params) {
  const { sections, outcome, remaining } = trial.timer;
  return timeTrialScore({ sections, accidents: trial.player.score.accidents, outcome, remaining }, params);
}
