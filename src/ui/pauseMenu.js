// Menú de pausa (RF-026). Solo interfaz: no decide nada del juego; avisa con `onResume`.

export class PauseMenu {
  #root;
  #resumeButton;
  #onClick;

  /**
   * @param {HTMLElement} container elemento donde se inserta el menú
   * @param {object} pauseConfig sección `ui.pause` de CONFIG
   * @param {{onResume: () => void}} callbacks acciones que el jugador puede elegir
   */
  constructor(container, pauseConfig, { onResume }) {
    this.#root = document.createElement('div');
    this.#root.id = 'pause-menu';
    this.#root.className = 'pause';
    this.#root.hidden = true;
    this.#root.setAttribute('role', 'dialog');
    this.#root.setAttribute('aria-label', pauseConfig.title);

    const title = document.createElement('h2');
    title.className = 'pause__title';
    title.textContent = pauseConfig.title;

    // Un <button> se activa con el ratón y con Intro/Espacio sin código extra.
    this.#resumeButton = document.createElement('button');
    this.#resumeButton.type = 'button';
    this.#resumeButton.className = 'pause__button';
    this.#resumeButton.textContent = pauseConfig.resumeLabel;
    this.#onClick = () => onResume();
    this.#resumeButton.addEventListener('click', this.#onClick);

    this.#root.append(title, this.#resumeButton);
    container.append(this.#root);
  }

  /** Muestra el menú y da el foco a «Reanudar». */
  show() {
    this.#root.hidden = false;
    this.#resumeButton.focus();
  }

  hide() {
    this.#root.hidden = true;
  }

  /** Quita el menú y sus escuchas. */
  dispose() {
    this.#resumeButton.removeEventListener('click', this.#onClick);
    this.#root.remove();
  }
}
