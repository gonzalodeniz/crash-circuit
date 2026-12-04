// Pantalla de selección de ruta del modo Contrarreloj (RF-062), en lugar de la del circuito. Solo interfaz:
// muestra las rutas que recibe (nombre, dificultad, longitud y número de tramos) y avisa con `onSelect`,
// `onConfirm` y `onBack`; no decide nada del juego. No hay vueltas que elegir.
import { OptionSelectionScreen } from './optionSelectionScreen.js';

/**
 * @param {HTMLElement} container elemento donde se inserta la pantalla
 * @param {object} texts sección `ui.routeSelection` de CONFIG
 * @param {Record<string, string>} difficultyLabels etiquetas de dificultad (`ui.trackSelection.difficultyLabels`)
 * @param {Array<{id: string, name: string, difficulty: string, length: number, sections: number}>} summaries
 *   datos básicos de las rutas, en el orden en que se muestran (`routeSummaries`)
 * @param {{onSelect: (id: string) => void, onConfirm: () => void, onBack: () => void}} callbacks acciones del jugador
 */
export function createRouteSelectionScreen(container, texts, difficultyLabels, summaries, callbacks) {
  // Tarjeta de una ruta: nombre, dificultad, longitud y número de tramos.
  const renderRouteOption = (summary) => {
    const name = document.createElement('span');
    name.className = 'selection__name';
    name.textContent = summary.name;
    const facts = [
      [texts.difficultyLabel, difficultyLabels[summary.difficulty]],
      [texts.lengthLabel, `${Math.round(summary.length)} ${texts.lengthUnit}`],
      [texts.sectionsLabel, String(summary.sections)],
    ].map(([label, value]) => {
      const fact = document.createElement('span');
      fact.className = 'selection__fact';
      fact.textContent = `${label}: ${value}`;
      return fact;
    });
    return [name, ...facts];
  };
  return new OptionSelectionScreen(
    container,
    { ...texts, id: 'route-selection' },
    summaries,
    { ...callbacks, renderOption: renderRouteOption },
  );
}
