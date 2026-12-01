// Diferencia temporal del jugador con el líder (RF-048, RN-01, RN-02). Lógica pura, sin Three.js ni
// DOM (RNF-05).
//
// Definición: es el tiempo que ha pasado desde que el líder actual de la clasificación en vivo pasó por
// el punto de la carrera (vueltas + distancia válidas, `progress.progress`) donde está ahora el jugador.
// No estima ritmos: solo usa lo que ya ha ocurrido. Por eso crece cuando el líder se escapa (o el
// jugador está parado o destruido), baja cuando el jugador recorta y vale igual con vueltas de por medio.
//
// Para saberlo se anota, de cada participante (cualquiera puede ponerse líder), cuándo llegó por primera
// vez a cada marca del recorrido, separadas `sampleSpacing` metros. Solo en memoria y con tiempo
// simulado: la pausa no lo avanza.

/** Historial de paso de un participante que sale con el progreso `progress`, en el instante cero. */
function createSplitHistory(progress) {
  return {
    origin: progress, // progreso en la parrilla (negativo: por detrás de la meta)
    times: [0], // times[k]: instante en que llegó a origin + k * spacing
    reached: progress, // mayor progreso alcanzado
    reachedAt: 0, // instante en que lo alcanzó
  };
}

/**
 * Anota el avance de un participante hasta `progress` en el paso que termina en el instante `now` y dura
 * `dt`. Las marcas cruzadas dentro del paso se interpolan. Modifica el historial en el sitio.
 */
function recordSplit(history, progress, now, dt, spacing) {
  if (progress <= history.reached) return;
  const from = history.reached;
  const start = now - dt; // lo que haya estado parado antes no cuenta como parte de este avance
  let mark = history.origin + history.times.length * spacing;
  while (mark <= progress) {
    history.times.push(start + (dt * (mark - from)) / (progress - from));
    mark = history.origin + history.times.length * spacing;
  }
  history.reached = progress;
  history.reachedAt = now;
}

/**
 * Instante en que el participante del historial llegó por primera vez a `progress`. Lo que quedaba por
 * detrás de su hueco de parrilla cuenta como pasado en la salida (cero).
 */
function timeAt(history, progress, spacing) {
  if (progress <= history.origin) return 0;
  if (progress >= history.reached) return history.reachedAt;
  const index = Math.floor((progress - history.origin) / spacing);
  const from = history.origin + index * spacing;
  const isLast = index + 1 >= history.times.length;
  const to = isLast ? history.reached : from + spacing;
  const toTime = isLast ? history.reachedAt : history.times[index + 1];
  return history.times[index] + ((toTime - history.times[index]) * (progress - from)) / (to - from);
}

/**
 * Estado inicial, con los participantes en la parrilla.
 * @param {Array<{id: string, progress: {progress: number}}>} participants
 * @returns {{histories: Object<string, object>, seconds: number}} `seconds` es la diferencia que se
 *   muestra del jugador, en segundos (nunca negativa)
 */
export function createLeaderGap(participants) {
  const histories = Object.fromEntries(participants.map((p) => [p.id, createSplitHistory(p.progress.progress)]));
  return { histories, seconds: 0 };
}

// Diferencia exacta en este instante, sin suavizar.
function currentGap(race, leader, spacing) {
  const { player } = race;
  if (leader === player) return 0;
  // Quien ha terminado va detrás de otro que terminó antes: es la diferencia entre sus llegadas.
  if (player.finished) return player.finishTime - leader.finishTime;
  const passed = timeAt(race.leaderGap.histories[leader.id], player.progress.progress, spacing);
  return Math.max(0, race.clock.raceTime - passed);
}

/**
 * Anota el avance de todos y recalcula la diferencia del jugador (`race.leaderGap.seconds`). Se llama al
 * final de cada paso, con la clasificación ya actualizada. Sin tiempo de carrera transcurrido (cuenta
 * atrás, pausa) no cambia nada.
 *
 * La diferencia mostrada sigue a la exacta con un suavizado exponencial de constante `smoothingTime`, para
 * que un cambio de líder o el tramo donde el líder estuvo destruido no la hagan saltar de golpe. Liderando
 * (cero) o con el jugador ya llegado (diferencia entre llegadas) es la exacta, sin suavizar.
 * @param {ReturnType<import('./race.js').createRace>} race
 * @param {number} dt segundos de carrera simulados en el paso
 * @param {{sampleSpacing: number, smoothingTime: number}} config sección `leaderGap` de CONFIG
 */
export function stepLeaderGap(race, dt, { sampleSpacing, smoothingTime }) {
  if (dt <= 0) return;
  const state = race.leaderGap;
  for (const participant of race.participants) {
    recordSplit(state.histories[participant.id], participant.progress.progress, race.clock.raceTime, dt, sampleSpacing);
  }
  const leader = race.participants.find((participant) => participant.id === race.standings[0]);
  const target = currentGap(race, leader, sampleSpacing);
  const exact = leader === race.player || race.player.finished || smoothingTime <= 0;
  state.seconds = exact ? target : state.seconds + (target - state.seconds) * (1 - Math.exp(-dt / smoothingTime));
}
