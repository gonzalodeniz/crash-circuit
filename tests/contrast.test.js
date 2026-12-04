// Pruebas de RNF-08: contraste de los textos del HUD, la pausa y los resultados con su fondo (4,5:1, o 3:1 en
// textos grandes, criterio AA de WCAG 2.1) y del minimapa con el suyo (3:1, el de los elementos gráficos), y
// que esos colores están solo en `styles.css` y en la configuración.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { CONFIG } from '../src/config/config.js';

const STYLES = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');

const MIN_TEXT = 4.5;
const MIN_LARGE_TEXT = 3;
const MIN_GRAPHIC = 3;
// Lo que puede haber detrás de un fondo semitransparente: la escena, de la parte más clara (cielo, líneas
// blancas) a la más oscura. Se toma el peor de los dos.
const SCENE_EXTREMES = ['#ffffff', '#000000'];

// --- Cálculo del contraste (WCAG 2.1) ---------------------------------------------------------------------

/** `#rgb`, `#rrggbb`, `rgb(r, g, b)` o `rgba(r, g, b, a)` → {r, g, b, a} (canales de 0 a 255, `a` de 0 a 1). */
function parseColor(text) {
  const value = text.trim().toLowerCase();
  let match = value.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/);
  if (match) {
    const hex = match[1].length === 3 ? [...match[1]].map((c) => c + c).join('') : match[1];
    return { r: parseInt(hex.slice(0, 2), 16), g: parseInt(hex.slice(2, 4), 16), b: parseInt(hex.slice(4, 6), 16), a: 1 };
  }
  match = value.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/);
  if (match) return { r: Number(match[1]), g: Number(match[2]), b: Number(match[3]), a: match[4] === undefined ? 1 : Number(match[4]) };
  throw new Error(`color no reconocido: ${text}`);
}

/** Color opaco que se ve al poner `top` (con su transparencia) sobre `bottom` (opaco), como el navegador. */
function composite(top, bottom) {
  const mix = (channel) => top[channel] * top.a + bottom[channel] * (1 - top.a);
  return { r: mix('r'), g: mix('g'), b: mix('b'), a: 1 };
}

function relativeLuminance({ r, g, b }) {
  const linear = (channel) => {
    const c = channel / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

function contrastRatio(a, b) {
  const [light, dark] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

/** Peor contraste de un color sobre un fondo, con el fondo (si es semitransparente) sobre cada extremo de la escena. */
function worstContrast(foreground, background) {
  return Math.min(...SCENE_EXTREMES.map((scene) => {
    const back = composite(parseColor(background), parseColor(scene));
    return contrastRatio(composite(parseColor(foreground), back), back);
  }));
}

// --- Lectura de styles.css ------------------------------------------------------------------------------

const withoutComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');

/** Reglas sin anidar (también las de dentro de `@media`): {selector, declarations: [[propiedad, valor]]}. */
function cssRules(css) {
  return [...withoutComments(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({
    selector: selector.trim(),
    declarations: body.split(';').map((part) => part.trim()).filter(Boolean).map((part) => {
      const colon = part.indexOf(':');
      return [part.slice(0, colon).trim(), part.slice(colon + 1).trim()];
    }),
  }));
}

/** Propiedades personalizadas de `:root`: nombre → valor. */
function rootProperties(css) {
  const root = cssRules(css).find((rule) => rule.selector === ':root');
  assert.ok(root, 'styles.css define los colores en :root');
  return new Map(root.declarations.filter(([name]) => name.startsWith('--')));
}

const PROPERTIES = rootProperties(STYLES);
const cssColor = (name) => {
  assert.ok(PROPERTIES.has(name), `styles.css define ${name}`);
  return PROPERTIES.get(name);
};

// --- Parejas de texto y fondo -----------------------------------------------------------------------------

// Cada texto del HUD, la pausa, los resultados, el menú, la selección y el aviso sin WebGL con el fondo sobre
// el que se lee. `large`: solo los textos grandes de WCAG (24 px, o 18,66 px en negrita) admiten 3:1.
const TEXT_PAIRS = [
  { what: 'HUD: datos', text: '--text', background: '--panel-bg' },
  { what: 'HUD: señal de salida', text: '--title-text', background: '--panel-bg', large: true },
  { what: 'HUD: tiempo restante con el aviso de poco tiempo', text: '--hud-warning-text', background: '--hud-warning-bg' },
  { what: 'menú principal: título', text: '--title-text', background: '--menu-overlay', large: true },
  { what: 'pausa: título', text: '--title-text', background: '--pause-overlay', large: true },
  { what: 'resultados: textos y clasificación', text: '--text', background: '--results-overlay' },
  { what: 'resultados: título y aviso de victoria', text: '--title-text', background: '--results-overlay' },
  { what: 'resultados: «estimado» y «provisional»', text: '--results-estimated', background: '--results-overlay' },
  { what: 'resultados: fila del jugador', text: '--results-player-text', background: '--results-player-bg' },
  { what: 'selección: títulos', text: '--title-text', background: '--panel-bg' },
  { what: 'selección: opciones y resumen', text: '--text', background: '--panel-bg' },
  { what: 'botones y opción elegida de la selección', text: '--button-text', background: '--button-bg' },
  { what: 'botones con el ratón encima o con el foco', text: '--button-active-text', background: '--button-active-bg' },
  { what: 'aviso sin WebGL: textos', text: '--text', background: '--notice-bg' },
  { what: 'aviso sin WebGL: título', text: '--title-text', background: '--notice-bg' },
];

// Colores de :root que no son ni texto ni fondo de un texto, con el motivo.
const NOT_TEXT = {
  '--page-bg': 'fondo de la página detrás del lienzo, que la escena o el aviso tapan enteros',
  '--shadow': 'sombra dura de textos y marcos; solo los refuerza',
  '--title-shadow': 'primera sombra de los rótulos; solo los refuerza',
  '--frame': 'marco de paneles, botones y minimapa; el texto se lee sobre el fondo de cada uno',
  '--highlight': 'contorno de foco, borde de la opción con el ratón encima y marco del aviso de poco tiempo',
};

// Propiedades de :root que no son colores (tipografías y medidas de los marcos).
const NOT_COLOR = ['--font-display', '--font-body', '--font-digits', '--frame-width', '--frame-radius', '--frame-offset'];

test('el cálculo del contraste da los valores de referencia de WCAG', () => {
  const ratio = (a, b) => contrastRatio(parseColor(a), parseColor(b));
  assert.equal(ratio('#ffffff', '#000000'), 21);
  assert.equal(ratio('#000', '#fff'), 21, 'no depende del orden y admite #rgb');
  assert.equal(ratio('#777777', '#777777'), 1);
  assert.equal(Math.round(ratio('#777777', '#ffffff') * 100) / 100, 4.48, 'gris #777 sobre blanco: justo por debajo de 4,5');
  assert.equal(Math.round(ratio('rgb(118, 118, 118)', '#fff') * 100) / 100, 4.54);
  // Un negro al 50 % sobre blanco se ve como un gris medio.
  const half = composite(parseColor('rgba(0, 0, 0, 0.5)'), parseColor('#fff'));
  assert.deepEqual([half.r, half.g, half.b], [127.5, 127.5, 127.5]);
  assert.throws(() => parseColor('blue'), /no reconocido/);
});

test('un fondo semitransparente se comprueba sobre la escena más clara y la más oscura', () => {
  // Texto blanco sobre negro al 30 %: sobre la escena oscura se lee, sobre la clara no.
  assert.ok(worstContrast('#fff', 'rgba(0, 0, 0, 0.3)') < MIN_TEXT);
  // Texto oscuro sobre blanco al 30 %: al revés.
  assert.ok(worstContrast('#000', 'rgba(255, 255, 255, 0.3)') < MIN_TEXT);
  assert.equal(worstContrast('#fff', '#000'), 21, 'un fondo opaco no depende de la escena');
});

test('cada texto del HUD, la pausa y los resultados tiene el contraste mínimo con su fondo (RNF-08)', () => {
  for (const { what, text, background, large = false } of TEXT_PAIRS) {
    const ratio = worstContrast(cssColor(text), cssColor(background));
    const minimum = large ? MIN_LARGE_TEXT : MIN_TEXT;
    assert.ok(ratio >= minimum, `${what}: ${ratio.toFixed(2)}:1, mínimo ${minimum}:1`);
  }
});

test('cada color de styles.css tiene su pareja de contraste o un motivo para no tenerla', () => {
  const paired = new Set(TEXT_PAIRS.flatMap(({ text, background }) => [text, background]));
  for (const name of PROPERTIES.keys()) {
    if (NOT_COLOR.includes(name)) continue;
    parseColor(PROPERTIES.get(name)); // falla si no es un color reconocido
    assert.ok(paired.has(name) || name in NOT_TEXT, `${name} no está en ninguna pareja de contraste`);
  }
  for (const name of [...Object.keys(NOT_TEXT), ...NOT_COLOR]) assert.ok(PROPERTIES.has(name), `${name} ya no existe en styles.css`);
});

test('todas las pantallas toman sus colores de :root, no de valores sueltos (RF-076)', () => {
  const rules = cssRules(STYLES).filter(({ selector }) => selector !== ':root');
  for (const screen of ['hud', 'minimap', 'pause', 'results', 'menu', 'selection', 'webgl-notice']) {
    assert.ok(rules.some(({ selector }) => selector.includes(`.${screen}`)), `se revisan las reglas de .${screen}`);
  }
  for (const { selector, declarations } of rules) {
    for (const [property, value] of declarations) {
      if (!/^(color|background|background-color|border(-[a-z]+)*|outline|text-shadow|box-shadow)$/.test(property)) continue;
      const literal = value.match(/#[0-9a-f]{3,8}\b|rgba?\(|\b(white|black|red|yellow|blue|green|orange|gray|grey)\b/i);
      assert.equal(literal, null, `${selector} { ${property}: ${value} } usa un color suelto; debe usar var(--…)`);
    }
  }
});

test('el código de la interfaz no lleva colores escritos: salen de styles.css o de la configuración', () => {
  const files = [
    ...readdirSync(new URL('../src/ui/', import.meta.url)).filter((name) => name.endsWith('.js')).map((name) => `ui/${name}`),
    'game.js',
    'main.js',
  ];
  for (const file of files) {
    const code = readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8');
    assert.equal(code.match(/['"`]#[0-9a-f]{3,8}['"`]|rgba?\(/i), null, `${file} tiene un color escrito`);
  }
});

test('el minimapa distingue calzada y marcadores de su fondo y los marcadores de la calzada (RNF-08, RF-050)', () => {
  const { background, road, rival, player } = CONFIG.ui.minimap;
  const pairs = [
    ['calzada sobre el fondo', road.color, background],
    ['marcador de un rival sobre el fondo', rival.color, background],
    ['marcador del jugador sobre el fondo', player.color, background],
    ['borde del marcador de un rival sobre la calzada', rival.outlineColor, road.color],
    ['borde del marcador del jugador sobre la calzada', player.outlineColor, road.color],
  ];
  for (const [what, foreground, back] of pairs) {
    const ratio = worstContrast(foreground, back);
    assert.ok(ratio >= MIN_GRAPHIC, `minimapa, ${what}: ${ratio.toFixed(2)}:1, mínimo ${MIN_GRAPHIC}:1`);
  }
  // El borde ocupa una parte visible del marcador: al menos una unidad del dibujo, y el del jugador destaca.
  assert.ok(rival.outlineWidth >= 1 && player.outlineWidth >= 1);
  assert.ok(player.radius > rival.radius && player.color !== rival.color);
});

test('en contrarreloj, los checkpoints y la meta del minimapa se distinguen del fondo y de la calzada (RNF-08, RF-071)', () => {
  const { background, road, player, gates } = CONFIG.ui.minimap;
  for (const kind of ['checkpoint', 'finish']) {
    const { color, outlineColor, outlineWidth, width } = gates[kind];
    for (const [what, foreground, back] of [
      ['raya sobre el fondo', color, background],
      ['borde de la raya sobre la calzada', outlineColor, road.color],
    ]) {
      const ratio = worstContrast(foreground, back);
      assert.ok(ratio >= MIN_GRAPHIC, `minimapa, ${kind}, ${what}: ${ratio.toFixed(2)}:1, mínimo ${MIN_GRAPHIC}:1`);
    }
    assert.ok(outlineWidth >= 1 && width >= 1, `${kind}: raya y borde visibles`);
    assert.notEqual(color, player.color, `${kind}: no se confunde con el jugador`);
  }
  // La meta se distingue de los checkpoints por color y grosor.
  assert.notEqual(gates.finish.color, gates.checkpoint.color);
  assert.ok(gates.finish.width > gates.checkpoint.width);
});
