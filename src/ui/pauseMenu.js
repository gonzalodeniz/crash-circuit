// Menú de pausa (RF-026). Solo interfaz: no decide nada del juego; avisa con `onResume`, `onRestart` y
// `onAbandon`.

export class PauseMenu {
  #root;
  #buttons;

  /**
   * @param {HTMLElement} container elemento donde se inserta el menú
   * @param {object} pauseConfig sección `ui.pause` de CONFIG
   * @param {{onResume: () => void, onRestart: () => void, onAbandon: () => void}} callbacks acciones que el
   *   jugador puede elegir
   */
  constructor(container, pauseConfig, { onResume, onRestart, onAbandon }) {
    this.#root = document.createElement('div');
    this.#root.id = 'pause-menu';
    this.#root.className = 'pause';
    this.#root.hidden = true;
    this.#root.setAttribute('role', 'dialog');
    this.#root.setAttribute('aria-label', pauseConfig.title);

    const title = document.createElement('h2');
    title.className = 'pause__title';
    title.textContent = pauseConfig.title;

    // En este orden: «Reanudar» primero, que es la que recibe el foco.
    this.#buttons = [
      this.#createButton(pauseConfig.resumeLabel, onResume),
      this.#createButton(pauseConfig.restartLabel, onRestart),
      this.#createButton(pauseConfig.abandonLabel, onAbandon),
    ];

    this.#root.append(title, ...this.#buttons.map(({ element }) => element));
    container.append(this.#root);
  }

  // Un <button> se activa con el ratón y con Intro/Espacio sin código extra; con Tab se pasa de uno a otro.
  #createButton(label, action) {
    const element = document.createElement('button');
    element.type = 'button';
    element.className = 'pause__button';
    element.textContent = label;
    const onClick = () => action();
    element.addEventListener('click', onClick);
    return { element, onClick };
  }

  /** Muestra el menú y da el foco a «Reanudar». */
  show() {
    this.#root.hidden = false;
    this.#buttons[0].element.focus();
  }

  hide() {
    this.#root.hidden = true;
  }

  /** Quita el menú y sus escuchas. */
  dispose() {
    for (const { element, onClick } of this.#buttons) element.removeEventListener('click', onClick);
    this.#root.remove();
  }
}
