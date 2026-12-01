// Entrada de teclado (DOM). Solo recoge las teclas pulsadas y avisa de la tecla de pausa; no decide nada de
// la conducción ni de la pausa. Mientras está activa, ni las flechas ni las teclas de pausa disparan acciones
// del navegador (RF-010).

export class KeyboardInput {
  #controlKeys;
  #pauseKeys;
  #onPause;
  #pressed = new Set();
  #enabled = false;
  #paused = false;
  #onKeyDown = (event) => {
    if (!this.#enabled) return;
    if (this.#pauseKeys.has(event.code)) {
      // Con modificadores es un atajo del navegador (p. ej. Ctrl+P), no la tecla de pausa.
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      event.preventDefault();
      if (!event.repeat) this.#onPause(); // mantenerla pulsada no alterna la pausa
      return;
    }
    if (!this.#controlKeys.has(event.code)) return;
    event.preventDefault(); // evita el desplazamiento de la página y otras acciones del navegador
    if (!this.#paused) this.#pressed.add(event.code);
  };
  #onKeyUp = (event) => {
    if (!this.#controlKeys.has(event.code)) return;
    if (this.#enabled) event.preventDefault();
    this.#pressed.delete(event.code);
  };
  #onBlur = () => this.#pressed.clear();

  /**
   * @param {object} controls sección `controls` de CONFIG
   * @param {{onPause?: () => void}} [callbacks] `onPause`: se ha pulsado una tecla de pausa
   */
  constructor(controls, { onPause = () => {} } = {}) {
    this.#pauseKeys = new Set(controls.pause);
    this.#onPause = onPause;
    this.#controlKeys = new Set([
      controls.steerLeft,
      controls.steerRight,
      controls.accelerate,
      controls.brakeReverse,
    ]);
    window.addEventListener('keydown', this.#onKeyDown);
    window.addEventListener('keyup', this.#onKeyUp);
    window.addEventListener('blur', this.#onBlur);
  }

  /** Activa o desactiva la captura de las teclas (activa solo durante la carrera, también en pausa). */
  setEnabled(enabled) {
    this.#enabled = enabled;
    if (!enabled) this.#pressed.clear();
  }

  /**
   * En pausa se olvidan las teclas pulsadas y las flechas no se registran (el coche no arranca con ellas al
   * reanudar), pero siguen sin actuar sobre el navegador.
   */
  setPaused(paused) {
    this.#paused = paused;
    if (paused) this.#pressed.clear();
  }

  /** Códigos de las teclas de conducción pulsadas ahora. */
  get pressedKeys() {
    return this.#pressed;
  }

  dispose() {
    window.removeEventListener('keydown', this.#onKeyDown);
    window.removeEventListener('keyup', this.#onKeyUp);
    window.removeEventListener('blur', this.#onBlur);
  }
}
