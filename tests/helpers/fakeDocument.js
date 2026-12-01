// DOM mínimo para probar las pantallas sin navegador: solo lo que usa `ResultsScreen`. No es una prueba
// (no termina en `.test.js`).

export function fakeElement(tagName = 'div') {
  return {
    tagName,
    children: [],
    textContent: '',
    className: '',
    append(...nodes) {
      this.children.push(...nodes);
    },
    replaceChildren(...nodes) {
      this.children = nodes;
    },
    setAttribute() {},
    addEventListener() {},
    removeEventListener() {},
    focus() {},
    remove() {},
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
  globalThis.document = { createElement: fakeElement };
  try {
    return run(fakeElement());
  } finally {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  }
}
