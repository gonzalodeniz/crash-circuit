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

/**
 * Volumen de un golpe o una explosión según lo lejos que esté del coche del jugador.
 * @param {number} distance metros
 * @param {{full: number, silent: number}} range sección `audio.distance` de CONFIG
 * @returns {number} de 1 (hasta `full` metros) a 0 (desde `silent`), en línea recta entre medias
 */
export function distanceGain(distance, { full, silent }) {
  return Math.min(1, Math.max(0, (silent - distance) / (silent - full)));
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
  #oneShots = new Set(); // sonidos con final programado que están sonando
  #crashes = new Set(); // de ellos, los golpes y explosiones, cada uno con su volumen (`level`)
  #engine = null; // motor sonando, o `null`
  #skid = null; // derrape sonando, o `null`
  #noise = null; // ruido compartido por derrapes, golpes y explosiones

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
   * sigue, salvo los golpes y explosiones, que se descartan; al preparar otra carrera, llegar a resultados o
   * salir se detiene y libera cada sonido (RNF-04).
   * @param {string} state estado nuevo (`GameState`)
   */
  handleStateChange(state) {
    this.#safely(() => {
      // Se libera antes de reanudar, para que al reiniciar o abandonar desde la pausa no se oiga nada.
      if (RELEASE_STATES.has(state)) this.#releaseSounds();
      // Lo que ha sonado antes de pausar no se vuelve a oír al reanudar.
      if (state === GameState.PAUSA) this.#releaseCrashes();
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
    this.#noise = null;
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
    else if (event.type === SoundCue.CHECKPOINT) this.#playBeep(this.#config.checkpoint);
    else if (event.type === SoundCue.SKID_START) this.#startSkid();
    else if (event.type === SoundCue.SKID_END) this.#endSkid();
    else if (event.type === SoundCue.HIT) this.#playHit(event);
    else if (event.type === SoundCue.EXPLOSION) this.#playExplosion(event);
  }

  // Chirrido mientras dura el derrape: ruido en una banda estrecha, sin final programado.
  #startSkid() {
    if (this.#skid !== null) return;
    const { frequency, q, volume, attack } = this.#config.skid;
    const source = this.#createNoise();
    const filter = this.#createFilter('bandpass', frequency);
    filter.Q.value = q;
    const gain = this.#context.createGain();
    gain.gain.value = 0;
    source.connect(filter);
    filter.connect(gain);
    gain.connect(this.#master);
    gain.gain.setTargetAtTime(volume, this.#context.currentTime, attack);
    source.start();
    this.#skid = { sources: [source], nodes: [source, filter, gain], gain };
  }

  // Se apaga enseguida, sin chasquido, y se libera al callar.
  #endSkid() {
    if (this.#skid === null) return;
    const sound = this.#skid;
    this.#skid = null;
    const { release } = this.#config.skid;
    const now = this.#context.currentTime;
    // La constante de tiempo es un tercio de lo que dura: al parar ya casi no se oye.
    sound.gain.gain.setTargetAtTime(0, now, release / 3);
    this.#playUntil(sound, now + release);
  }

  #playHit({ severity, intensity, distance }) {
    // Los valores de `severity` (`ImpactSeverity`) son las claves de `audio.hit`.
    const { cutoff, duration, attack, volume } = this.#config.hit[severity];
    const level = (volume.min + (volume.max - volume.min) * intensity) * distanceGain(distance, this.#config.distance);
    if (!this.#makeRoom(level)) return;
    const source = this.#createNoise();
    const filter = this.#createFilter('lowpass', cutoff);
    const gain = this.#createEnvelope(level, attack, duration);
    source.connect(filter);
    filter.connect(gain);
    source.start();
    this.#addCrash({ sources: [source], nodes: [source, filter, gain], level }, duration);
  }

  #playExplosion({ distance }) {
    const { duration, attack, volume, cutoff, thump } = this.#config.explosion;
    const reach = distanceGain(distance, this.#config.distance);
    const level = volume * reach;
    if (!this.#makeRoom(level)) return;
    const now = this.#context.currentTime;
    const noise = this.#createNoise();
    const filter = this.#createFilter('lowpass', cutoff.start);
    filter.frequency.setValueAtTime(cutoff.start, now);
    filter.frequency.linearRampToValueAtTime(cutoff.end, now + duration);
    const noiseGain = this.#createEnvelope(level, attack, duration);
    noise.connect(filter);
    filter.connect(noiseGain);
    const boom = this.#createOscillator(thump.wave, thump.frequency.start);
    boom.frequency.setValueAtTime(thump.frequency.start, now);
    boom.frequency.linearRampToValueAtTime(thump.frequency.end, now + duration);
    const boomGain = this.#createEnvelope(thump.volume * reach, attack, duration);
    boom.connect(boomGain);
    noise.start();
    boom.start();
    this.#addCrash({ sources: [noise, boom], nodes: [noise, filter, noiseGain, boom, boomGain], level }, duration);
  }

  // Hay un máximo de golpes y explosiones a la vez: si está completo, el nuevo solo entra en lugar del que
  // menos se oye, y solo si se oye más que él. Lo que no se oye no se programa.
  #makeRoom(level) {
    if (level <= 0) return false;
    if (this.#crashes.size < this.#config.maxCrashSounds) return true;
    const quietest = [...this.#crashes].reduce((least, sound) => (sound.level < least.level ? sound : least));
    if (quietest.level >= level) return false;
    this.#release(quietest);
    return true;
  }

  #addCrash(sound, duration) {
    this.#crashes.add(sound);
    this.#playUntil(sound, this.#context.currentTime + duration);
  }

  // Programa el final de un sonido, que entonces se libera solo.
  #playUntil(sound, end) {
    this.#oneShots.add(sound);
    sound.sources[0].onended = () => this.#release(sound);
    for (const source of sound.sources) source.stop(end);
  }

  // Volumen que sube hasta `peak` en `attack` segundos y baja a cero al cumplirse `duration`.
  #createEnvelope(peak, attack, duration) {
    const start = this.#context.currentTime;
    const gain = this.#context.createGain();
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(peak, start + attack);
    gain.gain.linearRampToValueAtTime(0, start + duration);
    gain.connect(this.#master);
    return gain;
  }

  #createFilter(type, frequency) {
    const filter = this.#context.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = frequency;
    return filter;
  }

  // Fuente de ruido en bucle; los datos se generan una vez y los comparten todas.
  #createNoise() {
    const context = this.#context;
    if (this.#noise === null) {
      const length = Math.ceil(context.sampleRate * this.#config.noiseDuration);
      this.#noise = context.createBuffer(1, length, context.sampleRate);
      const samples = this.#noise.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    }
    const source = context.createBufferSource();
    source.buffer = this.#noise;
    source.loop = true;
    return source;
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
    this.#crashes.delete(sound);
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

  #releaseCrashes() {
    for (const sound of [...this.#crashes]) this.#release(sound);
  }

  #releaseSounds() {
    this.#releaseEngine();
    if (this.#skid !== null) this.#release(this.#skid);
    this.#skid = null;
    for (const sound of [...this.#oneShots]) this.#release(sound);
  }
}
