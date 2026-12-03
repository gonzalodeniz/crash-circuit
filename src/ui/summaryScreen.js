// Resumen de la selección (RF-007), último paso. Solo interfaz: muestra los datos que recibe ya
// preparados (modo, coche, circuito o ruta, dificultad y, solo en modo Circuito, vueltas) y avisa con
// `onConfirm` y `onBack`; no decide nada del juego. La escena 3D se ve de fondo.
import { ignoreRepeatedEnter } from './ignoreRepeatedEnter.js';

export class SummaryScreen {
  #root;
  #values = new Map(); // clave del dato -> elemento con su valor
  #terms = new Map(); // clave del dato -> elemento con su nombre
  #texts;
  #modeNames;
  #confirmButton;
  #backButton;
  #listeners = [];
  #difficultyLabels;

  /**
   * @param {HTMLElement} container elemento donde se inserta la pantalla
   * @param {object} texts sección `ui.summary` de CONFIG
   * @param {Record<string, string>} difficultyLabels etiquetas de dificultad (`ui.trackSelection.difficultyLabels`)
   * @param {{onConfirm: () => void, onBack: () => void}} callbacks acciones del jugador
   * @param {Record<string, {name: string}>} [modes] nombre de cada modo de juego (`ui.modeSelection.modes`)
   */
  constructor(container, texts, difficultyLabels, { onConfirm, onBack }, modes = {}) {
    this.#difficultyLabels = difficultyLabels;
    this.#texts = texts;
    this.#modeNames = modes;
    this.#root = document.createElement('div');
    this.#root.id = 'race-summary';
    this.#root.className = 'selection';
    this.#root.hidden = true;
    this.#listen(this.#root, 'keydown', ignoreRepeatedEnter);

    const title = document.createElement('h2');
    title.className = 'selection__title';
    title.textContent = texts.title;

    const list = document.createElement('dl');
    list.className = 'selection__summary';
    for (const [key, label] of [
      ['mode', texts.modeLabel],
      ['carName', texts.carLabel],
      ['trackName', texts.trackLabel],
      ['difficulty', texts.difficultyLabel],
      ['laps', texts.lapsLabel],
    ]) {
      const term = document.createElement('dt');
      term.textContent = label;
      const value = document.createElement('dd');
      this.#terms.set(key, term);
      this.#values.set(key, value);
      list.append(term, value);
    }

    const actions = document.createElement('div');
    actions.className = 'selection__actions';
    this.#backButton = this.#createButton(texts.backLabel);
    this.#confirmButton = this.#createButton(texts.confirmLabel);
    this.#listen(this.#backButton, 'click', () => onBack());
    this.#listen(this.#confirmButton, 'click', () => onConfirm());
    actions.append(this.#backButton, this.#confirmButton);

    this.#root.append(title, list, actions);
    container.append(this.#root);
  }

  #listen(target, type, handler) {
    target.addEventListener(type, handler);
    this.#listeners.push(() => target.removeEventListener(type, handler));
  }

  #createButton(label) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'selection__button';
    button.textContent = label;
    return button;
  }

  /**
   * Muestra la pantalla con los datos de la configuración elegida y da el foco a «¡A correr!». Con `routeName`
   * (modo Contrarreloj) muestra la ruta en lugar del circuito y oculta las vueltas.
   * @param {{mode?: string, carName: string, trackName?: string, routeName?: string, difficulty: string,
   *   laps?: number}} summary datos de `raceSetupSummary`
   */
  show({ mode, carName, trackName, routeName, difficulty, laps }) {
    const isRoute = routeName !== undefined;
    this.#values.get('mode').textContent = this.#modeNames[mode]?.name ?? '';
    this.#values.get('carName').textContent = carName;
    this.#terms.get('trackName').textContent = isRoute ? this.#texts.routeLabel : this.#texts.trackLabel;
    this.#values.get('trackName').textContent = isRoute ? routeName : trackName;
    this.#values.get('difficulty').textContent = this.#difficultyLabels[difficulty];
    this.#values.get('laps').textContent = isRoute ? '' : String(laps);
    this.#terms.get('laps').hidden = isRoute;
    this.#values.get('laps').hidden = isRoute;
    this.#root.hidden = false;
    this.#confirmButton.focus();
  }

  hide() {
    this.#root.hidden = true;
  }

  /** Quita la pantalla y sus escuchas. */
  dispose() {
    for (const remove of this.#listeners) remove();
    this.#listeners = [];
    this.#root.remove();
  }
}
