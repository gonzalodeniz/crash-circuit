// Sesión de carrera: orquesta el flujo de la partida sobre la máquina de estados. Lógica pura (RNF-05).
// Guarda el modo, el coche, el circuito y las vueltas o la ruta elegidos, los pasos de la selección y la
// configuración confirmada de la que sale la partida (una carrera en modo Circuito o una contrarreloj). Decide cuándo se crea y se descarta la carrera, cuándo empieza la
// cuenta atrás, cuándo se da la salida, cuándo se puede pausar, reiniciar o abandonar y cuándo se abren los
// resultados. Quien la use (game.js) solo traduce eventos y dibuja.
import { GameState } from './gameState.js';
import { stepRace } from './race.js';
import { stepTimeTrial } from './timeTrial.js';
import { GameMode, requireGameMode } from './gameMode.js';
import { requireCarModel } from './carModels.js';
import { requireTrackDefinition } from './trackCatalog.js';
import { requireRouteDefinition } from './routeCatalog.js';
import { requireLapOption } from './lapOptions.js';
import { createRaceFromSetup, createRaceSetup, defaultRaceSetup } from './raceSetup.js';

// Estados en los que la simulación avanza. En PAUSA y fuera de la carrera no avanza nada: todos los relojes de
// la lógica van en tiempo de simulación, así que la pausa los congela (RF-026, RN-04).
// RESULTADOS sigue avanzando: el coche del jugador rueda por inercia tras terminar (RN-03, RF-025).
const SIMULATED_STATES = new Set([GameState.CUENTA_ATRAS, GameState.EN_CARRERA, GameState.RESULTADOS]);

/**
 * Pasos de la selección, en orden: el modo (RF-061), el coche, el circuito con las vueltas (modo Circuito) o la
 * ruta (modo Contrarreloj, RF-062) y el resumen (RF-002, RF-004, RF-007).
 */
export const SelectionStep = Object.freeze({ MODE: 'MODE', CAR: 'CAR', TRACK: 'TRACK', ROUTE: 'ROUTE', SUMMARY: 'SUMMARY' });

const NO_PROGRESS = Object.freeze({ started: false, finished: Object.freeze([]), playerFinished: false });

export class RaceSession {
  #stateMachine;
  #config;
  #random;
  #race = null;
  #selectedMode;
  #selectedCarModelId;
  #selectedTrackId;
  #selectedLaps;
  #selectedRouteId;
  #confirmedSetup = null;
  #selectionStep = SelectionStep.MODE;
  #unsubscribe;

  /**
   * Se suscribe a la máquina de estados. Debe crearse antes que cualquier otro oyente que lea `race`,
   * porque los oyentes se avisan en orden de registro y la carrera se crea al entrar en `PARRILLA`.
   * @param {import('./gameState.js').GameStateMachine} stateMachine
   * @param {object} config CONFIG
   * @param {{random?: () => number}} [options] `random`: fuente de aleatoriedad de los pilotos IA (RF-029);
   *   por defecto `Math.random`. Las pruebas inyectan una con semilla para repetir la carrera.
   */
  constructor(stateMachine, config, { random = Math.random } = {}) {
    this.#stateMachine = stateMachine;
    this.#config = config;
    this.#random = random;
    this.#resetChoices();
    this.#unsubscribe = stateMachine.onChange((from, to) => this.#handleChange(from, to));
  }

  // Vuelve a las opciones preseleccionadas de CONFIG.
  #resetChoices() {
    const defaults = defaultRaceSetup(this.#config);
    this.#selectedMode = defaults.mode;
    this.#selectedCarModelId = defaults.carModelId;
    this.#selectedTrackId = defaults.trackId;
    this.#selectedLaps = defaults.laps;
    this.#selectedRouteId = this.#config.timeTrial.defaultRouteId;
  }

  /**
   * Partida en curso, o `null` si no hay ninguna (menú o selección): una carrera (`race.js`) en modo Circuito o
   * una contrarreloj (`timeTrial.js`), que comparten la forma que leen el dibujo y el sonido (`race.mode` dice cuál).
   */
  get race() {
    return this.#race;
  }

  /** Modo de juego elegido para la próxima partida (`GameMode`; solo en memoria, se reinicia al recargar). */
  get selectedMode() {
    return this.#selectedMode;
  }

  /** Elige el modo de juego; solo durante la selección (RF-061). El resto de lo elegido se conserva. */
  selectMode(mode) {
    this.#requireSelection('elegir el modo');
    this.#selectedMode = requireGameMode(mode);
  }

  /** Ruta elegida para la próxima contrarreloj (solo en memoria; se reinicia al recargar). */
  get selectedRouteId() {
    return this.#selectedRouteId;
  }

  /** Elige la ruta de la contrarreloj; solo durante la selección (RF-062). */
  selectRoute(id) {
    this.#requireSelection('elegir ruta');
    this.#selectedRouteId = requireRouteDefinition(this.#config, id).id;
  }

  #requireSelection(action) {
    if (this.#stateMachine.state !== GameState.SELECCION) {
      throw new Error(`Solo se puede ${action} en ${GameState.SELECCION}`);
    }
  }

  /** Modelo de coche elegido para la próxima carrera (solo en memoria; se reinicia al recargar). */
  get selectedCarModelId() {
    return this.#selectedCarModelId;
  }

  /** Elige el modelo de coche del jugador; solo se puede cambiar durante la selección (RF-002). */
  selectCarModel(id) {
    if (this.#stateMachine.state !== GameState.SELECCION) {
      throw new Error(`Solo se puede elegir coche en ${GameState.SELECCION}`);
    }
    this.#selectedCarModelId = requireCarModel(this.#config, id).id;
  }

  /** Circuito elegido para la próxima carrera (solo en memoria; se reinicia al recargar). */
  get selectedTrackId() {
    return this.#selectedTrackId;
  }

  /** Número de vueltas elegido para la próxima carrera (solo en memoria; se reinicia al recargar). */
  get selectedLaps() {
    return this.#selectedLaps;
  }

  /** Elige el número de vueltas (uno de `race.lapOptions`); solo durante la selección (RF-006). */
  selectLaps(laps) {
    if (this.#stateMachine.state !== GameState.SELECCION) {
      throw new Error(`Solo se puede elegir el número de vueltas en ${GameState.SELECCION}`);
    }
    this.#selectedLaps = requireLapOption(this.#config, laps);
  }

  /**
   * Configuración que se confirmaría ahora (el modo y, según él, coche, circuito y vueltas o coche y ruta), para
   * el resumen de la selección (RF-007). Lanza un error si falta algún valor o no está en el catálogo.
   */
  get pendingSetup() {
    return createRaceSetup(this.#config, {
      mode: this.#selectedMode,
      carModelId: this.#selectedCarModelId,
      trackId: this.#selectedTrackId,
      laps: this.#selectedLaps,
      routeId: this.#selectedRouteId,
    });
  }

  /**
   * Configuración confirmada de la carrera en curso, de la que sale la carrera; `null` fuera de ella.
   * Repetir (RF-057) o reiniciar (RF-026) la carrera la reutiliza; volver al menú o a la selección la descarta.
   */
  get confirmedSetup() {
    return this.#confirmedSetup;
  }

  /** Paso en curso de la selección (`SelectionStep`); solo tiene sentido en `SELECCION`. */
  get selectionStep() {
    return this.#selectionStep;
  }

  /** Elige el circuito de la carrera; solo se puede cambiar durante la selección (RF-004). */
  selectTrack(id) {
    if (this.#stateMachine.state !== GameState.SELECCION) {
      throw new Error(`Solo se puede elegir circuito en ${GameState.SELECCION}`);
    }
    this.#selectedTrackId = requireTrackDefinition(this.#config, id).id;
  }

  // Paso del recorrido del modo elegido: el circuito con sus vueltas o la ruta.
  #courseStep() {
    return this.#selectedMode === GameMode.CONTRARRELOJ ? SelectionStep.ROUTE : SelectionStep.TRACK;
  }

  /**
   * Confirma el paso en curso de la selección: del modo se pasa al coche, del coche al circuito con sus vueltas
   * (o a la ruta, en Contrarreloj), de ahí al resumen y, al confirmar el resumen, empieza la partida
   * (`SELECCION -> PARRILLA`, RF-007).
   */
  confirmSelection() {
    this.#requireSelection('confirmar la selección');
    const step = this.#selectionStep;
    if (step === SelectionStep.MODE) this.#selectionStep = SelectionStep.CAR;
    else if (step === SelectionStep.CAR) this.#selectionStep = this.#courseStep();
    else if (step === SelectionStep.TRACK || step === SelectionStep.ROUTE) this.#selectionStep = SelectionStep.SUMMARY;
    else this.#stateMachine.startRace();
  }

  /** Vuelve al paso anterior de la selección; desde el primero (el modo), al menú (`SELECCION -> MENU`). */
  backSelection() {
    this.#requireSelection('volver atrás');
    const step = this.#selectionStep;
    if (step === SelectionStep.SUMMARY) this.#selectionStep = this.#courseStep();
    else if (step === SelectionStep.TRACK || step === SelectionStep.ROUTE) this.#selectionStep = SelectionStep.CAR;
    else if (step === SelectionStep.CAR) this.#selectionStep = SelectionStep.MODE;
    else this.#stateMachine.cancelSelection();
  }

  #handleChange(from, to) {
    if (to === GameState.PARRILLA) {
      // Al confirmar la selección se fija la configuración; al repetir desde resultados (RF-057) o reiniciar
      // desde la pausa (RF-026) se reutiliza la ya confirmada. La carrera sale siempre de ella (RF-007).
      if (from === GameState.SELECCION) this.#confirmedSetup = this.pendingSetup;
      this.#race = createRaceFromSetup(this.#config, this.#confirmedSetup, this.#random);
    } else if (to === GameState.MENU || to === GameState.SELECCION) {
      this.#race = null;
      this.#confirmedSetup = null;
      this.#selectionStep = SelectionStep.MODE; // la selección siempre empieza por el modo (RF-061)
      // Una selección nueva desde el menú parte de las opciones por defecto; la de «otra carrera»
      // desde los resultados conserva las últimas elegidas.
      if (to === GameState.MENU) this.#resetChoices();
    }
  }

  /**
   * Pausa la carrera (RF-026). Solo se puede en `EN_CARRERA`: en cualquier otro estado no hace nada.
   * @returns {boolean} si se ha pausado
   */
  pause() {
    if (this.#stateMachine.state !== GameState.EN_CARRERA) return false;
    this.#stateMachine.pause();
    return true;
  }

  /**
   * Reanuda la carrera pausada donde estaba. Fuera de `PAUSA` no hace nada.
   * @returns {boolean} si se ha reanudado
   */
  resume() {
    if (this.#stateMachine.state !== GameState.PAUSA) return false;
    this.#stateMachine.resume();
    return true;
  }

  /**
   * Reinicia la carrera pausada: una carrera nueva con la configuración confirmada, desde la parrilla y con su
   * cuenta atrás (RF-026). Fuera de `PAUSA` no hace nada.
   * @returns {boolean} si se ha reiniciado
   */
  restart() {
    if (this.#stateMachine.state !== GameState.PAUSA) return false;
    this.#stateMachine.restartRace();
    return true;
  }

  /**
   * Abandona la carrera pausada: se descarta sin resultados y se vuelve al menú principal (RF-026, RF-008).
   * Fuera de `PAUSA` no hace nada.
   * @returns {boolean} si se ha abandonado
   */
  abandon() {
    if (this.#stateMachine.state !== GameState.PAUSA) return false;
    this.#stateMachine.abandonRace();
    return true;
  }

  /** Lo que hace la tecla de pausa: pausa en `EN_CARRERA`, reanuda en `PAUSA` y nada en el resto. */
  togglePause() {
    return this.pause() || this.resume();
  }

  /**
   * Avanza la partida `dt` segundos y aplica las transiciones que corresponden:
   * `PARRILLA -> CUENTA_ATRAS` (RF-020), `CUENTA_ATRAS -> EN_CARRERA` con la señal de salida (RF-021)
   * y `EN_CARRERA -> RESULTADOS` cuando el jugador termina (RN-03, RF-025), una sola vez.
   * No avanza nada si no hay carrera o el estado no es `CUENTA_ATRAS`, `EN_CARRERA` ni `RESULTADOS`.
   * @param {number} dt segundos desde la actualización anterior (la lógica lo limita a `maxStep`)
   * @param {Record<string, {accelerate: boolean, brake: boolean, left: boolean, right: boolean}>} inputs entradas por id de participante
   * @returns {{started: boolean, finished: readonly string[], playerFinished: boolean}}
   */
  step(dt, inputs) {
    if (this.#race === null) return NO_PROGRESS;
    // La parrilla da paso a la cuenta atrás; esa transición no avanza la simulación.
    if (this.#stateMachine.state === GameState.PARRILLA) {
      this.#stateMachine.beginCountdown();
    }
    if (!SIMULATED_STATES.has(this.#stateMachine.state)) return NO_PROGRESS;

    const race = this.#race;
    const advance = race.mode === GameMode.CONTRARRELOJ ? stepTimeTrial : stepRace;
    const { started, finished } = advance(race, inputs, dt, this.#config);
    if (started) this.#stateMachine.startGo();
    const playerFinished = finished.includes(race.player.id);
    if (playerFinished) this.#stateMachine.finishRace();
    return { started, finished, playerFinished };
  }

  /** Deja de escuchar a la máquina de estados y descarta la carrera. */
  dispose() {
    this.#unsubscribe();
    this.#race = null;
  }
}
