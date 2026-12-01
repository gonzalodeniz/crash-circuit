// Minimapa de la carrera (DOM, SVG): el circuito y un marcador por coche (RF-049, RF-050).
// Solo dibuja las coordenadas que recibe (`logic/minimap.js`); no calcula ni decide nada de la competición.
// Los elementos se crean una vez y se reutilizan al repetir la carrera o cambiar de circuito (RNF-04).
// El aspecto sale de `ui.minimap` y se aplica con atributos SVG y CSSOM, que admite la CSP del build.

const SVG_NS = 'http://www.w3.org/2000/svg';

function setAttributes(element, attributes) {
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, String(value));
}

const round = (value) => Math.round(value * 100) / 100;

export class RaceMinimap {
  #config;
  #root;
  #svg;
  #road;
  #markers = []; // {element, isPlayer} en el orden en que se dibujan

  /**
   * @param {HTMLElement} container elemento donde se inserta el minimapa
   * @param {object} config sección `ui.minimap` de CONFIG
   */
  constructor(container, config) {
    this.#config = config;
    this.#root = document.createElement('div');
    this.#root.id = 'race-minimap';
    this.#root.className = 'minimap';
    this.#root.hidden = true;
    const { screenSize, top, right, background } = config;
    for (const [property, value] of Object.entries({ width: screenSize, top, right, background })) {
      this.#root.style.setProperty(property, value);
    }

    this.#svg = document.createElementNS(SVG_NS, 'svg');
    setAttributes(this.#svg, { role: 'img', 'aria-label': config.label });
    this.#road = document.createElementNS(SVG_NS, 'path');
    setAttributes(this.#road, { fill: 'none', stroke: config.road.color, 'stroke-linejoin': 'round' });
    this.#svg.append(this.#road);
    this.#root.append(this.#svg);
    container.append(this.#root);
  }

  /**
   * Dibuja el circuito de la carrera.
   * @param {{size: number, road: Array<{x: number, y: number}>, roadWidth: number}} layout
   */
  setLayout({ size, road, roadWidth }) {
    this.#svg.setAttribute('viewBox', `0 0 ${size} ${size}`);
    const points = road.map(({ x, y }) => `${round(x)} ${round(y)}`).join(' L ');
    setAttributes(this.#road, { d: `M ${points} Z`, 'stroke-width': round(roadWidth) });
  }

  /**
   * Coloca un marcador por cada entrada; los últimos quedan por encima.
   * @param {Array<{isPlayer: boolean, x: number, y: number}>} markers
   */
  update(markers) {
    while (this.#markers.length < markers.length) {
      const element = document.createElementNS(SVG_NS, 'circle');
      this.#svg.append(element);
      this.#markers.push({ element, isPlayer: null });
    }
    while (this.#markers.length > markers.length) this.#markers.pop().element.remove();

    markers.forEach(({ isPlayer, x, y }, index) => {
      const marker = this.#markers[index];
      if (marker.isPlayer !== isPlayer) this.#style(marker, isPlayer);
      setAttributes(marker.element, { cx: round(x), cy: round(y) });
    });
  }

  #style(marker, isPlayer) {
    const { radius, color, outlineColor, outlineWidth } = isPlayer ? this.#config.player : this.#config.rival;
    marker.isPlayer = isPlayer;
    setAttributes(marker.element, {
      class: isPlayer ? 'minimap__marker minimap__marker--player' : 'minimap__marker',
      r: radius,
      fill: color,
      stroke: outlineColor,
      'stroke-width': outlineWidth,
    });
  }

  show() {
    this.#root.hidden = false;
  }

  hide() {
    this.#root.hidden = true;
  }

  dispose() {
    this.#root.remove();
    this.#markers = [];
  }
}
