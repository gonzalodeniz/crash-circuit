// Sonido del juego (RF-059) con la Web Audio API: efectos sintetizados, sin ficheros ni música. Solo
// reproduce lo que decide la lógica (`logic/raceSoundCues.js`) y calla según el estado de la partida; no
// decide nada de la competición (RNF-05). Si el navegador no tiene audio, lo bloquea o falla, el juego sigue
// igual sin sonido y sin errores (RNF-09).
import { GameState } from '../logic/gameState.js';
import { SoundCue } from '../logic/raceSoundCues.js';

// Estados en los que se detienen y liberan todos los sonidos de la carrera: carrera nueva (también al repetir,
// reiniciar o cambiar de circuito), resultados y salida de la carrera (también al abandonar).
const RELEASE_STATES = new Set([GameState.PARRILLA, GameState.RESULTADOS, GameState.MENU, GameState.SELECCION]);

const ignore = () => {};

function createBrowserContext() {
  return typeof globalThis.AudioContext === 'function' ? new globalThis.AudioContext() : null;
}

/**
 * Tono del motor a una velocidad dada.
 * @param {number} speedRatio velocidad como fracción de la máxima (de 0 a 1)
 * @param {object} engine sección `audio.engine` de CONFIG
 * @returns {{frequency: number, volume: number, cutoff: number}} frecuencia (Hz), volumen (0 a 1) y corte del
 *   filtro (Hz), interpolados entre el ralentí y la velocidad máxima
 */
export function engineTone(speedRatio, engine) {
  const between = ({ idle, max }) => idle + (max - idle) * speedRatio;
  return { frequency: between(engine.frequency), volume: between(engine.volume), cutoff: between(engine.cutoff) };
}

export class GameAudio {
  #config;
  #createContext;
  #context = null;
  #master = null; // volumen general; todos los sonidos pasan por él
  #disabled = false; // sin audio disponible: no se vuelve a intentar
  #activated = false; // el navegador ha llegado a dejar sonar
  #paused = false;
  #hidden = false;
  #oneShots = new Set(); // sonidos puntuales sonando
  #engine = null; // motor sonando, o `null`

  /**
   * @param {object} audioConfig sección `audio` de CONFIG
   * @param {{createContext?: () => AudioContext | null}} [options] `createContext`: las pruebas pasan uno falso
   */
  constructor(audioConfig, { createContext = createBrowserContext } = {}) {
    this.#config = audioConfig;
    this.#createContext = createContext;
  }

  /**
   * Se llama con cada interacción explícita del jugador (tecla o clic): crea el contexto de audio la primera
   * vez y lo activa, como exigen las restricciones de reproducción automática (RNF-09).
   */
  unlock() {
    this.#safely(() => {
      if (this.#context === null) this.#open();
      this.#syncPlayback();
    });
  }

  /**
   * Reacciona a un cambio de estado de la partida: en `PAUSA` se congela todo el audio y al salir de ella
   * sigue; al preparar otra carrera, llegar a resultados o salir se detiene y libera cada sonido (RNF-04).
   * @param {string} state estado nuevo (`GameState`)
   */
  handleStateChange(state) {
    this.#safely(() => {
      // Se libera antes de reanudar, para que al reiniciar o abandonar desde la pausa no se oiga nada.
      if (RELEASE_STATES.has(state)) this.#releaseSounds();
      this.#paused = state === GameState.PAUSA;
      this.#syncPlayback();
    });
  }

  /** Con la pestaña oculta no hay fotogramas ni avanza la carrera: tampoco debe sonar. */
  setHidden(hidden) {
    this.#safely(() => {
      this.#hidden = hidden;
      this.#syncPlayback();
    });
  }

  /**
   * Reproduce lo que pide la lógica en este fotograma.
   * @param {ReturnType<import('../logic/raceSoundCues.js').RaceSoundCues['update']>} cues
   */
  update({ events, engine }) {
    this.#safely(() => {
      // Mientras el navegador no deje sonar no se programa nada: sonaría todo de golpe al activarse.
      if (this.#paused || this.#hidden || !this.#ready()) return;
      for (const event of events) this.#playEvent(event);
      this.#updateEngine(engine);
    });
  }

  /** Detiene los sonidos y cierra el contexto de audio. */
  dispose() {
    this.#safely(() => {
      this.#releaseSounds();
      this.#master?.disconnect();
      this.#context?.close().catch(ignore);
    });
    this.#context = null;
    this.#master = null;
    this.#disabled = true;
  }

  // Un fallo del audio nunca detiene el juego (RNF-09): se avisa una vez y se sigue sin sonido.
  #safely(action) {
    if (this.#disabled) return;
    try {
      action();
    } catch (error) {
      this.#disabled = true;
      this.#context?.close().catch(ignore); // que no quede nada sonando
      console.warn('Crash Circuit: sin sonido', error);
    }
  }

  #open() {
    const context = this.#createContext();
    if (context === null) {
      this.#disabled = true;
      return;
    }
    this.#context = context;
    this.#master = context.createGain();
    this.#master.gain.value = this.#config.masterVolume;
    this.#master.connect(context.destination);
  }

  #syncPlayback() {
    if (this.#context === null) return;
    if (this.#paused || this.#hidden) {
      this.#context.suspend().catch(ignore);
      return;
    }
    // Se pide siempre: `state` puede seguir en `running` con una suspensión todavía en curso. Si el navegador
    // bloquea el audio, la promesa no se cumple (o falla) y se volverá a intentar con la siguiente interacción.
    this.#context.resume().then(() => {
      this.#activated = true;
    }, ignore);
  }

  #ready() {
    if (this.#context === null) return false;
    if (this.#context.state === 'running') this.#activated = true;
    return this.#activated;
  }

  #playEvent(event) {
    if (event.type === SoundCue.COUNTDOWN) this.#playBeep(this.#config.countdown);
    else if (event.type === SoundCue.GO) this.#playBeep(this.#config.go);
  }

  // Pitido con entrada y salida suaves, que se libera solo al terminar.
  #playBeep({ wave, frequency, duration, volume, fade }) {
    const context = this.#context;
    const start = context.currentTime;
    const oscillator = this.#createOscillator(wave, frequency);
    const gain = context.createGain();
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(volume, start + fade);
    gain.gain.setValueAtTime(volume, start + duration - fade);
    gain.gain.linearRampToValueAtTime(0, start + duration);
    oscillator.connect(gain);
    gain.connect(this.#master);

    const sound = { sources: [oscillator], nodes: [oscillator, gain] };
    this.#oneShots.add(sound);
    oscillator.onended = () => this.#release(sound);
    oscillator.start(start);
    oscillator.stop(start + duration);
  }

  #updateEngine(engine) {
    if (engine === null) {
      this.#releaseEngine();
      return;
    }
    if (this.#engine === null) this.#engine = this.#createEngine();
    if (this.#engine.speedRatio === engine.speedRatio) return;
    const { oscillator, subOscillator, filter, gain } = this.#engine;
    this.#engine.speedRatio = engine.speedRatio;
    const { frequency, volume, cutoff } = engineTone(engine.speedRatio, this.#config.engine);
    const now = this.#context.currentTime;
    const { smoothing, subRatio } = this.#config.engine;
    oscillator.frequency.setTargetAtTime(frequency, now, smoothing);
    subOscillator.frequency.setTargetAtTime(frequency * subRatio, now, smoothing);
    filter.frequency.setTargetAtTime(cutoff, now, smoothing);
    gain.gain.setTargetAtTime(volume, now, smoothing);
  }

  // Dos osciladores (el segundo, más grave) filtrados; el volumen parte de cero y sube con suavidad.
  #createEngine() {
    const { wave, subWave, frequency, cutoff, subRatio } = this.#config.engine;
    const oscillator = this.#createOscillator(wave, frequency.idle);
    const subOscillator = this.#createOscillator(subWave, frequency.idle * subRatio);
    const filter = this.#context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = cutoff.idle;
    const gain = this.#context.createGain();
    gain.gain.value = 0;
    oscillator.connect(filter);
    subOscillator.connect(filter);
    filter.connect(gain);
    gain.connect(this.#master);
    oscillator.start();
    subOscillator.start();
    const sound = { sources: [oscillator, subOscillator], nodes: [oscillator, subOscillator, filter, gain] };
    return { sound, oscillator, subOscillator, filter, gain, speedRatio: null };
  }

  #createOscillator(wave, frequency) {
    const oscillator = this.#context.createOscillator();
    oscillator.type = wave;
    oscillator.frequency.value = frequency;
    return oscillator;
  }

  #release(sound) {
    this.#oneShots.delete(sound);
    for (const source of sound.sources) {
      source.onended = null;
      source.stop();
    }
    for (const node of sound.nodes) node.disconnect();
  }

  #releaseEngine() {
    if (this.#engine === null) return;
    this.#release(this.#engine.sound);
    this.#engine = null;
  }

  #releaseSounds() {
    this.#releaseEngine();
    for (const sound of [...this.#oneShots]) this.#release(sound);
  }
}
