// Modo de medición del rendimiento (RNF-03), solo para desarrollo: con `npm run dev` y `?medicion` (el
// `performance.scenario.urlParam` de CONFIG) en la dirección, el juego arranca directamente el escenario de
// medición (`perfScenario.js`) y muestra un panel con los FPS, el tiempo por fotograma, el coste de la lógica y
// las llamadas de dibujo. Con `?medicion=contrarreloj` el escenario es el de la contrarreloj (#164), y el panel
// suma los coches de tráfico y sus restos. `game.js` solo lo crea si `import.meta.env.DEV`; en el build publicado
// Vite deja fuera toda la carpeta `dev/`, así que el jugador nunca ve el panel. No decide nada de la competición.
import { createSeededRandom } from '../logic/random.js';
import { ParticipantStatus } from '../logic/race.js';
import { createFrameMeter } from './frameMeter.js';
import {
  createAutopilot, createCrashSchedule, logicStepBudgetMs, perfScenarioMode, startPerfScenario,
} from './perfScenario.js';

const decimals = (value, digits) => value.toFixed(digits).replace('.', ',');

/**
 * Textos del panel, una línea cada uno.
 * @param {ReturnType<ReturnType<typeof createFrameMeter>['summary']>} summary resumen del medidor (o `null`)
 * @param {{drawCalls: number, triangles: number, destroyed: number, crashes: number,
 *   traffic?: {vehicles: number, wrecks: number}}} scene lo dibujado en el último fotograma, las destrucciones (en
 *   este momento y provocadas desde el principio de la carrera) y, en contrarreloj, el tráfico que hay ahora
 * @param {{targetFps: number, budgetMs: number}} goals objetivo de FPS y presupuesto de la lógica (ms)
 */
export function perfPanelLines(summary, scene, { targetFps, budgetMs }) {
  const lines = ['Medición de rendimiento (solo en desarrollo)'];
  if (summary) {
    const { fps, interval, work, logic } = summary;
    lines.push(
      `FPS: ${decimals(fps, 1)} (objetivo ${targetFps})`,
      `Fotograma: media ${decimals(interval.mean, 1)} ms, máximo ${decimals(interval.max, 1)} ms`,
      `Trabajo por fotograma: media ${decimals(work.mean, 2)} ms, máximo ${decimals(work.max, 2)} ms`,
      `Lógica: media ${decimals(logic.mean, 2)} ms, máximo ${decimals(logic.max, 2)} ms (presupuesto ${decimals(budgetMs, 2)} ms)`,
    );
  }
  lines.push(
    `Llamadas de dibujo: ${scene.drawCalls}, triángulos: ${scene.triangles}`,
    `Destruidos ahora: ${scene.destroyed}, destrucciones provocadas: ${scene.crashes}`,
  );
  if (scene.traffic) lines.push(`Tráfico: ${scene.traffic.vehicles} coches, ${scene.traffic.wrecks} restos`);
  return lines;
}

/**
 * @param {string} search parte `?…` de la dirección de la página
 * @param {object} config CONFIG
 * @param {HTMLElement} container elemento donde se inserta el panel
 * @param {() => number} [now] reloj en ms (por defecto `performance.now`)
 * @returns {object | null} `null` si la dirección no pide el modo de medición
 */
export function createPerfMode(search, config, container, now = () => performance.now()) {
  const { scenario, targetFps } = config.performance;
  const params = new URLSearchParams(search);
  if (!params.has(scenario.urlParam)) return null;
  const mode = perfScenarioMode(params, config);
  const goals = { targetFps, budgetMs: logicStepBudgetMs(config.performance) };
  const meter = createFrameMeter(scenario.sampleWindow);

  const panel = document.createElement('pre');
  panel.className = 'perf-panel';
  for (const [property, value] of Object.entries({
    position: 'fixed', left: '8px', bottom: '8px', margin: '0', padding: '6px 8px', 'z-index': '1000',
    'pointer-events': 'none', background: 'rgba(0, 0, 0, 0.7)', color: '#9f9', font: '12px monospace',
  })) panel.style.setProperty(property, value);
  container.append(panel);

  let run = null; // piloto y destrucciones de la carrera en curso; se renuevan con cada carrera
  const runFor = (race) => {
    if (run?.race !== race) {
      run = {
        race,
        drive: createAutopilot(race, config, createSeededRandom(scenario.seed)),
        schedule: createCrashSchedule(race, config),
      };
    }
    return run;
  };
  let frameTime = 0;
  let frameStart = 0;
  let logic = 0;
  let refreshedAt = -Infinity;

  return {
    /** Fuente de azar de los rivales, con la semilla del escenario. */
    random: createSeededRandom(scenario.seed),
    /** Modo del escenario que pide la dirección (`GameMode`). */
    mode,
    /** Lleva la partida del menú a la parrilla del escenario. */
    start(session, stateMachine) {
      startPerfScenario(session, stateMachine, config, mode);
    },
    /** Al empezar cada fotograma, con el instante que recibe `requestAnimationFrame` (ms). */
    beginFrame(time) {
      frameTime = time;
      frameStart = now();
      logic = 0;
    },
    /** Entradas del jugador: las del piloto automático. */
    playerInput(race, dt) {
      return runFor(race).drive(dt);
    },
    /** Da el paso de la partida (`advance`) con las destrucciones que toquen y mide lo que tarda. */
    step(race, advance) {
      const start = now();
      const result = runFor(race).schedule.step(advance);
      logic += now() - start;
      return result;
    },
    /**
     * Al terminar cada fotograma, después de dibujar.
     * @param {{calls: number, triangles: number}} render lo dibujado (`WebGLRenderer.info.render`)
     * @param {object | null} race carrera en curso
     */
    endFrame(render, race) {
      meter.record(frameTime, now() - frameStart, logic);
      if (frameTime - refreshedAt < scenario.refreshInterval * 1000) return;
      refreshedAt = frameTime;
      const destroyed = race ? race.participants.filter((p) => p.status === ParticipantStatus.DESTRUIDO).length : 0;
      const crashes = race && run?.race === race ? run.schedule.crashes() : 0;
      const scene = { drawCalls: render.calls, triangles: render.triangles, destroyed, crashes };
      if (race?.traffic) scene.traffic = { vehicles: race.traffic.vehicles.length, wrecks: race.traffic.wrecks.length };
      panel.textContent = perfPanelLines(meter.summary(), scene, goals).join('\n');
    },
  };
}
