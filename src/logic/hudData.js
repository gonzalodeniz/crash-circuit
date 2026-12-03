// Datos del HUD de la carrera (RF-043…RF-048, RF-012 parcial, RN-01, RN-02, RN-06). Lógica pura, sin Three.js
// ni DOM (RNF-05): todo sale del estado de la carrera y la interfaz solo pinta los textos.
// No guarda nada: se recalcula cada vez, así que no puede quedar desfasado de la pista. La diferencia con
// el líder, que necesita el historial de la carrera, la mantiene `leaderGap.js` en cada paso.
import { positionOf } from './standings.js';
import { raceTimeOf } from './race.js';
import { GO_SIGNAL, countdownSignal, formatRaceTime } from './raceClock.js';
import { lapCounterText } from './progress.js';
import { fillTemplate } from './textFormat.js';
import { GameMode } from './gameMode.js';
import { checkpointNotice } from './timeTrialClock.js';

/**
 * Velocidad real de un coche sobre la pista en m/s, sin signo: la de conducción (también marcha atrás)
 * más el deslizamiento que deja un golpe de otro coche. Destruido está parado, así que vale cero.
 * @param {{heading: number, speed: number, slideX: number, slideZ: number}} car
 */
export function groundSpeed(car) {
  return Math.hypot(Math.sin(car.heading) * car.speed + car.slideX, Math.cos(car.heading) * car.speed + car.slideZ);
}

/**
 * Datos del jugador en este instante. El tiempo es el simulado de la carrera (RF-045) y la posición, la
 * de la clasificación en vivo (RN-02).
 * @param {ReturnType<import('./race.js').createRace>} race
 * @param {object} countdown sección `race.countdown` de CONFIG
 * @returns {{signal: number|string|null, position: number, total: number, progress: object,
 *   totalLaps: number, time: number, speed: number, gap: number, points: number}} `time` y `gap`
 *   (diferencia con el líder) en segundos, `speed` en m/s y `points`, la puntuación (RN-06)
 */
export function buildHudData(race, countdown) {
  const { player } = race;
  return {
    signal: countdownSignal(race.clock, countdown),
    position: positionOf(race, player.id),
    total: race.participants.length,
    progress: player.progress,
    totalLaps: race.totalLaps,
    time: raceTimeOf(race, player),
    speed: groundSpeed(player),
    gap: race.leaderGap.seconds,
    points: player.score.points,
  };
}

/**
 * Textos del HUD a partir de los datos y de `ui.hud` de la configuración.
 * @param {ReturnType<typeof buildHudData>} data
 * @param {{goLabel: string, lapLabel: string, positionFormat: string, pointsFormat: string,
 *   speed: {unit: string, factor: number, format: string},
 *   gap: {format: string, decimals: number, decimalSeparator: string}}} hudConfig
 */
export function hudTexts(data, hudConfig) {
  const { gap } = hudConfig;
  return {
    signal: signalText(data.signal, hudConfig),
    position: fillTemplate(hudConfig.positionFormat, { position: data.position, total: data.total }),
    points: fillTemplate(hudConfig.pointsFormat, { points: data.points }),
    lap: lapCounterText(hudConfig.lapLabel, data.progress, data.totalLaps),
    time: formatRaceTime(data.time),
    speed: speedText(data.speed, hudConfig),
    gap: fillTemplate(gap.format, { gap: data.gap.toFixed(gap.decimals).replace('.', gap.decimalSeparator) }),
  };
}

// Texto de la señal de salida: el número de la cuenta atrás, la palabra de salida o nada.
function signalText(signal, hudConfig) {
  return signal === GO_SIGNAL ? hudConfig.goLabel : String(signal ?? '');
}

// Texto de la velocidad, en la unidad de la configuración y redondeada a entero.
function speedText(speed, hudConfig) {
  const { unit, factor, format } = hudConfig.speed;
  return fillTemplate(format, { speed: Math.round(speed * factor), unit });
}

/**
 * Textos del HUD en modo Contrarreloj (E9): la señal de la cuenta atrás «3, 2, 1» y la velocidad del jugador,
 * igual que en el circuito. En el sitio de la señal aparece también el aviso de checkpoint válido con los segundos
 * sumados (RF-065), mientras dura. No hay posición, puntos, diferencia con el líder ni vueltas, que quedan vacíos
 * (sin texto no se ven); el tiempo restante, los tramos y el resto del HUD del modo (RF-070) llegan después.
 * @param {ReturnType<import('./timeTrial.js').createTimeTrial>} trial
 * @param {object} countdown sección `race.countdown` de CONFIG
 * @param {object} hudConfig sección `ui.hud` de CONFIG
 */
export function timeTrialHudTexts(trial, countdown, hudConfig) {
  const { format, duration } = hudConfig.checkpointNotice;
  const bonus = checkpointNotice(trial.timer, duration);
  return {
    signal: bonus === null
      ? signalText(countdownSignal(trial.clock, countdown), hudConfig)
      : fillTemplate(format, { bonus: Math.round(bonus) }),
    position: '',
    points: '',
    gap: '',
    lap: '',
    time: '',
    speed: speedText(groundSpeed(trial.player), hudConfig),
  };
}

/**
 * Textos del HUD de la partida en curso, según su modo: los de `hudTexts` en una carrera y los de
 * `timeTrialHudTexts` en una contrarreloj.
 * @param {object} race partida en curso (`race.js` o `timeTrial.js`)
 * @param {object} config CONFIG (secciones `race.countdown` y `ui.hud`)
 */
export function raceHudTexts(race, config) {
  if (race.mode === GameMode.CONTRARRELOJ) return timeTrialHudTexts(race, config.race.countdown, config.ui.hud);
  return hudTexts(buildHudData(race, config.race.countdown), config.ui.hud);
}
