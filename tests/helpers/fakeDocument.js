// DOM mínimo para probar las pantallas sin navegador: solo lo que usan `ResultsScreen`, `MainMenu`,
// `PauseMenu`, `SummaryScreen`, `RaceHud`, `RaceMinimap` y `KeyboardInput`. No es una prueba (no termina en
// `.test.js`).

/** Algo que recibe escuchas (`window`, `document` o un elemento) y cuenta cuántas tiene. */
function fakeEventTarget() {
  const listeners = new Map(); // tipo de evento -> escuchas
  return {
    addEventListener(type, handler) {
      listeners.set(type, [...(listeners.get(type) ?? []), handler]);
    },
    removeEventListener(type, handler) {
      listeners.set(type, (listeners.get(type) ?? []).filter((other) => other !== handler));
    },
    /** Avisa a los escuchas, como haría el navegador. */
    dispatch(type, event = {}) {
      for (const handler of listeners.get(type) ?? []) handler(event);
    },
    /** Escuchas registradas ahora, de todos los tipos. (Es un método: el operador `...` no copia getters.) */
    listenerCount() {
      return [...listeners.values()].reduce((total, handlers) => total + handlers.length, 0);
    },
  };
}

export function fakeElement(tagName = 'div') {
  return {
    ...fakeEventTarget(),
    tagName,
    children: [],
    textContent: '',
    className: '',
    attributes: {},
    style: { setProperty() {} },
    parent: null,
    append(...nodes) {
      for (const node of nodes) node.parent = this;
      this.children.push(...nodes);
    },
    replaceChildren(...nodes) {
      for (const node of nodes) node.parent = this;
      this.children = nodes;
    },
    /** Guarda el atributo; `class` (la clase de los elementos SVG) se refleja en `className`, como en el navegador. */
    setAttribute(name, value) {
      this.attributes[name] = String(value);
      if (name === 'class') this.className = String(value);
    },
    focus() {},
    /** Sale del árbol, como en el navegador (no hace nada si no estaba en él). */
    remove() {
      if (!this.parent) return;
      const index = this.parent.children.indexOf(this);
      if (index >= 0) this.parent.children.splice(index, 1);
      this.parent = null;
    },
  };
}

/** Todos los elementos del árbol que tienen la clase indicada, en orden. */
export function findByClass(root, className) {
  return allElements(root).filter((node) => node.className.split(' ').includes(className));
}

export function allElements(node) {
  return [node, ...node.children.flatMap(allElements)];
}

/** Ejecuta `run` con un `document` falso y deja el global como estaba. */
export function withFakeDocument(run) {
  const previous = globalThis.document;
  globalThis.document = {
    ...fakeEventTarget(),
    hidden: false,
    createElement: fakeElement,
    createElementNS: (namespace, tagName) => fakeElement(tagName),
  };
  try {
    return run(fakeElement());
  } finally {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  }
}

/** Ejecuta `run` con un `window` falso, que recibe y cuenta escuchas, y deja el global como estaba. */
export function withFakeWindow(run) {
  const previous = globalThis.window;
  globalThis.window = fakeEventTarget();
  try {
    return run(globalThis.window);
  } finally {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  }
}
