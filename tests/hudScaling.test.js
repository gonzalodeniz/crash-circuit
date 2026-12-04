// Tamaño del HUD proporcional a la ventana (#182; RF-076, RNF-08, RF-070, RF-043…RF-048 y RF-071 parciales): todos
// los elementos del HUD de los dos modos y el minimapa escalan con la ventana con un criterio común (`--hud-unit` de
// `styles.css`), no se tapan entre sí ni salen de la ventana con los textos más largos posibles, el texto no baja de
// un tamaño legible y en una pantalla más ancha con el mismo alto no crece.
// Las medidas salen de `styles.css` y de la configuración, sin navegador (`helpers/hudLayout.js`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config/config.js';
import { fillTemplate } from '../src/logic/textFormat.js';
import { lapCounterText } from '../src/logic/progress.js';
import { formatRaceTime } from '../src/logic/raceClock.js';
import { declarations, inside, layout, overlaps, rulesWhere } from './helpers/hudLayout.js';
import { HUD_REFERENCE_WINDOWS, HUD_WINDOWS } from './helpers/hudWindows.js';

const { hud } = CONFIG.ui;

// Textos más largos posibles de cada dato.
const LONGEST = {
  position: fillTemplate(hud.positionFormat, { position: CONFIG.race.maxParticipants, total: CONFIG.race.maxParticipants }),
  points: fillTemplate(hud.pointsFormat, { points: -9999 }),
  gap: fillTemplate(hud.gap.format, { gap: '999,9' }),
  lap: lapCounterText(hud.lapLabel, { laps: 9 }, Math.max(...CONFIG.race.lapOptions)),
  time: formatRaceTime(99 * 60 + 59.99),
  speed: fillTemplate(hud.speed.format, { speed: 999, unit: hud.speed.unit }),
  remaining: fillTemplate(hud.timeTrial.remaining.format, { seconds: '99,9' }),
  section: fillTemplate(hud.timeTrial.sectionFormat, { section: 99, total: 99 }),
  totalTime: fillTemplate(hud.timeTrial.totalTimeFormat, { time: formatRaceTime(99 * 60 + 59.99) }),
  checkpoint: fillTemplate(hud.checkpointNotice.format, { bonus: Math.max(...Object.values(CONFIG.timeTrial.checkpointBonus)) }),
};
const COUNTDOWN = [...Array.from({ length: CONFIG.race.countdown.steps }, (_, step) => String(step + 1)), hud.goLabel];

/** Cajas de todo lo que se ve a la vez en cada modo, con los textos más largos: [{name, box}]. */
function screens(width, height) {
  const box = layout(width, height);
  const named = (rows) => rows.map((row) => ({ name: `«${row.text}»`, box: row }));
  const common = [{ name: 'minimapa', box: box.minimap }, { name: `«${LONGEST.speed}»`, box: box.speed(LONGEST.speed) }];
  const circuitRows = named(box.panelRows([
    { text: LONGEST.position, position: true }, { text: LONGEST.points }, { text: LONGEST.gap }, { text: LONGEST.lap },
    { text: LONGEST.time },
  ]));
  const timeTrialRows = named(box.panelRows([
    { text: LONGEST.points }, { text: LONGEST.section }, { text: LONGEST.totalTime },
  ]));
  // Durante la cuenta atrás los puntos aún son los del puesto en la parrilla y el resto de datos, los de la salida.
  const countdownRows = named(box.panelRows([
    { text: LONGEST.position, position: true },
    { text: fillTemplate(hud.pointsFormat, { points: Math.max(...CONFIG.scoring.positionPoints) }) },
    { text: fillTemplate(hud.gap.format, { gap: '0,0' }) },
    { text: lapCounterText(hud.lapLabel, { laps: 0 }, Math.max(...CONFIG.race.lapOptions)) },
    { text: formatRaceTime(0) },
  ]));
  const remaining = { name: `«${LONGEST.remaining}» (latiendo)`, box: box.remaining(LONGEST.remaining) };
  return {
    // En carrera, sin señal; durante la cuenta atrás, con cada número y la señal de salida.
    circuit: [...common, ...circuitRows],
    countdown: COUNTDOWN.map((text) => [...common, ...countdownRows, { name: `«${text}»`, box: box.signal(text) }]),
    timeTrial: [...common, ...timeTrialRows, remaining, { name: `«${LONGEST.checkpoint}»`, box: box.signal(LONGEST.checkpoint) }],
  };
}

function assertApart(name, items) {
  items.forEach((a, index) => {
    for (const b of items.slice(index + 1)) {
      assert.ok(!overlaps(a.box, b.box), `${name}: ${a.name} se monta sobre ${b.name}`);
    }
  });
}

test('ningún dato del HUD ni el minimapa se tapan ni salen de la ventana, en los dos modos (#182, RNF-08)', () => {
  for (const [width, height] of HUD_WINDOWS) {
    const name = `${width}×${height}`;
    const { circuit, countdown, timeTrial } = screens(width, height);
    for (const [mode, items] of [['circuito', circuit], ...countdown.map((items) => ['cuenta atrás', items]), ['contrarreloj', timeTrial]]) {
      assertApart(`${name}, ${mode}`, items);
      for (const item of items) assert.ok(inside(item.box, { width, height }), `${name}, ${mode}: ${item.name} sale de la ventana`);
    }
  }
});

test('todo el HUD se mide con la escala común de la ventana, sin tamaños fijos (#182)', () => {
  const MEASURES = /^(font-size|padding|margin|gap|top|right|bottom|left|border-left)$/;
  const hudRules = rulesWhere((selector) => /^\.hud(__|\b)/.test(selector) && selector !== '.hud[hidden]');
  assert.ok(hudRules.length > 0, 'styles.css tiene las reglas del HUD');
  for (const { selectors, declarations: list } of hudRules) {
    for (const [property, value] of list) {
      if (property.startsWith('--hud-')) {
        // Variables de medida del HUD: múltiplos de la escala común (o números sin unidad, como el alto de línea).
        assert.match(value, /^(calc\([\d.]+ \* var\(--hud-unit\)\)|[\d.]+)$/, `${selectors[0]} ${property}: ${value}`);
      } else if (MEASURES.test(property)) {
        // Medidas: variables (del HUD o del marco común), `em` del propio texto, porcentajes o números sin unidad;
        // ninguna longitud escrita en px, rem o unidades de la ventana.
        assert.doesNotMatch(value, /\d(px|rem|vw|vh|vmin|vmax)\b/, `${selectors[0]} ${property}: ${value} no usa la escala del HUD`);
      }
    }
  }
  // El minimapa usa las mismas medidas (desde la configuración).
  const { screenSize, top, right } = CONFIG.ui.minimap;
  for (const value of [screenSize, top, right]) assert.match(value, /var\(--hud-(unit|edge|side)\)/, `ui.minimap: ${value}`);
  assert.match(declarations(':root').get('--hud-unit'), /vh/, 'la escala sigue al alto de la ventana');
});

test('el HUD crece y encoge en proporción a la ventana, y no crece en una pantalla más ancha (#182)', () => {
  const sizes = (width, height) => {
    const { fonts, minimapSide } = layout(width, height);
    return { ...fonts, minimap: minimapSide };
  };
  const full = sizes(1920, 1080);
  const proportional = (other, factor, name) => {
    for (const [key, value] of Object.entries(full)) {
      assert.ok(Math.abs(other[key] - value * factor) < 0.01, `${name}: ${key} mide ${other[key].toFixed(1)} px, no ${(value * factor).toFixed(1)}`);
    }
  };
  proportional(sizes(1280, 720), 720 / 1080, '1280×720');
  proportional(sizes(1366, 768), 768 / 1080, '1366×768');
  proportional(sizes(3840, 2160), 2, '3840×2160');
  proportional(sizes(2560, 1080), 1, '2560×1080'); // panorámica: mismo alto, mismo tamaño
  // Más estrecha que 16:9 (4:3, 5:4…): escala con el ancho, como el marco 16:9 que cabe en ella.
  proportional(sizes(1280, 1024), 1280 / 1920, '1280×1024');
});

test('la cuenta atrás se ve igual de grande respecto al marco 16:9 en cualquier proporción (#182, #163)', () => {
  // Mismo ancho: 16:9, 16:10, 4:3 y 5:4 dan la misma señal; mismo alto: 16:9 y 21:9 también.
  for (const group of [[[1280, 720], [1280, 800], [1280, 960], [1280, 1024]], [[1920, 1080], [2560, 1080], [3440, 1080]]]) {
    const [first, ...others] = group.map(([width, height]) => layout(width, height).fonts.signal);
    for (const other of others) assert.ok(Math.abs(other - first) < 0.01, `${group}: ${others} frente a ${first}`);
  }
  // Y es el texto más grande del HUD.
  const { fonts } = layout(1920, 1080);
  assert.ok(fonts.signal > Math.max(fonts.remaining, fonts.speed, fonts.position, fonts.panel));
});

test('el texto del HUD se sigue leyendo en ventanas pequeñas (#182, RNF-08)', () => {
  const smallest = (width, height) => Math.min(...Object.values(layout(width, height).fonts));
  // En la resolución de referencia más pequeña, los datos del panel no bajan de 20 px.
  const [reference] = [...HUD_REFERENCE_WINDOWS].sort(([a], [b]) => a - b);
  assert.ok(smallest(...reference) >= 20, `${reference.join('×')}: ${smallest(...reference).toFixed(1)} px`);
  // Por pequeña que sea la ventana, ningún texto del HUD baja de 12 px (con la letra del navegador por defecto).
  for (const [width, height] of [...HUD_WINDOWS, [640, 360], [480, 320]]) {
    assert.ok(smallest(width, height) >= 12 - 1e-9, `${width}×${height}: ${smallest(width, height).toFixed(1)} px`);
  }
});
