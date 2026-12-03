// Muchas carreras seguidas sin que el juego acumule memoria (RNF-04, con RN-04, CA-04 y CA-05): repetir, elegir
// otra carrera, cambiar de circuito, reiniciar y abandonar desde la pausa, con destrucciones y reapariciones en
// todas las carreras, no deja vivo nada de las anteriores: recursos de la GPU (geometrías, materiales,
// texturas y mallas de partículas), nodos de sonido, elementos de la interfaz ni escuchas de teclado, ventana
// o documento. El juego está conectado como en `main.js` (`tests/helpers/connectedGame.js`), con un DOM, una
// ventana, un audio y un renderizador falsos; el renderizador cuenta la memoria como `WebGLRenderer.info`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { CONFIG } from '../src/config/config.js';
import { GameState } from '../src/logic/gameState.js';
import { ParticipantStatus } from '../src/logic/race.js';
import { createRaceFromSetup } from '../src/logic/raceSetup.js';
import { createSeededRandom } from '../src/logic/random.js';
import { crashIntoRocks, DT, ROCK_REACH } from './helpers/accidents.js';
import { openGame } from './helpers/connectedGame.js';
import { findByClass, withFakeDocument, withFakeWindow } from './helpers/fakeDocument.js';
import { createdBetween, createHarness, creationMark } from './helpers/sceneHarness.js';

const SEED = 7;
const RESULTS = CONFIG.ui.results;
const PAUSE = CONFIG.ui.pause;
const { EN_CARRERA, DESTRUIDO } = ParticipantStatus;
const car = (index) => CONFIG.cars.models[index].id;
const circuit = (index) => CONFIG.tracks.circuits[index].id;

// Cada «elegir otra carrera» y cada abandono pasan a la configuración siguiente, que siempre cambia de
// circuito. Son cinco: tras diez cambios se vuelve a la primera, así la última carrera es igual que la primera.
const SETUPS = Object.freeze([
  { carModelId: car(0), trackId: circuit(0), laps: 1 },
  { carModelId: car(1), trackId: circuit(1), laps: 1 },
  { carModelId: car(2), trackId: circuit(2), laps: 1 },
  { carModelId: car(3), trackId: circuit(3), laps: 1 },
  { carModelId: car(1), trackId: circuit(1), laps: 3 },
].map(Object.freeze));

// Cómo termina cada carrera, por turno.
const ENDINGS = Object.freeze(['repetir', 'elegir otra', 'reiniciar', 'abandonar']);
const CYCLES = 5; // 20 cambios de carrera: 21 carreras

const CRASH_AT = 1.5; // s de carrera en que se estrellan los primeros coches
const EFFECT_KINDS = 3; // piezas, chispas y humo
const NOTHING_CREATED = Object.freeze({ geometries: 0, materials: 0, textures: 0, objects: 0 });

// Lo más que puede haber vivo en el audio a la vez, haya las carreras que haya: el volumen general, el motor
// (dos osciladores, filtro y volumen), los derrapes (fuente, filtro y volumen; uno en curso y los que se están
// apagando, como mucho uno nuevo por fotograma), los golpes y explosiones que caben (la explosión, la mayor,
// tiene cinco nodos) y los pitidos de la salida (oscilador y volumen).
const { audio: AUDIO } = CONFIG;
const SOUND_NODE_LIMIT =
  1 + 4 + (1 + Math.ceil(AUDIO.skid.release / DT)) * 3 + AUDIO.maxCrashSounds * 5 + (CONFIG.race.countdown.steps + 1) * 2;

// Memoria de la GPU de una carrera recién creada, dibujada sola en una escena nueva.
const freshGpu = new Map();
function gpuOfFreshRace(setup) {
  const key = JSON.stringify(setup);
  if (!freshGpu.has(key)) {
    const { sceneRenderer, log } = createHarness();
    sceneRenderer.buildRace(createRaceFromSetup(CONFIG, setup, createSeededRandom(1)));
    sceneRenderer.render();
    freshGpu.set(key, log.memory.counts());
  }
  return freshGpu.get(key);
}
const NO_GPU = Object.freeze({ geometries: 0, materials: 0, textures: 0, instancedMeshes: 0 });

/** Elementos que dibuja ahora cada clase del efecto de destrucción. */
const effectCounts = (scene) => scene.getObjectByName('destruction').children.map((mesh) => mesh.count);
const showsEffect = (scene) => effectCounts(scene).some((count) => count > 0);

// Un coche solo choca contra su roca (y nadie más con ella ni con él) si no tiene a nadie a menos de
// `CLEARANCE` metros de su centro ni del de la roca (la de `crashIntoRocks`, a `ROCK_REACH` por delante).
const CLEARANCE = 5;
const RIVAL_CRASHES = 2; // rivales que se estrellan en cada carrera, además del jugador

/** Si el coche se puede estrellar ahora: en carrera, sin protección, sin terminar y con sitio alrededor. */
function crashable(race, car) {
  return (
    car.status === EN_CARRERA &&
    car.protection === null &&
    !car.finished &&
    race.participants.every((other) => {
      if (other === car) return true;
      const rockX = car.x + Math.sin(car.heading) * ROCK_REACH;
      const rockZ = car.z + Math.cos(car.heading) * ROCK_REACH;
      return Math.hypot(other.x - car.x, other.z - car.z) > CLEARANCE && Math.hypot(other.x - rockX, other.z - rockZ) > CLEARANCE;
    })
  );
}

/**
 * Desde `CRASH_AT`, estrella al jugador y a `RIVAL_CRASHES` rivales en cuanto tienen sitio (a la vez los que
 * lo tengan a la vez) y espera a que reaparezcan.
 */
function crashPlayerAndRivals(game, driver) {
  const { race } = game.session;
  const rivals = () => race.participants.filter((p) => p !== race.player && crashable(race, p));
  let playerPending = true;
  let rivalsPending = RIVAL_CRASHES;
  // Primero el jugador (con los rivales que tengan sitio entonces) y después el resto de rivales.
  const ready = () => (playerPending ? crashable(race, race.player) : rivals().length > 0);
  while (playerPending || rivalsPending > 0) {
    game.stepUntil(() => race.clock.raceTime >= CRASH_AT && ready(), driver);
    const crashedRivals = rivals().slice(0, rivalsPending);
    crashAndRespawn(game, [...(playerPending ? [race.player] : []), ...crashedRivals], driver);
    playerPending = false;
    rivalsPending -= crashedRivals.length;
  }
}

/**
 * El juego con una vigilancia de cada fotograma: el máximo de nodos de sonido vivos de la carrera en curso.
 * @param {(game: object) => void} run
 */
function playGame(run) {
  withFakeWindow(() =>
    withFakeDocument((container) => {
      const watch = { maxSoundNodes: 0 };
      const game = openGame(container, {
        seed: SEED,
        onFrame: () => {
          watch.maxSoundNodes = Math.max(watch.maxSoundNodes, game.context.live.length);
        },
      });
      game.watch = watch;
      run(game);
    }),
  );
}

/**
 * Estrella a la vez a los coches indicados, con explosión y efecto, y espera a que reaparezcan (RN-04, CA-04,
 * CA-05). Los sonidos de esos choques ya han terminado y se han desconectado; el efecto, retirado.
 */
function crashAndRespawn(game, cars, driver) {
  const { race } = game.session;
  const firstNode = game.context.nodes.length;
  crashIntoRocks(race, cars, () => game.step(driver()));
  const crashNodes = game.context.nodes.slice(firstNode);
  assert.ok(crashNodes.some((node) => node.kind === 'noise' && node.connected), 'suenan los choques');
  assert.ok(showsEffect(game.scene), 'se ve el efecto de destrucción');
  game.stepUntil(() => cars.every((p) => p.status === EN_CARRERA), driver);
  assert.ok(crashNodes.length > 0 && crashNodes.every((node) => !node.connected), 'los choques terminados se desconectan');
  assert.deepEqual(effectCounts(game.scene), Array(EFFECT_KINDS).fill(0), 'sin efecto tras reaparecer');
  assert.equal(new Set(race.participants.map((p) => p.id)).size, 10, 'diez participantes, sin duplicados (CA-05)');
}

/** Pausa con la tecla de pausa, como el jugador. */
function pause(game) {
  game.pressPause();
  assert.equal(game.machine.state, GameState.PAUSA);
}

/** Estrella a los coches indicados y deja la carrera en marcha mientras están destruidos y suena la explosión. */
function whileDestroyed(game, pick, driver) {
  const { race } = game.session;
  game.stepUntil(() => pick(race) !== null, driver);
  const cars = pick(race);
  crashIntoRocks(race, cars, () => game.step(driver()));
  for (let i = 0; i < 10; i++) game.step(driver());
  assert.ok(cars.every((p) => p.status === DESTRUIDO));
  assert.ok(showsEffect(game.scene), 'se ve el efecto de destrucción');
  assert.ok(game.context.playing.some((node) => node.kind === 'noise'), 'suena la explosión');
}

const playerIfCrashable = (race) => (crashable(race, race.player) ? [race.player] : null);
const rivalsIfCrashable = (count) => (race) => {
  const rivals = race.participants.filter((p) => p !== race.player && crashable(race, p));
  return rivals.length >= count ? rivals.slice(0, count) : null;
};

test('veinte carreras seguidas repitiendo, eligiendo otra, cambiando de circuito y abandonando, con destrucciones, no acumulan nada (RNF-04)', () => {
  playGame((game) => {
    const { machine, session, click } = game;
    const initial = game.footprint();
    let setupIndex = 0;
    let raceSeed = 100;
    let firstRaceResults = null;
    const nextSetup = () => SETUPS[(setupIndex = (setupIndex + 1) % SETUPS.length)];

    click('menu__start', CONFIG.ui.menu.startLabel);
    game.startFromSelection(raceSeed, SETUPS[0]);

    const endings = Array.from({ length: CYCLES }, () => ENDINGS).flat();
    endings.forEach((ending, index) => {
      const label = `carrera ${index + 1} (${ending})`;
      const setup = SETUPS[setupIndex];
      const { race } = session;
      const expectedGpu = gpuOfFreshRace(setup);
      const created = creationMark();
      // Al empezar no queda nada de la carrera anterior: ni sonidos, ni escuchas, ni recursos de la GPU.
      assert.equal(game.context.live.length, 1, `${label}: solo el volumen general`);
      game.step();
      const atStart = game.footprint();
      assert.deepEqual(atStart.gpu, expectedGpu, `${label}: GPU como una carrera recién creada`);
      for (const key of ['elementListeners', 'windowListeners', 'documentListeners', 'resizeListeners']) {
        assert.equal(atStart[key], initial[key], `${label}: ${key}`);
      }
      game.watch.maxSoundNodes = 0;

      // Destrucciones y reapariciones del jugador y de dos rivales.
      const driver = game.pilot();
      game.stepUntil(() => machine.state === GameState.EN_CARRERA);
      crashPlayerAndRivals(game, driver);

      if (ending === 'repetir' || ending === 'elegir otra') {
        game.stepUntil(() => machine.state === GameState.RESULTADOS, driver);
        assert.equal(findByClass(game.container, 'results__row').length, 10, `${label}: resultados de los diez`);
      } else {
        whileDestroyed(game, playerIfCrashable, driver);
        pause(game);
      }
      // Durante la carrera, destruir y reaparecer no ha creado nada de Three.js (se reutiliza la reserva).
      assert.deepEqual(createdBetween(created, creationMark()), NOTHING_CREATED, `${label}: sin objetos nuevos`);
      assert.ok(game.watch.maxSoundNodes <= SOUND_NODE_LIMIT, `${label}: ${game.watch.maxSoundNodes} nodos de sonido`);

      raceSeed++;
      if (ending === 'repetir') {
        if (firstRaceResults === null) firstRaceResults = game.footprint();
        game.expectNewRace(raceSeed, setup, () => click('results__button', RESULTS.repeatLabel));
      } else if (ending === 'elegir otra') {
        click('results__button', RESULTS.newRaceLabel);
        game.expectNoRace(GameState.SELECCION);
        game.startFromSelection(raceSeed, nextSetup());
      } else if (ending === 'reiniciar') {
        game.expectNewRace(raceSeed, setup, () => click('pause__button', PAUSE.restartLabel));
      } else {
        click('pause__button', PAUSE.abandonLabel);
        game.expectNoRace(GameState.MENU);
        assert.deepEqual(game.footprint().gpu, NO_GPU, `${label}: en el menú no queda nada en la GPU`);
        click('menu__start', CONFIG.ui.menu.startLabel);
        game.startFromSelection(raceSeed, nextSetup());
      }
    });

    // La carrera 21 es la misma que la primera: al terminar, todo vuelve a los valores de entonces.
    assert.deepEqual(session.confirmedSetup, SETUPS[0]);
    const driver = game.pilot();
    game.stepUntil(() => machine.state === GameState.EN_CARRERA);
    crashPlayerAndRivals(game, driver);
    game.stepUntil(() => machine.state === GameState.RESULTADOS, driver);
    assert.deepEqual(game.footprint(), firstRaceResults, 'tras 21 carreras, lo mismo que tras la primera');

    click('results__button', RESULTS.menuLabel);
    assert.deepEqual(game.footprint(), { ...firstRaceResults, gpu: NO_GPU, soundNodes: 1 });
  });
});

// Situaciones desde las que se reinicia o se abandona: siempre desde la pausa, que solo existe con la carrera
// en marcha (RF-026).
const SITUATIONS = Object.freeze({
  // La cuenta atrás no se puede pausar, así que lo más pronto es nada más dar la salida, con su pitido sonando.
  'nada más dar la salida': (game) => {
    game.stepUntil(() => game.machine.state === GameState.CUENTA_ATRAS);
    game.pressPause();
    assert.equal(game.machine.state, GameState.CUENTA_ATRAS, 'la cuenta atrás no se pausa');
    game.stepUntil(() => game.machine.state === GameState.EN_CARRERA);
    assert.ok(game.context.playing.some((node) => node.kind === 'oscillator' && node.stopAt !== null), 'suena la salida');
  },
  'con el jugador destruido': (game) => {
    const driver = game.pilot();
    game.stepUntil(() => game.machine.state === GameState.EN_CARRERA);
    whileDestroyed(game, playerIfCrashable, driver);
  },
  'con tres rivales destruidos': (game) => {
    const driver = game.pilot();
    game.stepUntil(() => game.machine.state === GameState.EN_CARRERA);
    whileDestroyed(game, rivalsIfCrashable(3), driver);
  },
});

for (const [situation, prepare] of Object.entries(SITUATIONS)) {
  test(`reiniciar ${situation} libera todo y deja una carrera como recién creada (RNF-04)`, () => {
    playGame((game) => {
      const setup = SETUPS[1];
      game.click('menu__start', CONFIG.ui.menu.startLabel);
      game.startFromSelection(1, setup);
      game.step();
      const initial = game.footprint(); // la carrera recién empezada
      prepare(game);
      pause(game);
      game.expectNewRace(2, setup, () => game.click('pause__button', PAUSE.restartLabel));
      assert.equal(game.context.live.length, 1, 'ningún sonido vivo');
      game.step();
      const after = game.footprint();
      assert.deepEqual(after.gpu, gpuOfFreshRace(setup), 'en la GPU, solo la carrera nueva');
      assert.deepEqual(effectCounts(game.scene), Array(EFFECT_KINDS).fill(0), 'sin efectos de la anterior');
      assert.deepEqual(after, initial, 'lo mismo que al empezar la carrera anterior');
    });
  });

  test(`abandonar ${situation} libera todo y vuelve al menú sin nada vivo (RNF-04)`, () => {
    playGame((game) => {
      game.click('menu__start', CONFIG.ui.menu.startLabel);
      game.startFromSelection(1, SETUPS[2]);
      game.step();
      const initial = game.footprint(); // la carrera recién empezada
      prepare(game);
      pause(game);
      game.click('pause__button', PAUSE.abandonLabel);
      game.expectNoRace(GameState.MENU);
      game.step();
      assert.deepEqual(game.footprint(), { ...initial, gpu: NO_GPU, soundNodes: 1 });
    });
  });
}

test('game.js crea las pantallas, el teclado y sus escuchas una sola vez, al arrancar el juego (RNF-04)', async () => {
  const source = await readFile(new URL('../src/game.js', import.meta.url), 'utf8');
  // Lo que se ejecuta en cada cambio de estado o en cada fotograma no registra escuchas ni crea objetos.
  const between = (start, end) => {
    const from = source.indexOf(start);
    const to = source.indexOf(end, from);
    assert.ok(from >= 0 && to > from, `game.js tiene «${start}»`);
    return source.slice(from + start.length, to);
  };
  const bodies = [
    between('stateMachine.onChange((from, to) => {\n    if (from === GameState.PAUSA)', 'function frame('),
    between('function frame(', 'console.info('),
    between('function showSelectionStep(', 'const resultsScreen ='),
  ];
  for (const body of bodies) {
    assert.doesNotMatch(body, /addEventListener|onChange\(|onResize\(|\bnew [A-Z]/);
  }
  // `startGame` se llama una sola vez, al cargar la página (`main.js`), y registra las escuchas de la ventana y del
  // documento en su primer nivel (dos espacios de sangría), una vez por carga. La única excepción es la del tamaño
  // de la ventana, que registra `SceneRenderer` al crearse y quita con `dispose()` (`viewport.onResize`).
  const listeners = source.split('\n').filter((line) => /(window|document)\.addEventListener\(/.test(line));
  const nested = listeners.filter((line) => /^\s{3,}/.test(line));
  assert.ok(listeners.length > nested.length, 'hay escuchas en el primer nivel de startGame');
  assert.deepEqual(nested.map((line) => line.trim()), ["window.addEventListener('resize', listener);"]);
  const main = await readFile(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.equal(main.match(/startGame\(/g).length, 1, 'main.js arranca el juego una sola vez');
  assert.match(main, /^if \(webglRenderer\) startGame\(webglRenderer\);$/m, 'y lo hace al nivel del módulo');
});
