// Sitio de la señal del HUD (#181; RF-065 modificado, RF-070, RF-076 y RNF-08 parciales): la cuenta atrás y el
// aviso de checkpoint de la contrarreloj van enteros en el tercio superior de la ventana, por debajo del tiempo
// restante (también cuando late con el aviso de poco tiempo) y sin taparse con el panel de datos ni con el
// minimapa, en las resoluciones de referencia de la issue.
// Se calculan las medidas a partir de `styles.css` y de la configuración, sin navegador (`helpers/hudLayout.js`).
// Desde #182 el HUD escala con la ventana, así que se comprueba también en ventanas pequeñas y en 4:3 y 5:4.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config/config.js';
import { fillTemplate } from '../src/logic/textFormat.js';
import { layout } from './helpers/hudLayout.js';
import { HUD_WINDOWS } from './helpers/hudWindows.js';

/** La señal con `text`, centrada, no toca el minimapa ni los datos del panel que quedan a su altura. */
function assertClearOfSides(name, box, text, rows) {
  const signal = box.signal(text);
  assert.ok(signal.right < box.minimap.left, `${name}: «${text}» llega a ${signal.right.toFixed(0)} px y el minimapa empieza en ${box.minimap.left.toFixed(0)}`);
  for (const row of rows.filter(({ top, bottom }) => top < signal.bottom && bottom > signal.top)) {
    assert.ok(row.right < signal.left, `${name}: «${text}» empieza en ${signal.left.toFixed(0)} px y «${row.text}» acaba en ${row.right.toFixed(0)}`);
  }
}

const { hud } = CONFIG.ui;
const longestBonus = Math.max(...Object.values(CONFIG.timeTrial.checkpointBonus));
const CHECKPOINT_NOTICE = fillTemplate(hud.checkpointNotice.format, { bonus: longestBonus });
const COUNTDOWN = [...Array.from({ length: CONFIG.race.countdown.steps }, (_, step) => String(step + 1)), hud.goLabel];

test('la señal va entera en el tercio superior, por debajo del tiempo restante y aunque lata (#181)', () => {
  for (const [width, height] of HUD_WINDOWS) {
    const box = layout(width, height);
    const name = `${width}×${height}`;
    const signalBottom = Math.max(...[CHECKPOINT_NOTICE, ...COUNTDOWN].map((text) => box.signal(text).bottom));
    const remainingBottom = box.remaining(fillTemplate(hud.timeTrial.remaining.format, { seconds: '9,9' })).bottom;
    assert.ok(signalBottom <= height / 3, `${name}: la señal acaba en ${signalBottom.toFixed(0)} px y el tercio es ${(height / 3).toFixed(0)}`);
    assert.ok(box.signalTop >= remainingBottom, `${name}: la señal empieza en ${box.signalTop.toFixed(0)} px y el tiempo restante acaba en ${remainingBottom.toFixed(0)}`);
  }
});

test('el aviso de checkpoint más largo no tapa el panel de la contrarreloj ni el minimapa (#181, RF-070)', () => {
  for (const [width, height] of HUD_WINDOWS) {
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
  for (const [width, height] of HUD_WINDOWS) {
    const box = layout(width, height);
    // Durante la cuenta atrás y la señal de salida, los puntos aún son los del puesto en la parrilla.
    const rows = box.panelRows([
      { text: fillTemplate(hud.positionFormat, { position: 10, total: 10 }), position: true },
      { text: fillTemplate(hud.pointsFormat, { points: Math.max(...CONFIG.scoring.positionPoints) }) },
      { text: fillTemplate(hud.gap.format, { gap: '99,9' }) },
      { text: `${hud.lapLabel} 10/10` },
      { text: '99:59.99' },
    ]);
    for (const text of COUNTDOWN) assertClearOfSides(`${width}×${height}`, box, text, rows);
  }
});
