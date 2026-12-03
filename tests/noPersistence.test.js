// Sin persistencia ni telemetría (RF-060, RNF-07, RNF-06, CA-09): auditoría de todo `src/` en busca de APIs
// de almacenamiento o de red, y sesión de juego nueva (lo que ocurre al recargar la página) sin nada de una
// partida anterior.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONFIG } from '../src/config/config.js';
import { GameState, GameStateMachine } from '../src/logic/gameState.js';
import { RaceSession, SelectionStep } from '../src/logic/raceSession.js';
import { createRaceFromSetup, defaultRaceSetup } from '../src/logic/raceSetup.js';
import { createSeededRandom } from '../src/logic/random.js';
import { DT } from './helpers/accidents.js';
import { MAX_STEPS } from './helpers/finishedSession.js';
import { playerPilot } from './helpers/playerPilot.js';

const SRC_DIR = fileURLToPath(new URL('../src/', import.meta.url));
const SEED = 5;

// Formas prohibidas, cada una con un nombre legible. Se busca en todos los ficheros de `src/` (JavaScript,
// HTML y CSS), así que un fichero nuevo queda cubierto sin tocar esta prueba.
const FORBIDDEN = [
  { name: 'localStorage', pattern: /\blocalStorage\b/ },
  { name: 'sessionStorage', pattern: /\bsessionStorage\b/ },
  { name: 'IndexedDB', pattern: /\bindexedDB\b|\bIDBFactory\b/i },
  { name: 'cookies', pattern: /\bcookie(Store)?\b/ },
  { name: 'Cache API', pattern: /\bcaches\b|\bCacheStorage\b/ },
  { name: 'fetch', pattern: /\bfetch\b/ },
  { name: 'XMLHttpRequest', pattern: /\bXMLHttpRequest\b/ },
  { name: 'navigator.sendBeacon', pattern: /\bsendBeacon\b/ },
  { name: 'WebSocket', pattern: /\bWebSocket\b/ },
  { name: 'EventSource', pattern: /\bEventSource\b/ },
  { name: 'WebTransport', pattern: /\bWebTransport\b/ },
  { name: 'WebRTC', pattern: /\bRTCPeerConnection\b|\bRTCDataChannel\b/ },
  { name: 'service worker', pattern: /\bserviceWorker\b/i },
  // Cualquier dirección externa (scripts, estilos, imports o envíos a otro servidor). Solo se admite el
  // espacio de nombres de SVG que usa el minimapa, que es un identificador y no una petición.
  { name: 'URL externa', pattern: /\b(?:https?|wss?):\/\/(?!www\.w3\.org\/2000\/svg\b)/i },
];

/** Nombres de las formas prohibidas que aparecen en el texto. */
function violations(source) {
  return FORBIDDEN.filter(({ pattern }) => pattern.test(source)).map(({ name }) => name);
}

/** Rutas relativas de todos los ficheros de `src/`, recursivamente. */
async function sourceFiles() {
  const entries = await readdir(SRC_DIR, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => relative(SRC_DIR, join(entry.parentPath ?? entry.path, entry.name)).split('\\').join('/'));
}

test('ningún fichero de src/ usa almacenamiento, red, telemetría ni service workers (RF-060, RNF-07)', async () => {
  const files = await sourceFiles();
  assert.ok(files.includes('main.js') && files.includes('index.html'), 'se recorre todo src/');
  assert.ok(files.some((file) => file.startsWith('logic/')) && files.some((file) => file.startsWith('audio/')));
  for (const file of files) {
    const source = await readFile(join(SRC_DIR, file), 'utf8');
    assert.deepEqual(violations(source), [], `src/${file} usa almacenamiento o red`);
  }
});

test('el patrón detecta cada forma prohibida', () => {
  const examples = [
    "localStorage.setItem('best', 10);",
    'window.sessionStorage.getItem("x");',
    "indexedDB.open('crash-circuit');",
    "globalThis['indexedDB'];",
    'document.cookie = "points=10";',
    "document['cookie'];",
    "cookieStore.set('points', '10');",
    "caches.open('v1');",
    'const data = await fetch("/api/results");',
    'globalThis.fetch;',
    'const request = new XMLHttpRequest();',
    "navigator.sendBeacon('/telemetry', body);",
    "new WebSocket('ws://localhost:8080');",
    "new EventSource('/events');",
    "new WebTransport('https://example.org');",
    'new RTCPeerConnection();',
    "navigator.serviceWorker.register('/sw.js');",
    "import * as THREE from 'https://cdn.example.org/three.module.js';",
    '<script src="https://example.org/analytics.js"></script>',
    '<link rel="stylesheet" href="http://example.org/style.css" />',
    "@import url('https://fonts.example.org/font.css');",
    "const socket = 'wss://example.org/live';",
  ];
  for (const example of examples) {
    assert.notDeepEqual(violations(example), [], `no detecta: ${example}`);
  }
});

test('el patrón no marca código válido del juego', () => {
  const valid = [
    "const SVG_NS = 'http://www.w3.org/2000/svg';",
    'participant.offRoad = !location.onRoad;',
    'history.reached = progress;',
    "import { CONFIG } from '../config/config.js';",
    '<link rel="stylesheet" href="./styles.css" />',
    '// Todo vive en memoria: sin cookies ni almacenamiento del navegador.',
    'const cache = new Map();',
  ];
  for (const example of valid) {
    assert.deepEqual(violations(example), [], `falso positivo: ${example}`);
  }
});

/** Lo que el jugador ve de la sesión fuera de la carrera: estado, carrera, configuración y opciones elegidas. */
function sessionSnapshot(machine, session) {
  return {
    state: machine.state,
    race: session.race,
    confirmedSetup: session.confirmedSetup,
    selectionStep: session.selectionStep,
    mode: session.selectedMode,
    carModelId: session.selectedCarModelId,
    trackId: session.selectedTrackId,
    laps: session.selectedLaps,
  };
}

/** Una opción del catálogo distinta de la preseleccionada. */
function otherThan(ids, defaultId) {
  const other = ids.find((id) => id !== defaultId);
  assert.ok(other !== undefined, `hay alguna opción distinta de ${defaultId}`);
  return other;
}

test('una sesión nueva (recargar la página) empieza en MENU sin nada de la partida anterior (CA-09, RF-060)', () => {
  const configBefore = JSON.stringify(CONFIG);
  const defaults = defaultRaceSetup(CONFIG);
  const pristineMachine = new GameStateMachine();
  const pristine = sessionSnapshot(pristineMachine, new RaceSession(pristineMachine, CONFIG));

  // Partida anterior: ninguna opción es la preseleccionada, para que se note si alguna se conserva.
  const played = {
    carModelId: otherThan(CONFIG.cars.models.map((model) => model.id), defaults.carModelId),
    trackId: otherThan(Object.values(CONFIG.tracks.circuits).map((track) => track.id), defaults.trackId),
    laps: otherThan(CONFIG.race.lapOptions, defaults.laps),
  };
  const machine = new GameStateMachine();
  const session = new RaceSession(machine, CONFIG, { random: createSeededRandom(SEED) });
  machine.openSelection();
  session.selectCarModel(played.carModelId);
  session.selectTrack(played.trackId);
  session.selectLaps(played.laps);
  machine.startRace();
  const { race } = session;
  const drive = playerPilot(race, SEED, DT);
  for (let i = 0; i < MAX_STEPS && machine.state !== GameState.RESULTADOS; i++) {
    session.step(DT, { player: drive() });
  }
  assert.equal(machine.state, GameState.RESULTADOS, 'la carrera anterior llega a los resultados');
  assert.ok(race.winner && race.finalClassification, 'la carrera anterior tiene ganador y resultados');
  assert.ok(race.participants.some((participant) => participant.score.points !== 0), 'y puntos');

  // Recargar: main.js crea una máquina de estados y una sesión nuevas con CONFIG, sin leer nada guardado.
  const reloadedMachine = new GameStateMachine();
  const reloaded = new RaceSession(reloadedMachine, CONFIG, { random: createSeededRandom(SEED) });
  const snapshot = sessionSnapshot(reloadedMachine, reloaded);
  assert.equal(snapshot.state, GameState.MENU);
  assert.equal(snapshot.race, null, 'sin carrera ni resultados');
  assert.equal(snapshot.confirmedSetup, null, 'sin configuración confirmada');
  assert.equal(snapshot.selectionStep, SelectionStep.MODE);
  assert.deepEqual(
    { mode: snapshot.mode, carModelId: snapshot.carModelId, trackId: snapshot.trackId, laps: snapshot.laps },
    { ...defaults },
    'las opciones son las preseleccionadas, no las de la partida anterior',
  );
  assert.deepEqual(snapshot, pristine, 'igual que una sesión creada antes de jugar');
  assert.deepEqual(reloaded.step(DT, { player: drive() }), { started: false, finished: [], playerFinished: false });
  assert.equal(JSON.stringify(CONFIG), configBefore, 'la partida no cambia la configuración');

  // La primera carrera tras recargar es igual a una recién creada: sin ganador, resultados, tiempos ni puntos.
  reloadedMachine.openSelection();
  reloadedMachine.startRace();
  const fresh = reloaded.race;
  assert.notEqual(fresh, race);
  assert.equal(fresh.winner, null);
  assert.equal(fresh.finalClassification, null);
  assert.ok(fresh.participants.every((participant) => participant.score.points === 0 && !participant.finished));
  assert.deepStrictEqual(fresh, createRaceFromSetup(CONFIG, defaults, createSeededRandom(SEED)));
});
