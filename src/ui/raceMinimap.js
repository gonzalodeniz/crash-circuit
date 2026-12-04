// Minimapa de la carrera (DOM, SVG): el circuito y un marcador por coche (RF-049, RF-050) o, en contrarreloj, la
// ruta abierta con sus checkpoints, la meta y el coche del jugador (RF-071, RF-063 parcial).
// Solo dibuja las coordenadas que recibe (`logic/minimap.js`); no calcula ni decide nada de la competición.
// Los elementos se crean una vez y se reutilizan al repetir la carrera o cambiar de circuito, de ruta o de modo
// (RNF-04): solo se crean o quitan las rayas y los marcadores que faltan o sobran.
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
  #gateGroup; // rayas de las puertas de la ruta, entre la calzada y los marcadores
  #gates = []; // {outline, line, kind} en el orden en que se dibujan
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
    this.#gateGroup = document.createElementNS(SVG_NS, 'g');
    this.#svg.append(this.#road, this.#gateGroup);
    this.#root.append(this.#svg);
    container.append(this.#root);
  }

  /**
   * Dibuja el circuito o la ruta de la partida: la línea central (cerrada solo en un circuito) y, en una ruta, una
   * raya por checkpoint y la de la meta, cada una sobre su borde oscuro.
   * @param {{size: number, road: Array<{x: number, y: number}>, roadWidth: number, closed: boolean,
   *   gates: Array<{kind: 'checkpoint'|'finish', from: {x: number, y: number}, to: {x: number, y: number}}>}} layout
   */
  setLayout({ size, road, roadWidth, closed, gates }) {
    this.#svg.setAttribute('viewBox', `0 0 ${size} ${size}`);
    this.#svg.setAttribute('aria-label', closed ? this.#config.label : this.#config.routeLabel);
    const points = road.map(({ x, y }) => `${round(x)} ${round(y)}`).join(' L ');
    setAttributes(this.#road, { d: `M ${points}${closed ? ' Z' : ''}`, 'stroke-width': round(roadWidth) });
    this.#setGates(gates);
  }

  // Las rayas que sobran (al pasar de una ruta a un circuito) se ocultan en vez de quitarse: la reserva solo crece
  // hasta las puertas de la ruta con más checkpoints y se reutiliza.
  #setGates(gates) {
    while (this.#gates.length < gates.length) {
      const outline = document.createElementNS(SVG_NS, 'line');
      const line = document.createElementNS(SVG_NS, 'line');
      this.#gateGroup.append(outline, line);
      this.#gates.push({ outline, line, kind: null });
    }
    this.#gates.forEach((gate, index) => {
      const shown = gates[index];
      const display = shown ? 'inline' : 'none';
      setAttributes(gate.outline, { display });
      setAttributes(gate.line, { display });
      if (!shown) return;
      if (gate.kind !== shown.kind) this.#styleGate(gate, shown.kind);
      const { from, to } = shown;
      const ends = { x1: round(from.x), y1: round(from.y), x2: round(to.x), y2: round(to.y) };
      setAttributes(gate.outline, ends);
      setAttributes(gate.line, ends);
    });
  }

  #styleGate(gate, kind) {
    const { color, width, outlineColor, outlineWidth } = this.#config.gates[kind];
    gate.kind = kind;
    setAttributes(gate.outline, {
      class: `minimap__gate-outline minimap__gate-outline--${kind}`,
      stroke: outlineColor,
      'stroke-width': width + 2 * outlineWidth,
    });
    setAttributes(gate.line, { class: `minimap__gate minimap__gate--${kind}`, stroke: color, 'stroke-width': width });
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
    this.#gates = [];
  }
}
