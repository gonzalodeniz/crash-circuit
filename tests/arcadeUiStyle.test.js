// Pruebas de la estética arcade retro de la interfaz (RF-076, RNF-11): las tipografías son del sistema, sin
// ficheros de letra ni descargas, y las tipografías, los colores y los marcos están en `:root` de `styles.css`
// y se aplican igual en todas las pantallas. El contraste de cada pareja lo prueba `tests/contrast.test.js`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const STYLES = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
const INDEX_HTML = readFileSync(new URL('../src/index.html', import.meta.url), 'utf8');

const withoutComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');
const CSS = withoutComments(STYLES);

/** Reglas sin anidar (también las de dentro de `@media`): {selector, declarations: Map(propiedad → valor)}. */
function cssRules(css) {
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({
    selector: selector.trim(),
    declarations: new Map(body.split(';').map((part) => part.trim()).filter(Boolean).map((part) => {
      const colon = part.indexOf(':');
      return [part.slice(0, colon).trim(), part.slice(colon + 1).trim()];
    })),
  }));
}

const RULES = cssRules(CSS);
const ROOT = RULES.find(({ selector }) => selector === ':root').declarations;

/** Reglas cuyo selector (o uno de sus selectores separados por comas) es exactamente `selector`. */
const rulesFor = (selector) => RULES.filter((rule) => rule.selector.split(',').map((part) => part.trim()).includes(selector));
/** Valor de `property` para `selector`, de la última regla que lo declara (como la cascada con igual especificidad). */
function declared(selector, property) {
  const values = rulesFor(selector).map(({ declarations }) => declarations.get(property)).filter(Boolean);
  return values.at(-1);
}

const FONT_VARIABLES = ['--font-display', '--font-body', '--font-digits'];
const GENERIC_FAMILIES = ['sans-serif', 'serif', 'monospace', 'system-ui', 'ui-monospace'];

test('las tipografías son del sistema: sin ficheros de letra, @font-face ni descargas (RNF-11, RF-060)', () => {
  assert.doesNotMatch(CSS, /@font-face|@import|url\(/i, 'styles.css no carga letras ni recursos');
  assert.doesNotMatch(INDEX_HTML, /fonts\.|<link\b(?![^>]*href="\.\/styles\.css")/i, 'la página solo enlaza styles.css');
  for (const name of FONT_VARIABLES) {
    const stack = ROOT.get(name);
    assert.ok(stack, `:root define ${name}`);
    const families = stack.split(',').map((family) => family.trim().replace(/^"|"$/g, ''));
    assert.ok(GENERIC_FAMILIES.includes(families.at(-1)), `${name} termina en una familia genérica: ${stack}`);
  }
});

test('cada letra de la interfaz sale de las variables de :root (RF-076)', () => {
  const fontRules = RULES.filter(({ declarations }) => declarations.has('font-family'));
  assert.ok(fontRules.length > 10, 'se revisan las reglas con tipografía');
  for (const { selector, declarations } of fontRules) {
    assert.match(declarations.get('font-family'), /^var\(--font-(display|body|digits)\)$/, `${selector} usa una tipografía suelta`);
  }
  // Ninguna pantalla se queda con la letra del navegador: cada contenedor elige la suya.
  for (const screen of ['.menu', '.selection', '.hud', '.pause', '.results', '.webgl-notice']) {
    assert.match(declared(screen, 'font-family') ?? '', /^var\(--font-/, `${screen} elige su tipografía`);
  }
});

test('los rótulos de todas las pantallas comparten letra, color y sombras (RF-076)', () => {
  const titles = ['.menu__title', '.selection__title', '.selection__subtitle', '.pause__title', '.results__title'];
  const look = (selector) => ['font-family', 'font-style', 'color', 'text-shadow'].map((property) => declared(selector, property));
  const [first, ...others] = titles.map(look);
  assert.deepEqual(first, ['var(--font-display)', 'italic', 'var(--title-text)', first[3]]);
  assert.match(first[3], /var\(--title-shadow\).*var\(--shadow\)/);
  for (const [index, other] of others.entries()) assert.deepEqual(other, first, `${titles[index + 1]} tiene otro aspecto`);
});

test('los botones de todas las pantallas comparten letra, colores y marco (RF-076)', () => {
  const buttons = ['.menu__start', '.selection__button', '.results__button', '.pause__button'];
  const properties = ['font-family', 'color', 'background', 'border', 'border-radius', 'box-shadow'];
  const look = (selector) => properties.map((property) => declared(selector, property));
  const [first, ...others] = buttons.map(look);
  assert.deepEqual(first.slice(0, 4), ['var(--font-display)', 'var(--button-text)', 'var(--button-bg)', 'var(--frame-width) solid var(--frame)']);
  for (const [index, other] of others.entries()) assert.deepEqual(other, first, `${buttons[index + 1]} tiene otro aspecto`);
  // Con el ratón encima o con el foco, los cuatro cambian igual.
  for (const button of buttons) {
    for (const state of [':hover', ':focus-visible']) {
      assert.equal(declared(`${button}${state}`, 'background'), 'var(--button-active-bg)', `${button}${state}`);
    }
  }
});

test('el HUD, el minimapa, la clasificación y el resumen llevan el mismo marco (RF-076)', () => {
  for (const selector of ['.hud__signal', '.hud__remaining', '.hud__speed', '.minimap', '.results__classification', '.selection__summary']) {
    assert.equal(declared(selector, 'border'), 'var(--frame-width) solid var(--frame)', `${selector}: marco`);
    assert.equal(declared(selector, 'box-shadow'), 'var(--frame-offset) var(--frame-offset) 0 var(--shadow)', `${selector}: sombra`);
  }
  // Los datos del panel del HUD, con la franja del marco y el fondo de las placas.
  assert.equal(declared('.hud__points', 'border-left'), 'var(--hud-item-stripe) solid var(--frame)');
  assert.equal(declared('.hud__points', 'background'), 'var(--panel-bg)');
});

test('el aviso de poco tiempo sigue destacando sobre el resto del HUD (RF-070, RNF-08)', () => {
  const low = '.hud__remaining--low';
  assert.equal(declared(low, 'background'), 'var(--hud-warning-bg)');
  assert.equal(declared(low, 'color'), 'var(--hud-warning-text)');
  assert.equal(declared(low, 'border-color'), 'var(--highlight)', 'su marco no es el del resto del HUD');
  // Late (salvo con «menos movimiento», que lo deja solo con el color: la regla de la media query va detrás).
  const animations = rulesFor(low).map(({ declarations }) => declarations.get('animation')).filter(Boolean);
  assert.match(animations[0], /hud-low-time/);
  assert.deepEqual(animations.slice(1), ['none']);
  assert.notEqual(ROOT.get('--hud-warning-bg'), ROOT.get('--panel-bg'));
  assert.notEqual(ROOT.get('--highlight'), ROOT.get('--frame'));
});
