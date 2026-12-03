// Web Audio mínimo para probar el sonido sin navegador: apunta lo que se crea, se conecta y se programa.
// No es una prueba (no termina en `.test.js`).

function fakeParam(value = 0) {
  return {
    value,
    target: value, // último valor programado
    setValueAtTime(next) {
      this.target = next;
    },
    linearRampToValueAtTime(next) {
      this.target = next;
      this.peak = Math.max(this.peak ?? 0, next);
    },
    setTargetAtTime(next) {
      this.target = next;
    },
  };
}

// Lo común a osciladores y fuentes de ruido.
function fakeSource() {
  return {
    started: false,
    stopped: false,
    stopAt: null,
    onended: null,
    start() {
      this.started = true;
    },
    // Con una hora futura queda programado; sin ella se para ya.
    stop(when) {
      if (when === undefined) this.stopped = true;
      else this.stopAt = when;
    },
  };
}

function fakeNode(kind, extra) {
  return {
    kind,
    outputs: [],
    connected: false,
    connect(node) {
      this.outputs.push(node);
      this.connected = true;
    },
    disconnect() {
      this.outputs = [];
      this.connected = false;
    },
    ...extra,
  };
}

/**
 * @param {{blocked?: boolean}} [options] `blocked`: el navegador no deja sonar (`resume` no se cumple)
 */
export function createFakeAudioContext({ blocked = false } = {}) {
  const nodes = [];
  const add = (node) => {
    nodes.push(node);
    return node;
  };
  return {
    state: 'suspended',
    currentTime: 0,
    sampleRate: 100,
    destination: fakeNode('destination', {}),
    nodes,
    /** Osciladores creados, en orden. */
    get oscillators() {
      return nodes.filter((node) => node.kind === 'oscillator');
    },
    /** Fuentes de ruido creadas, en orden. */
    get noises() {
      return nodes.filter((node) => node.kind === 'noise');
    },
    /** Osciladores y ruidos que están sonando: arrancados, sin parar y conectados. */
    get playing() {
      return nodes.filter((node) => node.started && !node.stopped && node.connected);
    },
    /** Nodos vivos: conectados o sonando (incluye el volumen general, que vive con el contexto). */
    get live() {
      return nodes.filter((node) => node.connected || (node.started && !node.stopped));
    },
    createOscillator() {
      return add(fakeNode('oscillator', { type: 'sine', frequency: fakeParam(440), ...fakeSource() }));
    },
    createBufferSource() {
      return add(fakeNode('noise', { buffer: null, loop: false, ...fakeSource() }));
    },
    createBuffer(channels, length) {
      const data = new Float32Array(length);
      return { length, getChannelData: () => data };
    },
    createGain() {
      return add(fakeNode('gain', { gain: fakeParam(1) }));
    },
    createBiquadFilter() {
      return add(fakeNode('filter', { type: 'allpass', frequency: fakeParam(350), Q: fakeParam(1) }));
    },
    /**
     * Deja pasar `seconds` de audio, como el reloj del navegador: solo con el contexto en marcha. Las fuentes
     * cuyo final programado (`stop(when)`) ya ha llegado se paran y avisan con `onended`.
     */
    advance(seconds) {
      if (this.state !== 'running') return;
      this.currentTime += seconds;
      for (const node of [...nodes]) {
        if (!node.started || node.stopped || node.stopAt === null || node.stopAt > this.currentTime) continue;
        node.stopped = true;
        node.onended?.();
      }
    },
    resume() {
      if (blocked) return new Promise(() => {});
      this.state = 'running';
      return Promise.resolve();
    },
    suspend() {
      this.state = 'suspended';
      return Promise.resolve();
    },
    close() {
      this.state = 'closed';
      return Promise.resolve();
    },
  };
}
