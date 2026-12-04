// Resultados de la contrarreloj para el jugador (RF-066, RF-067, RF-072, RN-10, CA-11, CA-12): cómo ha terminado
// («Ruta completada» o «Tiempo agotado»), el tiempo total, los tramos completados sobre el total, la distancia
// válida recorrida y la puntuación desglosada. Lógica pura, sin Three.js ni DOM (RNF-05).
//
// No hay clasificación de pilotos, tiempos estimados ni puntos provisionales: RN-02, RN-03 y RN-05 solo se aplican
// en modo Circuito. La puntuación y la distancia son las que la partida dejó fijas al terminar (`timeTrial.js`):
// aquí no se recalculan.
import { formatRaceTime } from './raceClock.js';
import { fillTemplate } from './textFormat.js';
import { routeSectionCount } from './track.js';

/**
 * Resultados de una contrarreloj terminada.
 * @param {ReturnType<import('./timeTrial.js').createTimeTrial>} trial
 * @returns {{outcome: string, totalTime: number, sections: number, totalSections: number, distance: number,
 *   score: ReturnType<typeof import('./timeTrialScoring.js').timeTrialScore>}} `outcome` (`TimeTrialOutcome`),
 *   tiempo total en segundos de tiempo activo desde la salida, tramos completados y totales, distancia válida en
 *   metros y puntuación con sus componentes (RN-10)
 */
export function buildTimeTrialResults(trial) {
  const { outcome, elapsed, sections } = trial.timer;
  if (outcome === null) throw new Error('La contrarreloj no ha terminado');
  return {
    outcome,
    totalTime: elapsed,
    sections,
    totalSections: routeSectionCount(trial.track),
    distance: trial.distance,
    score: trial.score,
  };
}

// Distancia en la unidad de la configuración, con sus decimales y su separador.
function distanceText(meters, { unit, factor, decimals, decimalSeparator, format }) {
  const value = (meters * factor).toFixed(decimals).replace('.', decimalSeparator);
  return fillTemplate(format, { distance: value, unit });
}

// Filas del desglose, siempre las tres y en el orden de la fórmula de RN-10.
function scoreTexts(score, scoreConfig) {
  const { bonusFormat, penaltyFormat, countFormat } = scoreConfig;
  const signed = (format, points) => (points === 0 ? '0' : fillTemplate(format, { points }));
  const counted = (label, count) => fillTemplate(countFormat, { label, count });
  return {
    title: scoreConfig.title,
    rows: [
      { label: counted(scoreConfig.sectionsLabel, score.sections), valueText: signed(bonusFormat, score.sectionPoints) },
      {
        label: fillTemplate(scoreConfig.remainingTimeFormat, { label: scoreConfig.remainingTimeLabel, seconds: score.bonusSeconds }),
        valueText: signed(bonusFormat, score.remainingTimeBonus),
      },
      { label: counted(scoreConfig.accidentsLabel, score.accidents), valueText: signed(penaltyFormat, score.accidentPenalty) },
    ],
    totalLabel: scoreConfig.totalLabel,
    totalText: String(score.points), // escrito como en el HUD
  };
}

/**
 * Textos de la pantalla de resultados de la contrarreloj.
 * @param {ReturnType<typeof buildTimeTrialResults>} results
 * @param {object} texts sección `ui.timeTrialResults` de CONFIG
 * @returns {{title: string, outcomeText: string, timeLabel: string, timeText: string, sectionsLabel: string,
 *   sectionsText: string, distanceLabel: string, distanceText: string,
 *   score: {title: string, rows: Array<{label: string, valueText: string}>, totalLabel: string, totalText: string}}}
 */
export function timeTrialResultsTexts(results, texts) {
  return {
    title: texts.title,
    outcomeText: texts.outcomeLabels[results.outcome],
    timeLabel: texts.timeLabel,
    timeText: formatRaceTime(results.totalTime),
    sectionsLabel: texts.sectionsLabel,
    sectionsText: fillTemplate(texts.sectionsFormat, { sections: results.sections, total: results.totalSections }),
    distanceLabel: texts.distanceLabel,
    distanceText: distanceText(results.distance, texts.distance),
    score: scoreTexts(results.score, texts.score),
  };
}
