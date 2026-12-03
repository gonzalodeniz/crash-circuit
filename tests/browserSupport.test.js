// Pruebas de RNF-01 (navegadores de escritorio con WebGL), sin navegador: si no se puede crear el renderizador
// WebGL, el juego muestra un aviso claro y no arranca; y el build se compila para Chrome, Edge y Firefox sin usar
// APIs más nuevas que las versiones mínimas de la matriz.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { CONFIG } from '../src/config/config.js';
import { showWebglNotice } from '../src/ui/webglNotice.js';
import { allElements, fakeElement, findByClass, withFakeDocument } from './helpers/fakeDocument.js';

const NOTICE = CONFIG.ui.webglNotice;

/** Los textos del aviso, en el orden en que se ven. */
function noticeTexts(root) {
  return ['webgl-notice__title', 'webgl-notice__message', 'webgl-notice__hint']
    .map((className) => findByClass(root, className)[0]?.textContent);
}

test('los textos del aviso están en la configuración, en español y sin jerga técnica', () => {
  for (const key of ['title', 'message', 'hint']) {
    assert.equal(typeof NOTICE[key], 'string', key);
    assert.ok(NOTICE[key].length > 0, key);
  }
  const all = `${NOTICE.title} ${NOTICE.message} ${NOTICE.hint}`;
  // Dice qué hace falta: un navegador de escritorio con gráficos 3D (WebGL) activados.
  assert.match(all, /navegador de escritorio/);
  assert.match(all, /gráficos 3D \(WebGL\)/);
  assert.match(all, /activad/);
  assert.match(all, /Chrome/);
  assert.match(all, /Edge/);
  assert.match(all, /Firefox/);
  // Nada de lo que escribe Three.js en la consola ni términos de programación.
  assert.doesNotMatch(all, /error|context|contexto|renderer|renderizador|three|exception|excepción|undefined|null/i);
});

test('el aviso muestra los tres textos que recibe, se anuncia al aparecer y no tiene botones', () => {
  withFakeDocument((container) => {
    // Elementos que, además, recuerdan sus atributos.
    globalThis.document.createElement = (tagName) => {
      const element = fakeElement(tagName);
      element.attributes = {};
      element.setAttribute = (name, value) => { element.attributes[name] = value; };
      return element;
    };
    const root = showWebglNotice(container, NOTICE);
    assert.deepEqual(container.children, [root]);
    assert.equal(root.className, 'webgl-notice');
    assert.equal(root.attributes.role, 'alert', 'los lectores de pantalla lo anuncian');
    assert.deepEqual(noticeTexts(root), [NOTICE.title, NOTICE.message, NOTICE.hint]);
    assert.equal(allElements(root).filter((node) => node.tagName === 'button').length, 0);
  });
});

/**
 * Carga `src/main.js`, el punto de entrada real, en una página falsa cuyo lienzo no puede crear un contexto WebGL
 * (como un navegador sin WebGL o con la aceleración por hardware desactivada). El `WebGLRenderer` es el de
 * Three.js.
 */
async function loadMainWithoutWebgl() {
  const page = {
    body: fakeElement('body'),
    canvas: { ...fakeElement('canvas'), getContext: () => null },
    frames: 0,
    consoleErrors: [],
  };
  const document = {
    ...fakeElement('document'),
    hidden: false,
    body: page.body,
    createElement: fakeElement,
    createElementNS: (namespace, tagName) => fakeElement(tagName),
    getElementById: (id) => (id === 'game-canvas' ? page.canvas : null),
  };
  const window = { ...fakeElement('window'), innerWidth: 1280, innerHeight: 720, devicePixelRatio: 1, location: { search: '' } };
  page.document = document;
  page.window = window;

  const saved = Object.fromEntries(['document', 'window', 'requestAnimationFrame'].map((key) => [key, globalThis[key]]));
  const consoleError = console.error;
  Object.assign(globalThis, { document, window, requestAnimationFrame: () => { page.frames += 1; } });
  console.error = (...args) => page.consoleErrors.push(args.join(' '));
  try {
    await import('../src/main.js');
  } finally {
    console.error = consoleError;
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
  }
  return page;
}

test('sin WebGL, main.js muestra el aviso en lugar del juego, sin errores sin capturar y sin iniciar el bucle', async () => {
  // Si `main.js` dejara escapar el error de Three.js, el `import` fallaría y la prueba también.
  const page = await loadMainWithoutWebgl();

  assert.ok(page.consoleErrors.some((line) => line.includes('Error creating WebGL context')),
    'el renderizador WebGL de Three.js ha fallado de verdad al crear el contexto');
  // En la página solo está el aviso, con los textos de la configuración.
  assert.equal(page.body.children.length, 1);
  const [notice] = page.body.children;
  assert.equal(notice.className, 'webgl-notice');
  assert.deepEqual(noticeTexts(notice), [NOTICE.title, NOTICE.message, NOTICE.hint]);
  // El juego no ha arrancado: ningún fotograma pedido, ni menús, ni teclado, ni sonido, ni escena.
  assert.equal(page.frames, 0, 'no se inicia el bucle de juego');
  assert.equal(findByClass(page.body, 'menu').length, 0, 'no se crea el menú principal');
  assert.equal(page.window.listenerCount(), 0, 'no se escuchan teclas, clics ni cambios de tamaño');
  assert.equal(page.document.listenerCount(), 0, 'no se escucha la visibilidad de la pestaña');
});

test('el build se compila para las versiones mínimas de Chrome, Edge y Firefox y no usa APIs más nuevas', async () => {
  const { default: viteConfig, BROWSER_TARGETS } = await import('../vite.config.js');
  assert.equal(viteConfig.build.target, BROWSER_TARGETS, 'el build usa el objetivo de la matriz');
  // Solo los tres navegadores de la matriz, cada uno con su versión mínima (Safari y móviles quedan fuera).
  assert.deepEqual(BROWSER_TARGETS.map((target) => target.replace(/\d+$/, '')).sort(), ['chrome', 'edge', 'firefox']);
  const minimum = Object.fromEntries(BROWSER_TARGETS.map((target) => [target.replace(/\d+$/, ''), Number(target.match(/\d+$/)[0])]));
  assert.ok(minimum.chrome >= 89 && minimum.edge === minimum.chrome && minimum.firefox >= 89,
    'admiten WebGL 2, módulos ES y la sintaxis actual');

  // Build real, en memoria (no escribe `dist/`). Si la sintaxis no se pudiera traducir para el objetivo, fallaría.
  const { build } = await import('vite');
  const result = await build({
    configFile: fileURLToPath(new URL('../vite.config.js', import.meta.url)),
    root: fileURLToPath(new URL('../src/', import.meta.url)),
    logLevel: 'silent',
    build: { write: false, emptyOutDir: false },
  });
  const chunks = [result].flat().flatMap((output) => output.output).filter((item) => item.type === 'chunk');
  const code = chunks.map((chunk) => chunk.code).join('\n');
  assert.ok(code.includes(NOTICE.title), 'el aviso forma parte del build');

  // APIs de JavaScript posteriores a Chrome/Edge 107 o Firefox 104, que el build no traduce ni completa: no deben
  // aparecer ni en el juego ni en Three.js.
  const newerApis = [
    '.toSorted(', '.toReversed(', '.toSpliced(', 'Object.groupBy', 'Map.groupBy', 'Promise.withResolvers',
    'Array.fromAsync', '.isSubsetOf(', '.isSupersetOf(', '.isDisjointFrom(', '.symmetricDifference(',
    'Iterator.from', 'Promise.try', 'RegExp.escape', 'Float16Array', 'Math.sumPrecise', 'Error.isError',
    'fromBase64', 'toBase64', 'fromHex', '.isWellFormed(', '.toWellFormed(', '.transferToFixedLength(',
  ];
  for (const api of newerApis) assert.ok(!code.includes(api), `el build no usa ${api}`);
});
