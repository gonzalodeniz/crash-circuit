// Maquetación del HUD y del minimapa calculada sin navegador, a partir de `styles.css` y de `ui.minimap` de la
// configuración: cajas en píxeles de cada elemento en una ventana de `width`×`height`, para comprobar que no se
// tapan (#181, #182). No es una prueba (no termina en `.test.js`).
// El ancho de los textos es una estimación prudente por carácter (las letras de la lista de cada tipografía son algo
// más estrechas); el resultado se ha comparado con el de Chrome sin interfaz en las mismas ventanas.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CONFIG } from '../../src/config/config.js';

/** Hoja de estilos sin comentarios. */
export const CSS = readFileSync(new URL('../../src/styles.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** Reglas de primer nivel (fuera de `@media` y `@keyframes`): [{selectors, body}]. */
const TOP_LEVEL_RULES = [...CSS.replace(/@[^{]+\{(?:[^{}]*\{[^{}]*\})*\s*\}/g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)]
  .map(([, selectors, body]) => ({ selectors: selectors.split(',').map((part) => part.trim()), body }));

/** Declaraciones de un cuerpo de regla: [[propiedad, valor]]. */
export function parseBody(body) {
  return body.split(';').map((part) => part.trim()).filter(Boolean).map((part) => {
    const colon = part.indexOf(':');
    return [part.slice(0, colon).trim(), part.slice(colon + 1).trim()];
  });
}

/** Reglas de primer nivel con alguno de sus selectores que cumple `match`: [{selectors, declarations}]. */
export function rulesWhere(match) {
  return TOP_LEVEL_RULES.filter(({ selectors }) => selectors.some(match))
    .map(({ selectors, body }) => ({ selectors, declarations: parseBody(body) }));
}

/**
 * Declaraciones de las reglas de primer nivel cuyo selector (o uno de sus selectores separados por comas) es
 * exactamente `selector`, en orden (la última manda): Map(propiedad → valor).
 */
export function declarations(selector) {
  const rules = rulesWhere((found) => found === selector);
  assert.ok(rules.length > 0, `styles.css tiene la regla ${selector}`);
  return new Map(rules.flatMap((rule) => rule.declarations));
}

const ROOT = declarations(':root');
const HUD = declarations('.hud');

/**
 * Valor en píxeles de una expresión CSS (`calc`, `clamp`, `min`, `max`, `var` y unidades px, rem, vw, vh, vmin y %)
 * en una ventana de `width`×`height`. Las variables salen de `.hud` y de `:root`. Los `%` son del tamaño de letra
 * del navegador (solo los usa `html`).
 */
export function px(expression, { width, height, rem = 16 }) {
  let resolved = expression;
  for (let depth = 0; resolved.includes('var('); depth++) {
    assert.ok(depth < 10, `variables sin resolver en ${expression}`);
    resolved = resolved.replace(/var\((--[\w-]+)\)/g, (_, name) => {
      const value = HUD.get(name) ?? ROOT.get(name);
      assert.ok(value, `${name} está definida`);
      return `(${value})`;
    });
  }
  const units = { px: 1, rem, vw: width / 100, vh: height / 100, vmin: Math.min(width, height) / 100, '%': 16 / 100 };
  const js = resolved
    .replace(/calc\(/g, '(')
    .replace(/(\d*\.?\d+)(px|rem|vw|vh|vmin|%)/g, (_, number, unit) => `(${number}*${units[unit]})`);
  assert.match(js, /^[\d\s.+\-*/(),]*(?:(?:clamp|min|max)\([\d\s.+\-*/(),]*)*[\d\s.+\-*/(),]*$/, `expresión CSS no admitida: ${expression}`);
  const clamp = (low, value, high) => Math.max(low, Math.min(value, high));
  return Function('clamp', 'min', 'max', `return ${js};`)(clamp, Math.min, Math.max);
}

// Anchos estimados por carácter, en em: letra de rótulos (`--font-display`, gruesa) y de marcador (`--font-digits`,
// de ancho fijo).
export const DISPLAY_CHAR_EM = 0.65;
export const DIGITS_CHAR_EM = 0.62;
// Alto de línea de los datos del panel y de la velocidad (no lo fija el CSS; «normal» en las letras de marcador
// ronda 1,17).
const DIGITS_LINE = 1.2;

const SIGNAL = declarations('.hud__signal');
const REMAINING = declarations('.hud__remaining');
const PANEL = declarations('.hud__panel');
const PANEL_ITEM = declarations('.hud__points');
const POSITION = declarations('.hud__position');
const SPEED = declarations('.hud__speed');

/** Lados de una propiedad `padding` (1, 2 o 4 valores): {top, right, bottom, left} en píxeles. */
function padding(value, view) {
  const parts = value.split(/\s+/).map((part) => px(part, view));
  const [top, right = top, bottom = top, left = right] = parts;
  return { top, right, bottom, left };
}

/** Escala del latido del aviso de poco tiempo (desde el centro). */
const PULSE = Number(/scale\(([\d.]+)\)\s*;?\s*\}\s*\}/.exec(CSS.slice(CSS.indexOf('@keyframes hud-low-time')))[1]);

/**
 * Medidas de la ventana: letra raíz, tamaños de letra y funciones que dan las cajas (con la sombra del marco) de cada
 * elemento del HUD y del minimapa con un texto dado. Una caja es {left, top, right, bottom} en píxeles.
 */
export function layout(width, height) {
  const view = { width, height };
  view.rem = px(declarations('html').get('font-size'), view);
  const frame = px('var(--frame-width)', view);
  const shadow = px('var(--frame-offset)', view);
  const fonts = {
    panel: px(PANEL.get('font-size'), view),
    remaining: px(REMAINING.get('font-size'), view),
    signal: px(SIGNAL.get('font-size'), view),
    speed: px(SPEED.get('font-size'), view),
  };
  fonts.position = fonts.panel * Number(/^([\d.]+)em$/.exec(POSITION.get('font-size'))[1]);

  // Tiempo restante, arriba en el centro, con el latido del aviso de poco tiempo (escala desde el centro).
  const remaining = (text) => {
    const pad = padding(REMAINING.get('padding'), view);
    const boxWidth = fonts.remaining * text.length * DIGITS_CHAR_EM + pad.left + pad.right + 2 * frame;
    const boxHeight = fonts.remaining * px(REMAINING.get('line-height'), view) + pad.top + pad.bottom + 2 * frame;
    const top = px(REMAINING.get('top'), view);
    const middle = top + boxHeight / 2;
    return { left: width / 2 - (boxWidth / 2) * PULSE, right: width / 2 + (boxWidth / 2 + shadow) * PULSE,
      top: middle - (boxHeight / 2) * PULSE, bottom: middle + (boxHeight / 2 + shadow) * PULSE };
  };

  // Señal de la cuenta atrás o aviso de checkpoint, centrada.
  const signalTop = px(SIGNAL.get('top'), view);
  const signal = (text) => {
    const half = (fonts.signal * (text.length * DISPLAY_CHAR_EM + 0.6) + 2 * frame) / 2;
    return { left: width / 2 - half, right: width / 2 + half + shadow, top: signalTop,
      bottom: signalTop + fonts.signal * Number(SIGNAL.get('line-height')) + 2 * frame + shadow };
  };

  // Datos del panel, de arriba abajo (sin sombra).
  const itemPad = padding(PANEL_ITEM.get('padding'), view);
  const stripe = px(PANEL_ITEM.get('border-left').split(/\s+/)[0], view);
  const panelRows = (rows) => {
    let top = px(PANEL.get('top'), view);
    const left = px(PANEL.get('left'), view);
    return rows.map(({ text, position = false }) => {
      const font = position ? fonts.position : fonts.panel;
      const row = { text, left, top, bottom: top + font * DIGITS_LINE + itemPad.top + itemPad.bottom,
        right: left + font * text.length * DIGITS_CHAR_EM + itemPad.left + itemPad.right + stripe };
      top = row.bottom + px(PANEL.get('gap'), view);
      return row;
    });
  };

  // Velocidad, abajo a la derecha.
  const speed = (text) => {
    const pad = padding(SPEED.get('padding'), view);
    const right = width - px(SPEED.get('right'), view);
    const bottom = height - px(SPEED.get('bottom'), view);
    return { right: right + shadow, bottom: bottom + shadow,
      left: right - (fonts.speed * text.length * DIGITS_CHAR_EM + pad.left + pad.right + 2 * frame),
      top: bottom - (fonts.speed * DIGITS_LINE + pad.top + pad.bottom + 2 * frame) };
  };

  // Minimapa, arriba a la derecha (tamaño y esquina de `ui.minimap`).
  const { screenSize, top, right } = CONFIG.ui.minimap;
  const minimapSide = px(screenSize, view);
  const minimapRight = width - px(right, view);
  const minimapTop = px(top, view);
  const minimap = { left: minimapRight - minimapSide, right: minimapRight + shadow, top: minimapTop,
    bottom: minimapTop + minimapSide + shadow };

  return { view, fonts, remaining, signal, signalTop, panelRows, speed, minimap, minimapSide };
}

/** Si dos cajas se tocan (comparten algo más que un borde). */
export function overlaps(a, b) {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

/** Si la caja está entera dentro de la ventana. */
export function inside(box, { width, height }) {
  return box.left >= 0 && box.top >= 0 && box.right <= width && box.bottom <= height;
}
