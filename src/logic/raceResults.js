// Resultados de la carrera para el jugador (RF-024, RF-027, RF-051, RF-054, RF-055, RF-056, RN-02, RN-03,
// RN-05, RN-06). Lógica pura, sin Three.js ni DOM (RNF-05).
//
// La clasificación de los diez es la foto que `race.js` fija en el instante en que termina el jugador
// (`estimation.js`): aquí no se recalcula, así que no cambia aunque los rivales sigan corriendo de fondo.
// Los puntos de cada piloto vienen en esa misma foto. El desglose es solo el del jugador, cuya puntuación se
// cerró al cruzar la meta (`scoring.js`): aquí tampoco se recalcula.
import { formatRaceTime } from './raceClock.js';
import { fillTemplate } from './textFormat.js';

/**
 * Datos de los resultados cuando el jugador ha terminado. `classification` tiene a todos los participantes
 * con su puesto, su tiempo, real o estimado (`estimated`), y sus puntos (`points`, provisionales si el tiempo
 * es estimado); `score` es la puntuación del jugador con sus componentes separados (RF-051), la misma que
 * muestra el HUD (RF-047).
 * @param {{finalClassification: ReadonlyArray<object>|null, winner: object|null, player: object}} race
 * @returns {{winner: {id: string, name: string, isPlayer: boolean, finishTime: number},
 *   playerWon: boolean,
 *   player: {id: string, name: string, position: number, total: number, finishTime: number},
 *   classification: ReturnType<typeof import('./estimation.js').buildFinalClassification>,
 *   score: ReturnType<typeof import('./scoring.js').createScore>}}
 */
export function buildRaceResults(race) {
  const { player, winner, finalClassification } = race;
  if (!player.finished || winner === null || finalClassification === null) {
    throw new Error('Los resultados solo existen cuando el jugador ha terminado');
  }
  const { position } = finalClassification.find((row) => row.id === player.id);
  return {
    winner,
    playerWon: winner.isPlayer,
    player: { id: player.id, name: player.name, position, total: finalClassification.length, finishTime: player.finishTime },
    classification: finalClassification,
    score: player.score,
  };
}

// Filas del desglose, siempre las cuatro y en el orden de la fórmula de RN-06.
function scoreTexts(score, scoreConfig) {
  const signed = (format, points) => (points === 0 ? '0' : fillTemplate(format, { points }));
  const counted = (label, count) => fillTemplate(scoreConfig.countFormat, { label, count });
  const { bonusFormat, penaltyFormat } = scoreConfig;
  return {
    rows: [
      { label: scoreConfig.positionLabel, valueText: signed(bonusFormat, score.positionPoints) },
      { label: counted(scoreConfig.overtakesLabel, score.overtakes), valueText: signed(bonusFormat, score.overtakeBonus) },
      { label: counted(scoreConfig.fastLapsLabel, score.fastLaps), valueText: signed(bonusFormat, score.fastLapBonus) },
      { label: counted(scoreConfig.accidentsLabel, score.accidents), valueText: signed(penaltyFormat, score.accidentPenalty) },
    ],
    totalText: String(score.points),
  };
}

// Marca de una palabra con su símbolo: «≈ estimado».
function markText(symbol, label) {
  return `${symbol} ${label}`;
}

// Leyenda de la tabla: una línea por cada marca que aparece en ella (RF-054, RF-055, RN-05). Con todos los
// tiempos reales no hay marcas y la leyenda lo dice.
function legendTexts(classification, resultsConfig) {
  const { classification: marks, legend } = resultsConfig;
  const line = (mark, text) => fillTemplate(legend.format, { mark, text });
  if (!classification.some((row) => row.estimated)) return { title: legend.title, lines: [legend.allRealText] };
  return {
    title: legend.title,
    lines: [
      line(markText(marks.estimatedSymbol, marks.estimatedLabel), legend.estimatedText),
      line(markText(marks.provisionalSymbol, marks.provisionalLabel), legend.provisionalText),
    ],
  };
}

/**
 * Textos de la pantalla de resultados a partir de los datos y de `ui.results` de la configuración.
 * @param {ReturnType<typeof buildRaceResults>} results
 * @param {{positionFormat: string, classification: object, legend: object, score: object}} resultsConfig sección `ui.results` de CONFIG
 */
export function resultsTexts(results, resultsConfig) {
  const { player, winner } = results;
  const { classification } = resultsConfig;
  return {
    playerWon: results.playerWon,
    winnerName: winner.name,
    winnerTime: formatRaceTime(winner.finishTime),
    positionText: fillTemplate(resultsConfig.positionFormat, { position: player.position, total: player.total }),
    timeText: formatRaceTime(player.finishTime),
    classification: results.classification.map((row) => ({
      positionText: String(row.position),
      name: row.name,
      timeText: formatRaceTime(row.time),
      estimatedText: row.estimated ? resultsConfig.classification.estimatedLabel : '',
      // Lo que se ve junto al tiempo y a los puntos: símbolo y palabra, para no depender solo del color.
      estimatedMarkText: row.estimated ? markText(classification.estimatedSymbol, classification.estimatedLabel) : '',
      estimated: row.estimated,
      pointsText: String(row.points), // escrito como en el HUD y en el desglose
      // Los puntos son provisionales justo cuando el puesto depende de una estimación (RF-054, RN-05).
      provisionalText: row.estimated ? resultsConfig.classification.provisionalLabel : '',
      provisionalMarkText: row.estimated ? markText(classification.provisionalSymbol, classification.provisionalLabel) : '',
      isPlayer: row.isPlayer,
    })),
    legend: legendTexts(results.classification, resultsConfig),
    score: scoreTexts(results.score, resultsConfig.score),
  };
}
