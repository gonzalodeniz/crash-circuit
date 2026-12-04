// Sitio de la señal del HUD (#181; RF-065 modificado, RF-070, RF-076 y RNF-08 parciales): la cuenta atrás y el
// aviso de checkpoint de la contrarreloj van enteros en el tercio superior de la ventana, por debajo del tiempo
// restante (también cuando late con el aviso de poco tiempo) y sin taparse con el panel de datos ni con el
// minimapa, en las resoluciones de referencia de la issue.
// Se calculan las medidas a partir de `styles.css` y de la configuración, sin navegador. El ancho de los textos es
// una estimación prudente por carácter (las letras de la lista de cada tipografía son algo más estrechas); el
// resultado se ha comparado con el de Chrome sin interfaz en las mismas resoluciones.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CONFIG } from '../src/config/config.js';
import { fillTemplate } from '../src/logic/textFormat.js';

const CSS = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/**
 * Declaraciones de las reglas de primer nivel cuyo selector (o uno de sus selectores separados por comas) es
 * exactamente `selector`, en orden (la última manda): Map(propiedad → valor).
 */
function declarations(selector) {
  const topLevel = CSS.replace(/@[^{]+\{(?:[^{}]*\{[^{}]*\})*\s*\}/g, '');
  const rules = [...topLevel.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([, found]) => found.split(',').map((part) => part.trim()).includes(selector));
  assert.ok(rules.length > 0, `styles.css tiene la regla ${selector}`);
  return new Map(rules.flatMap(([, , body]) => body.split(';').map((part) => part.trim()).filter(Boolean).map((part) => {
    const colon = part.indexOf(':');
    return [part.slice(0, colon).trim(), part.slice(colon + 1).trim()];
  })));
}

const ROOT = declarations(':root');
const HUD = declarations('.hud');
const SIGNAL = declarations('.hud__signal');
const REMAINING = declarations('.hud__remaining');
const PANEL = declarations('.hud__panel');
const PANEL_ITEM = declarations('.hud__points');

// Anchos estimados por carácter, en em: letra de rótulos (`--font-display`, gruesa) y de marcador (`--font-digits`,
// de ancho fijo).
const DISPLAY_CHAR_EM = 0.65;
const DIGITS_CHAR_EM = 0.62;
// Alto de línea de los datos del panel (no lo fija el CSS; «normal» en las letras de marcador ronda 1,17).
const PANEL_LINE = 1.2;

const RESOLUTIONS = [[1280, 720], [1366, 768], [1920, 1080], [2560, 1080]];

/**
 * Valor en píxeles de una expresión CSS (`calc`, `clamp`, `min`, `max`, `var` y unidades px, rem, vw, vh, vmin y %)
 * en una ventana de `width`×`height`. Los `%` son del tamaño de letra del navegador (solo los usa `html`).
 */
function px(expression, { width, height, rem = 16 }) {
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

/** Medidas de la ventana: letra raíz y cajas (con la sombra del marco) del tiempo restante, la señal y el minimapa. */
function layout(width, height) {
  const view = { width, height };
  view.rem = px(declarations('html').get('font-size'), view);
  const frame = px('var(--frame-width)', view);
  const shadow = px('var(--frame-offset)', view);

  // Tiempo restante, con el latido del aviso de poco tiempo (escala desde el centro).
  const pulse = Number(/scale\(([\d.]+)\)\s*;?\s*\}\s*\}/.exec(CSS.slice(CSS.indexOf('@keyframes hud-low-time')))[1]);
  const remainingTop = px(REMAINING.get('top'), view);
  const remainingHeight = px(REMAINING.get('font-size'), view) * px(REMAINING.get('line-height'), view)
    + 2 * px(REMAINING.get('padding').split(/\s+/)[0], view) + 2 * frame;
  const remainingBottom = remainingTop + remainingHeight / 2 + (remainingHeight / 2 + shadow) * pulse;

  const signalFont = px(SIGNAL.get('font-size'), view);
  const signalTop = px(SIGNAL.get('top'), view);
  const signalBottom = signalTop + signalFont * Number(SIGNAL.get('line-height')) + 2 * frame + shadow;
  const signalHalfWidth = (text) => (signalFont * (text.length * DISPLAY_CHAR_EM + 0.6) + 2 * frame) / 2;

  const { screenSize, right } = CONFIG.ui.minimap;
  const minimapLeft = width - px(right, view) - px(screenSize, view);

  // Datos del panel, de arriba abajo, con su borde derecho.
  const panelFont = px(PANEL.get('font-size'), view);
  const [, padRight, , padLeft] = PANEL_ITEM.get('padding').split(/\s+/).map((value) => px(value, view));
  const stripe = px(PANEL_ITEM.get('border-left').split(/\s+/)[0], view);
  const panelRows = (rows) => {
    let top = px(PANEL.get('top'), view);
    return rows.map(({ text, scale = 1 }) => {
      const font = panelFont * scale;
      const row = { text, top, bottom: top + font * PANEL_LINE + 2 * px('0.25rem', view),
        right: px(PANEL.get('left'), view) + font * text.length * DIGITS_CHAR_EM + padLeft + padRight + stripe + shadow };
      top = row.bottom + px(PANEL.get('gap'), view);
      return row;
    });
  };
  return { view, remainingBottom, signalTop, signalBottom, signalHalfWidth, minimapLeft, panelRows };
}

/** La señal con `text`, centrada, no toca el minimapa ni los datos del panel que quedan a su altura. */
function assertClearOfSides(name, { view, signalTop, signalBottom, signalHalfWidth, minimapLeft }, text, rows) {
  const left = view.width / 2 - signalHalfWidth(text);
  const right = view.width / 2 + signalHalfWidth(text);
  assert.ok(right < minimapLeft, `${name}: «${text}» llega a ${right.toFixed(0)} px y el minimapa empieza en ${minimapLeft.toFixed(0)}`);
  for (const row of rows.filter(({ top, bottom }) => top < signalBottom && bottom > signalTop)) {
    assert.ok(row.right < left, `${name}: «${text}» empieza en ${left.toFixed(0)} px y «${row.text}» acaba en ${row.right.toFixed(0)}`);
  }
}

const { hud } = CONFIG.ui;
const longestBonus = Math.max(...Object.values(CONFIG.timeTrial.checkpointBonus));
const CHECKPOINT_NOTICE = fillTemplate(hud.checkpointNotice.format, { bonus: longestBonus });
const COUNTDOWN = [...Array.from({ length: CONFIG.race.countdown.steps }, (_, step) => String(step + 1)), hud.goLabel];

test('la señal va entera en el tercio superior, por debajo del tiempo restante y aunque lata (#181)', () => {
  for (const [width, height] of RESOLUTIONS) {
    const { signalTop, signalBottom, remainingBottom } = layout(width, height);
    const name = `${width}×${height}`;
    assert.ok(signalBottom <= height / 3, `${name}: la señal acaba en ${signalBottom.toFixed(0)} px y el tercio es ${(height / 3).toFixed(0)}`);
    assert.ok(signalTop >= remainingBottom, `${name}: la señal empieza en ${signalTop.toFixed(0)} px y el tiempo restante acaba en ${remainingBottom.toFixed(0)}`);
  }
});

test('el aviso de checkpoint más largo no tapa el panel de la contrarreloj ni el minimapa (#181, RF-070)', () => {
  for (const [width, height] of RESOLUTIONS) {
    const box = layout(width, height);
    // En contrarreloj el panel lleva los puntos, el tramo y el tiempo total (posición, diferencia y vuelta, sin texto).
    const rows = box.panelRows([
      { text: fillTemplate(hud.pointsFormat, { points: -9999 }) },
      { text: fillTemplate(hud.timeTrial.sectionFormat, { section: 99, total: 99 }) },
      { text: fillTemplate(hud.timeTrial.totalTimeFormat, { time: '99:59.99' }) },
    ]);
    assertClearOfSides(`${width}×${height}`, box, CHECKPOINT_NOTICE, rows);
  }
});

test('la cuenta atrás no tapa el panel del circuito ni el minimapa (#181)', () => {
  for (const [width, height] of RESOLUTIONS) {
    const box = layout(width, height);
    // Durante la cuenta atrás y la señal de salida, los puntos aún son los del puesto en la parrilla.
    const rows = box.panelRows([
      { text: fillTemplate(hud.positionFormat, { position: 10, total: 10 }), scale: 1.4 },
      { text: fillTemplate(hud.pointsFormat, { points: Math.max(...CONFIG.scoring.positionPoints) }) },
      { text: fillTemplate(hud.gap.format, { gap: '99,9' }) },
      { text: `${hud.lapLabel} 10/10` },
      { text: '99:59.99' },
    ]);
    for (const text of COUNTDOWN) assertClearOfSides(`${width}×${height}`, box, text, rows);
  }
});
