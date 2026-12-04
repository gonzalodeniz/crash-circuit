// Paisaje de las rutas de contrarreloj por tramos (E9, RF-077) como datos: qué paisaje tiene cada tramo y cómo se
// pasa de uno al siguiente alrededor de cada checkpoint. No importa Three.js ni el DOM, así que se prueba sin
// navegador; `worldLayout.js` coloca la decoración de cada paisaje y `arcadeWorld.js` lo dibuja. Es solo decoración:
// la lógica de la competición no lo conoce. Los circuitos no tienen paisajes (solo el estilo general).
import { isOpenTrack } from '../logic/track.js';

/**
 * Ids de los paisajes de una ruta (`landscapes.routes`), en el orden de sus tramos, o `null` en un circuito. Lanza un
 * error si la ruta no tiene al menos dos paisajes o si alguno no existe.
 * @param {object} track trazado (`buildTrack` o `buildRoute`)
 * @param {object} landscapes `render.style.landscapes`
 * @returns {string[]|null}
 */
export function routeLandscapeIds(track, landscapes) {
  if (!isOpenTrack(track)) return null;
  const ids = landscapes.routes[track.id];
  if (!ids || ids.length < 2) throw new Error(`Ruta sin paisajes por tramos: ${track.id}`);
  for (const id of ids) if (!landscapes.themes[id]) throw new Error(`Paisaje desconocido en ${track.id}: ${id}`);
  return ids;
}

/**
 * Paisaje de cada tramo de una ruta, del primero (de la salida al primer checkpoint) al último (del último
 * checkpoint a la meta): el i-ésimo de su lista, que vuelve a empezar si hay más tramos que paisajes.
 * @returns {string[]} un id por tramo (`track.checkpoints.length + 1`)
 */
export function sectionLandscapes(track, landscapes) {
  const ids = routeLandscapeIds(track, landscapes);
  if (!ids) return [];
  return Array.from({ length: track.checkpoints.length + 1 }, (_, i) => ids[i % ids.length]);
}

/** Curva suave de 0 a 1 (sin saltos de pendiente en los extremos). */
function smoothstep(t) {
  const clamped = Math.min(Math.max(t, 0), 1);
  return clamped * clamped * (3 - 2 * clamped);
}

/**
 * Paisaje a `along` metros del principio de una ruta: `{from, to, blend}`. Lejos de los checkpoints, `from` y `to`
 * son el paisaje del tramo y `blend` es 0. En los `landscapes.transition` metros centrados en un checkpoint, `from` es
 * el paisaje del tramo que acaba, `to` el del que empieza y `blend` sube suavemente de 0 a 1 (0,5 en el checkpoint).
 * Antes de la salida cuenta como el primer tramo y después de la meta, como el último. Lanza un error si las
 * transiciones de dos checkpoints se solaparían.
 * @param {object} track ruta (`buildRoute`)
 * @param {object} landscapes `render.style.landscapes`
 * @returns {(along: number) => {from: string, to: string, blend: number}}
 */
export function createLandscapeField(track, landscapes) {
  const sections = sectionLandscapes(track, landscapes);
  const half = landscapes.transition / 2;
  const gates = [track.start.distance, ...track.checkpoints.map(({ distance }) => distance), track.finish.distance];
  for (let i = 1; i < gates.length; i++) {
    if (gates[i] - gates[i - 1] <= landscapes.transition) throw new Error(`Tramos más cortos que la transición: ${track.id}`);
  }
  const boundaries = track.checkpoints.map(({ distance }) => distance);
  return (along) => {
    let section = 0;
    while (section < boundaries.length && along >= boundaries[section] + half) section++;
    if (section < boundaries.length && along > boundaries[section] - half) {
      const blend = smoothstep((along - (boundaries[section] - half)) / landscapes.transition);
      return { from: sections[section], to: sections[section + 1], blend };
    }
    return { from: sections[section], to: sections[section], blend: 0 };
  };
}
