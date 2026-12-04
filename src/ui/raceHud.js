// HUD de la carrera (DOM): señal de la cuenta atrás, posición, puntos, diferencia con el líder, vuelta,
// cronómetro y velocidad (RF-020, RF-043…RF-048) y, en contrarreloj, tiempo restante, tramo y tiempo total
// (RF-070, RF-063 parcial).
// Solo dibuja los textos que recibe; no calcula nada ni decide nada de la competición.

// Un elemento por texto: clave de `update` y clase CSS.
const FIELDS = Object.freeze({
  signal: 'hud__signal',
  remaining: 'hud__remaining',
  position: 'hud__position',
  points: 'hud__points',
  gap: 'hud__gap',
  section: 'hud__section',
  lap: 'hud__lap',
  time: 'hud__timer',
  speed: 'hud__speed',
});

// Clase del tiempo restante con el aviso de poco tiempo (aspecto en `styles.css`).
const LOW_TIME_CLASS = 'hud__remaining hud__remaining--low';

export class RaceHud {
  #root;
  #elements = {};

  /**
   * @param {HTMLElement} container elemento donde se inserta el HUD
   */
  constructor(container) {
    this.#root = document.createElement('div');
    this.#root.id = 'race-hud';
    this.#root.className = 'hud';
    this.#root.hidden = true;

    for (const [key, className] of Object.entries(FIELDS)) {
      this.#elements[key] = document.createElement('div');
      this.#elements[key].className = className;
    }
    this.#elements.signal.setAttribute('aria-live', 'assertive');

    // Posición, puntos, diferencia con el líder, tramo, vuelta y tiempo van juntos arriba a la izquierda; arriba a
    // la derecha es del minimapa (`raceMinimap.js`, RF-049). El tiempo restante va arriba en el centro, grande.
    const panel = document.createElement('div');
    panel.className = 'hud__panel';
    const { position, points, gap, section, lap, time } = this.#elements;
    panel.append(position, points, gap, section, lap, time);

    this.#root.append(this.#elements.signal, this.#elements.remaining, panel, this.#elements.speed);
    container.append(this.#root);
  }

  /**
   * @param {{signal: string, remaining: string, lowTime: boolean, position: string, points: string, gap: string,
   *   section: string, lap: string, time: string, speed: string}} texts textos ya formateados (un texto '' no se
   *   ve), p. ej. «Pos 3/10», «Puntos 55», «Líder +1,2 s», «Tiempo 9,8 s», «Tramo 2/5» o «120 km/h»; `lowTime`
   *   activa el aviso de poco tiempo en el tiempo restante
   */
  update(texts) {
    for (const [key, element] of Object.entries(this.#elements)) {
      if (element.textContent !== texts[key]) element.textContent = texts[key];
    }
    const remainingClass = texts.lowTime ? LOW_TIME_CLASS : FIELDS.remaining;
    if (this.#elements.remaining.className !== remainingClass) this.#elements.remaining.className = remainingClass;
  }

  /**
   * Con la pausa abierta, la señal de salida no se ve: quedaría debajo del menú de pausa (RNF-08). Al
   * reanudar vuelve a verse si aún no ha pasado su tiempo.
   * @param {boolean} paused
   */
  setPaused(paused) {
    this.#elements.signal.hidden = paused;
  }

  show() {
    this.#root.hidden = false;
  }

  hide() {
    this.#root.hidden = true;
  }

  dispose() {
    this.#root.remove();
  }
}
