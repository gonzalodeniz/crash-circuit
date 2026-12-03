// Pantalla de elección del modo de juego (RF-061), primer paso de la selección, antes del coche. Solo interfaz:
// muestra los modos que recibe (nombre y descripción) y avisa con `onSelect`, `onConfirm` y `onBack`; no decide
// nada del juego.
import { OptionSelectionScreen } from './optionSelectionScreen.js';

// Tarjeta de un modo: nombre y una frase que lo describe.
function renderModeOption(mode) {
  const name = document.createElement('span');
  name.className = 'selection__name';
  name.textContent = mode.name;
  const description = document.createElement('span');
  description.className = 'selection__fact';
  description.textContent = mode.description;
  return [name, description];
}

/**
 * @param {HTMLElement} container elemento donde se inserta la pantalla
 * @param {object} texts sección `ui.modeSelection` de CONFIG (con `modes`: nombre y descripción por modo)
 * @param {string[]} modes identificadores de los modos, en el orden en que se muestran (`GAME_MODES`)
 * @param {{onSelect: (id: string) => void, onConfirm: () => void, onBack: () => void}} callbacks acciones del jugador
 */
export function createModeSelectionScreen(container, texts, modes, callbacks) {
  const options = modes.map((id) => ({ id, ...texts.modes[id] }));
  return new OptionSelectionScreen(
    container,
    { ...texts, id: 'mode-selection' },
    options,
    { ...callbacks, renderOption: renderModeOption },
  );
}
