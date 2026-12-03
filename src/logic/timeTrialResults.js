// Resultados de la contrarreloj para el jugador (RF-066, RF-067, CA-11 y CA-12 parciales): cómo ha terminado
// («Ruta completada» o «Tiempo agotado»), el tiempo total y los tramos completados. Lógica pura, sin Three.js ni
// DOM (RNF-05). La puntuación, la distancia y el desglose llegan con la issue de resultados de E9.
import { formatRaceTime } from './raceClock.js';

/**
 * Resultados de una contrarreloj terminada.
 * @param {ReturnType<import('./timeTrial.js').createTimeTrial>} trial
 * @returns {{outcome: string, totalTime: number, sections: number}} `outcome` (`TimeTrialOutcome`), tiempo total
 *   en segundos de tiempo activo desde la salida y tramos completados
 */
export function buildTimeTrialResults(trial) {
  const { outcome, elapsed, sections } = trial.timer;
  if (outcome === null) throw new Error('La contrarreloj no ha terminado');
  return { outcome, totalTime: elapsed, sections };
}

/**
 * Textos de la pantalla de resultados de la contrarreloj.
 * @param {ReturnType<typeof buildTimeTrialResults>} results
 * @param {object} texts sección `ui.timeTrialResults` de CONFIG
 * @returns {{title: string, outcomeText: string, timeLabel: string, timeText: string}}
 */
export function timeTrialResultsTexts(results, texts) {
  return {
    title: texts.title,
    outcomeText: texts.outcomeLabels[results.outcome],
    timeLabel: texts.timeLabel,
    timeText: formatRaceTime(results.totalTime),
  };
}
