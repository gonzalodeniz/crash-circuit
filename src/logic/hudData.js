// Datos del HUD de la carrera (RF-043…RF-048, RF-012 parcial, RN-01, RN-02, RN-06) y de la contrarreloj (RF-070,
// RF-063 parcial). Lógica pura, sin Three.js ni DOM (RNF-05): todo sale del estado de la partida y la interfaz
// solo pinta los textos.
// No guarda nada: se recalcula cada vez, así que no puede quedar desfasado de la pista. La diferencia con
// el líder, que necesita el historial de la carrera, la mantiene `leaderGap.js` en cada paso.
import { positionOf } from './standings.js';
import { raceTimeOf } from './race.js';
import { GO_SIGNAL, countdownSignal, formatRaceTime } from './raceClock.js';
import { lapCounterText } from './progress.js';
import { routeSectionCount } from './track.js';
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
    // Solo de la contrarreloj: en Circuito no se ven.
    remaining: '',
    lowTime: false,
    section: '',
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
 * Datos del HUD en modo Contrarreloj (RF-070, RF-063 parcial, RF-065). Todo sale de la partida y del reloj de tiempo
 * restante (`trial.timer`); no hay posición, diferencia con el líder ni vueltas, porque no hay rivales.
 * - `remaining`: segundos que quedan; `lowTime`, si están por debajo de `timeTrial.lowTimeThreshold`.
 * - `section` y `totalSections`: el tramo en curso es el de los tramos completados más uno, sin pasar del total
 *   (al cruzar la meta se han completado todos). Solo cuentan los checkpoints que han sumado tiempo (RN-08).
 * - `time`: tiempo total (tiempo activo desde la salida; quieto en la cuenta atrás y en la pausa, congelado al
 *   terminar).
 * - `checkpointBonus`: segundos sumados por el último checkpoint mientras dura su aviso, o `null`.
 * - `points`: la puntuación de la contrarreloj (`trial.score`, RN-10): durante la partida, los tramos completados
 *   menos los accidentes; la bonificación por tiempo restante solo llega al completar la ruta.
 * @param {ReturnType<import('./timeTrial.js').createTimeTrial>} trial
 * @param {object} config CONFIG (secciones `race.countdown`, `timeTrial` y `ui.hud`)
 */
export function buildTimeTrialHudData(trial, config) {
  const { timer, track, player } = trial;
  const totalSections = routeSectionCount(track);
  return {
    signal: countdownSignal(trial.clock, config.race.countdown),
    checkpointBonus: checkpointNotice(timer, config.ui.hud.checkpointNotice.duration),
    remaining: timer.remaining,
    lowTime: timer.remaining < config.timeTrial.lowTimeThreshold,
    section: Math.min(timer.sections + 1, totalSections),
    totalSections,
    time: timer.elapsed,
    speed: groundSpeed(player),
    points: trial.score.points,
  };
}

/**
 * Textos del HUD en modo Contrarreloj a partir de los datos y de `ui.hud` de la configuración: el tiempo restante
 * (con `lowTime` para el aviso de poco tiempo), el tramo, el tiempo total, la velocidad y los puntos. En el sitio de
 * la señal de salida aparece también el aviso de checkpoint válido con los segundos sumados (RF-065), mientras dura.
 * Posición, diferencia con el líder y vueltas quedan vacías (sin texto no se ven).
 * @param {ReturnType<typeof buildTimeTrialHudData>} data
 * @param {object} hudConfig sección `ui.hud` de CONFIG
 */
export function timeTrialHudTexts(data, hudConfig) {
  const { timeTrial } = hudConfig;
  return {
    signal: data.checkpointBonus === null
      ? signalText(data.signal, hudConfig)
      : fillTemplate(hudConfig.checkpointNotice.format, { bonus: Math.round(data.checkpointBonus) }),
    remaining: remainingText(data.remaining, timeTrial.remaining),
    lowTime: data.lowTime,
    section: fillTemplate(timeTrial.sectionFormat, { section: data.section, total: data.totalSections }),
    position: '',
    points: fillTemplate(hudConfig.pointsFormat, { points: data.points }),
    gap: '',
    lap: '',
    time: fillTemplate(timeTrial.totalTimeFormat, { time: formatRaceTime(data.time) }),
    speed: speedText(data.speed, hudConfig),
  };
}

// Tiempo restante truncado a los decimales de la configuración: nunca muestra más tiempo del que queda, y el valor
// que se ve baja del umbral justo cuando empieza el aviso. El pequeño margen evita que un error de redondeo de la
// suma de pasos (9,9 guardado como 9,8999…) enseñe una décima de menos.
function remainingText(seconds, { format, decimals, decimalSeparator }) {
  const factor = 10 ** decimals;
  const shown = Math.floor(Math.max(seconds, 0) * factor + 1e-6) / factor;
  return fillTemplate(format, { seconds: shown.toFixed(decimals).replace('.', decimalSeparator) });
}

/**
 * Textos del HUD de la partida en curso, según su modo: los de `hudTexts` en una carrera y los de
 * `timeTrialHudTexts` en una contrarreloj. Los dos dan las mismas claves, para que la interfaz no dependa del modo.
 * @param {object} race partida en curso (`race.js` o `timeTrial.js`)
 * @param {object} config CONFIG (secciones `race.countdown`, `timeTrial` y `ui.hud`)
 */
export function raceHudTexts(race, config) {
  if (race.mode === GameMode.CONTRARRELOJ) return timeTrialHudTexts(buildTimeTrialHudData(race, config), config.ui.hud);
  return hudTexts(buildHudData(race, config.race.countdown), config.ui.hud);
}
