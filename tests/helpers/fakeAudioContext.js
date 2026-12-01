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
    destination: fakeNode('destination', {}),
    nodes,
    /** Osciladores creados, en orden. */
    get oscillators() {
      return nodes.filter((node) => node.kind === 'oscillator');
    },
    /** Osciladores que están sonando: arrancados, sin parar y conectados. */
    get playing() {
      return this.oscillators.filter((node) => node.started && !node.stopped && node.connected);
    },
    createOscillator() {
      return add(
        fakeNode('oscillator', {
          type: 'sine',
          frequency: fakeParam(440),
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
        }),
      );
    },
    createGain() {
      return add(fakeNode('gain', { gain: fakeParam(1) }));
    },
    createBiquadFilter() {
      return add(fakeNode('filter', { type: 'allpass', frequency: fakeParam(350) }));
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
