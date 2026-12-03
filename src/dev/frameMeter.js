// Medidor de fotogramas del modo de medición del rendimiento (RNF-03), solo para desarrollo. Guarda lo medido en
// los últimos segundos y lo resume: FPS, tiempo entre fotogramas, trabajo de cada fotograma y, de él, el paso de
// la lógica. No usa el DOM ni relojes propios: recibe los tiempos, así que se prueba en Node.

const mean = (values) => values.reduce((total, value) => total + value, 0) / values.length;
const stats = (values) => ({ mean: mean(values), max: Math.max(...values) });

/**
 * @param {number} sampleWindow segundos de fotogramas que se tienen en cuenta
 */
export function createFrameMeter(sampleWindow) {
  let samples = []; // {time, interval, work, logic}, del más antiguo al más reciente
  return {
    /**
     * Anota un fotograma.
     * @param {number} time instante del fotograma en ms (el que recibe `requestAnimationFrame`)
     * @param {number} work ms que ha tardado el fotograma: lógica, interfaz, sonido y dibujo
     * @param {number} logic ms de ese trabajo que ha gastado el paso de la lógica
     */
    record(time, work, logic) {
      const last = samples.at(-1);
      samples.push({ time, interval: last ? time - last.time : null, work, logic });
      samples = samples.filter((sample) => time - sample.time <= sampleWindow * 1000);
    },
    /**
     * Resumen de la ventana: `fps`, `interval` (ms entre fotogramas), `work` y `logic` (ms), cada uno con su
     * media y su máximo. `null` mientras no hay al menos dos fotogramas.
     */
    summary() {
      const intervals = samples.slice(1).map((sample) => sample.interval);
      if (intervals.length === 0) return null;
      const interval = stats(intervals);
      return {
        fps: 1000 / interval.mean,
        interval,
        work: stats(samples.map((sample) => sample.work)),
        logic: stats(samples.map((sample) => sample.logic)),
      };
    },
  };
}
