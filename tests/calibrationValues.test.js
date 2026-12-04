// Valores por calibrar antes de la versión 1.0 (E8; RF-003, RF-031, RF-042, RN-05, RN-06, RN-07): todos están en
// el módulo único de configuración, ninguno «propuesta» de la sección 4 de los requisitos está fijo en el resto
// del código, la tabla de `docs/technical/ARQUITECTURA.md` los describe con su valor actual y los efectos de
// sonido son sintetizados, sin assets de terceros.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONFIG } from '../src/config/config.js';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const SRC_DIR = join(ROOT, 'src');
const ARCHITECTURE = join(ROOT, 'docs', 'technical', 'ARQUITECTURA.md');
// Carpetas de `src/` en las que no puede haber valores de la configuración escritos a mano. `game.js`,
// `main.js` y `dev/` también se recorren: solo se excluye la propia configuración.
const CONFIG_DIR = join(SRC_DIR, 'config');

// Valores a calibrar que pide la issue (criterio 1), con su ruta en `CONFIG`.
const REQUIRED_PATHS = [
  'scoring.positionPoints', // tabla de puntos por posición
  'scoring.overtakeBonus', // bonificación por adelantamiento
  'scoring.overtakeHoldTime', // su intervalo
  'scoring.overtakeMaxPerRival', // regla antiabuso por rival
  'scoring.fastLapBonus', // bonificación por vuelta rápida
  'scoring.fastLapMinImprovement', // su mejora mínima
  'scoring.accidentPenalty', // penalización por accidente
  'impact.strongSpeed', // umbral de impacto fuerte
  'destruction.lockDuration', // duración del bloqueo
  'respawn.protectionDuration', // protección tras reaparecer
  'controls.pause', // teclas de pausa
  'performance.targetFps', // objetivo de FPS
  'performance.logicBudgetShare', // presupuesto de la lógica
  'estimation.smoothingTime', // parámetros de estimación de resultados
  'estimation.minPace',
  'estimation.maxPace',
  'estimation.minRemainingTime',
  'leaderGap.sampleSpacing', // tolerancia de la diferencia con el líder
  'leaderGap.smoothingTime',
  'ai.levels.veryEasy', // parámetros de IA por circuito
  'ai.levels.easy',
  'ai.levels.medium',
  'ai.levels.hard',
  'race.aiDrivers', // rótulos provisionales de pilotos, coches y circuitos
  'cars.models',
  'tracks.circuits',
  'timeTrial.sectionCount', // tramos por ruta del modo Contrarreloj (E9, propuesta)
  'timeTrial.routes', // rótulos provisionales de las rutas (E9)
  'timeTrial.initialTime', // tiempo inicial por ruta (E9, propuesta)
  'timeTrial.checkpointBonus', // bonificación por checkpoint por ruta (E9, propuesta)
  'timeTrial.maxRemainingTime', // tope del tiempo restante (E9, propuesta)
  'timeTrial.lowTimeThreshold', // umbral del aviso de poco tiempo (E9, propuesta)
  'timeTrial.traffic.density', // densidad de tráfico por ruta (E9, propuesta: creciente con la dificultad)
  'timeTrial.scoring.sectionPoints', // puntos por tramo completado (E9, propuesta)
  'timeTrial.scoring.remainingTimeBonus', // puntos por segundo restante al completar la ruta (E9, propuesta)
  'timeTrial.scoring.accidentPenalty', // penalización por destrucción en contrarreloj (E9, propuesta)
];

function valueAt(path) {
  return path.split('.').reduce((value, key) => (value === undefined ? undefined : value[key]), CONFIG);
}

// ---------------------------------------------------------------------------------------------------------
// 1. Todo está en la configuración.

test('cada valor por calibrar existe en la configuración, con un valor válido', () => {
  for (const path of REQUIRED_PATHS) {
    const value = valueAt(path);
    assert.notEqual(value, undefined, `${path} no está en CONFIG`);
    const flat = Array.isArray(value) || typeof value !== 'object' ? [value] : Object.values(value);
    for (const item of flat) {
      if (typeof item === 'number') assert.ok(Number.isFinite(item), `${path} tiene un número no válido`);
      if (typeof item === 'string') assert.ok(item.length > 0, `${path} tiene un texto vacío`);
    }
  }
});

test('la configuración mantiene las propuestas de la sección 4 de los requisitos', () => {
  assert.deepEqual(CONFIG.scoring.positionPoints, [100, 80, 65, 55, 45, 35, 25, 15, 10, 5]);
  assert.equal(CONFIG.scoring.overtakeBonus, 5);
  assert.equal(CONFIG.scoring.fastLapBonus, 10);
  assert.equal(CONFIG.scoring.accidentPenalty, 10);
  assert.deepEqual([...CONFIG.controls.pause], ['Escape', 'KeyP']);
  assert.equal(CONFIG.performance.targetFps, 60);
  assert.ok(CONFIG.respawn.protectionDuration > 0, 'la protección tras reaparecer debe existir');
  assert.equal(CONFIG.destruction.lockDuration, 3);
  assert.deepEqual(CONFIG.timeTrial.initialTime, { bahia: 75, pinar: 65, acantilado: 60, cumbre: 55 });
  assert.deepEqual(CONFIG.timeTrial.checkpointBonus, { bahia: 30, pinar: 25, acantilado: 20, cumbre: 18 });
  assert.equal(CONFIG.timeTrial.maxRemainingTime, 99);
  assert.equal(CONFIG.timeTrial.lowTimeThreshold, 10);
  assert.deepEqual({ ...CONFIG.timeTrial.scoring }, { sectionPoints: 100, remainingTimeBonus: 5, accidentPenalty: 10 });
});

test('los rótulos provisionales son los de la configuración: nueve pilotos, cuatro coches y cuatro circuitos', () => {
  assert.equal(CONFIG.race.aiDrivers.length, 9);
  assert.equal(CONFIG.cars.models.length, 4);
  assert.equal(CONFIG.tracks.circuits.length, 4);
  for (const list of [CONFIG.race.aiDrivers, CONFIG.cars.models, CONFIG.tracks.circuits]) {
    const names = list.map((item) => item.name);
    assert.equal(new Set(names).size, names.length, 'los nombres no se repiten');
    for (const name of names) assert.ok(name.trim().length > 0);
  }
});

// ---------------------------------------------------------------------------------------------------------
// 2. Nada «propuesta» fijo fuera de la configuración.

/**
 * Quita los comentarios de un fichero JavaScript y deja intactas las cadenas de texto. No es un analizador
 * completo (no entiende las expresiones regulares ni las plantillas anidadas), pero basta para el código de
 * `src/`, que no las usa de forma que confunda a este recorrido.
 */
export function stripComments(source) {
  let out = '';
  let i = 0;
  while (i < source.length) {
    const char = source[i];
    const next = source[i + 1];
    if (char === '/' && next === '/') {
      while (i < source.length && source[i] !== '\n') i += 1;
    } else if (char === '/' && next === '*') {
      i += 2;
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) i += 1;
      i += 2;
    } else if (char === '"' || char === "'" || char === '`') {
      let end = i + 1;
      while (end < source.length && source[end] !== char) end += source[end] === '\\' ? 2 : 1;
      out += source.slice(i, end + 1);
      i = end + 1;
    } else {
      out += char;
      i += 1;
    }
  }
  return out;
}

const escapeRegExp = (text) => String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Valores «propuesta» de la sección 4 de los requisitos, escritos aquí a propósito: si alguien recalibra la
// configuración, la búsqueda sigue cubriendo también los valores de partida.
const PROPOSALS = {
  positionPoints: [100, 80, 65, 55, 45, 35, 25, 15, 10, 5],
  pauseKeys: ['Escape', 'KeyP', 'Esc'],
  scalars: { overtakeBonus: [5], fastLapBonus: [10], accidentPenalty: [10], targetFps: [60], lockDuration: [3] },
};

// Parámetros con nombre cuyo valor actual tampoco puede aparecer escrito en el código.
const NAMED_PATHS = [
  'scoring.overtakeBonus', 'scoring.overtakeHoldTime', 'scoring.overtakeMaxPerRival', 'scoring.fastLapBonus',
  'scoring.fastLapMinImprovement', 'scoring.accidentPenalty', 'impact.strongSpeed', 'destruction.lockDuration',
  'respawn.protectionDuration', 'performance.targetFps', 'performance.logicBudgetShare',
  'leaderGap.smoothingTime', 'estimation.smoothingTime', 'estimation.minPace', 'estimation.maxPace',
  'estimation.minRemainingTime', 'timeTrial.sectionCount', 'timeTrial.maxRemainingTime',
  'timeTrial.lowTimeThreshold', 'timeTrial.scoring.sectionPoints', 'timeTrial.scoring.remainingTimeBonus',
  'timeTrial.scoring.accidentPenalty',
];

/** Las formas que no pueden aparecer en el código del juego, con un nombre legible cada una. */
export function forbiddenForms(config = CONFIG) {
  const forms = new Map();
  const add = (name, pattern) => forms.set(pattern.source, { name, pattern });

  // Teclas de pausa: el código de la tecla como texto, o la letra P comparada con `key`.
  const pauseKeys = new Set([...PROPOSALS.pauseKeys, ...config.controls.pause]);
  for (const key of pauseKeys) add(`tecla de pausa «${key}»`, new RegExp(`['"\`]${escapeRegExp(key)}['"\`]`));
  add('tecla de pausa «P» por `key`', /\.key\s*[!=]==?\s*['"`][pP]['"`]/);

  // Tabla de puntos por llegada: cualquier tres puestos seguidos escritos como lista de números.
  for (const table of [PROPOSALS.positionPoints, config.scoring.positionPoints]) {
    for (let i = 0; i + 2 < table.length; i += 1) {
      const run = table.slice(i, i + 3).map((value) => `\\b${escapeRegExp(value)}\\b`).join('\\s*,\\s*');
      add(`tabla de puntos (${table.slice(i, i + 3).join(', ')})`, new RegExp(run));
    }
  }

  // Valores con nombre asignados con su valor: `overtakeBonus: 5`, `const targetFps = 60`…
  const named = new Map();
  const nameValue = (name, value) => named.set(`${name}=${value}`, [name, value]);
  for (const [name, values] of Object.entries(PROPOSALS.scalars)) for (const value of values) nameValue(name, value);
  for (const path of NAMED_PATHS) {
    const value = path.split('.').reduce((section, key) => section[key], config);
    nameValue(path.split('.').at(-1), value);
  }
  for (const [name, value] of named.values()) {
    add(`${name} escrito como ${value}`, new RegExp(`\\b${escapeRegExp(name)}\\s*[:=]\\s*-?${escapeRegExp(value)}(?![\\d.])`));
  }

  // Objetivo de FPS convertido a duración de un fotograma: `1 / 60` o `1000 / 60`.
  for (const fps of new Set([60, config.performance.targetFps])) {
    add(`duración de un fotograma a ${fps} FPS`, new RegExp(`\\b1(?:000)?\\s*/\\s*${fps}\\b`));
  }
  return [...forms.values()];
}

async function sourceFiles(dir) {
  const files = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...await sourceFiles(path));
    else files.push(path);
  }
  return files;
}

test('el detector reconoce cada forma de valor fijo y no marca código correcto', () => {
  const found = (code) => forbiddenForms().filter(({ pattern }) => pattern.test(stripComments(code))).map(({ name }) => name);
  const bad = [
    "if (event.code === 'Escape') pause();",
    'const keys = ["KeyP"];',
    "if (event.key === 'p') pause();",
    'const points = [100, 80, 65, 55, 45];',
    'const table = [55,45,35];',
    'const overtakeBonus = 5;',
    'return { fastLapBonus: 10 };',
    'const accidentPenalty = 10;',
    'const targetFps = 60;',
    'const frame = 1 / 60;',
    'const budget = (1000 / 60) * share;',
    'const lockDuration = 3;',
    'strongSpeed: 20,',
    'protectionDuration: 2,',
    'fastLapMinImprovement: 0.01,',
  ];
  for (const code of bad) assert.ok(found(code).length > 0, `no se detecta: ${code}`);
  const good = [
    "// if (event.code === 'Escape') pause();",
    '/* const points = [100, 80, 65]; */',
    'const keys = config.controls.pause;',
    'const { overtakeBonus } = params;',
    'overtakeBonus: 0,',
    'const bonus = params.overtakeBonus;',
    'const minutes = Math.floor(totalSeconds / 60);',
    'const share = 1 / count;',
    'const speed = params.strongSpeed + extraSpeed;',
    "const label = 'Pausa';",
    'const nine = [10, 5];',
  ];
  for (const code of good) assert.deepEqual(found(code), [], `se marca código correcto: ${code}`);
});

test('ningún valor «propuesta» está escrito en el código de src/ fuera de la configuración', async () => {
  const forms = forbiddenForms();
  const files = (await sourceFiles(SRC_DIR)).filter((path) => extname(path) === '.js' && !path.startsWith(CONFIG_DIR));
  assert.ok(files.length > 30, 'se recorren los ficheros del juego');
  const found = [];
  for (const path of files) {
    const code = stripComments(await readFile(path, 'utf8'));
    for (const { name, pattern } of forms) {
      if (pattern.test(code)) found.push(`${relative(ROOT, path)}: ${name}`);
    }
  }
  assert.deepEqual(found, []);
});

// ---------------------------------------------------------------------------------------------------------
// 3. Los efectos de sonido son sintetizados y no hay assets de terceros.

const ASSET_EXTENSIONS = ['.mp3', '.wav', '.ogg', '.m4a', '.flac', '.aac', '.opus', '.png', '.jpg', '.jpeg', '.gif',
  '.webp', '.svg', '.ico', '.glb', '.gltf', '.obj', '.fbx', '.mtl', '.woff', '.woff2', '.ttf', '.otf', '.hdr', '.exr'];

test('src/ solo tiene código: ni sonidos, ni imágenes, ni modelos, ni tipografías de terceros', async () => {
  const files = await sourceFiles(SRC_DIR);
  const allowed = new Set(['.js', '.html', '.css']);
  const extra = files.filter((path) => !allowed.has(extname(path))).map((path) => relative(ROOT, path));
  assert.deepEqual(extra, [], 'ficheros que no son código');
  assert.deepEqual(files.filter((path) => ASSET_EXTENSIONS.includes(extname(path).toLowerCase())), []);
});

test('el código no carga ficheros de sonido, imagen, modelo ni tipografía', async () => {
  const forbidden = [
    { name: 'elemento o constructor de audio', pattern: /\bnew Audio\s*\(|<audio\b|\bHTMLAudioElement\b/ },
    { name: 'decodificación de ficheros de sonido', pattern: /\bdecodeAudioData\b|\bcreateMediaElementSource\b/ },
    { name: 'cargador de Three.js', pattern: /\b(?:TextureLoader|GLTFLoader|OBJLoader|FBXLoader|AudioLoader|FontLoader)\b/ },
    { name: 'fichero de recurso por extensión', pattern: new RegExp(`['"\`][^'"\`\\s]*(?:${ASSET_EXTENSIONS.map(escapeRegExp).join('|')})['"\`]`, 'i') },
    { name: 'recurso en la hoja de estilos', pattern: /@font-face|\burl\s*\(/ },
    // La hoja de estilos propia es lo único que enlaza la página.
    { name: 'recurso en la página', pattern: /<(?:img|video|source|audio)\b|<link\b(?![^>]*rel="stylesheet")/i },
  ];
  const found = [];
  for (const path of await sourceFiles(SRC_DIR)) {
    const code = extname(path) === '.js' ? stripComments(await readFile(path, 'utf8')) : await readFile(path, 'utf8');
    for (const { name, pattern } of forbidden) {
      if (pattern.test(code)) found.push(`${relative(ROOT, path)}: ${name}`);
    }
  }
  assert.deepEqual(found, []);
});

test('el sonido se sintetiza: osciladores y un ruido generado en memoria', async () => {
  const audio = await readFile(join(SRC_DIR, 'audio', 'gameAudio.js'), 'utf8');
  assert.match(audio, /createOscillator\s*\(/);
  assert.match(audio, /createBuffer\s*\(/);
  assert.doesNotMatch(audio, /decodeAudioData/);
});

test('las únicas dependencias son Three.js y Vite, ambas con licencia MIT documentada', async () => {
  const pkg = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8'));
  assert.deepEqual(Object.keys(pkg.dependencies), ['three']);
  assert.deepEqual(Object.keys(pkg.devDependencies), ['vite']);
  const doc = await readFile(ARCHITECTURE, 'utf8');
  const section = doc.split(/^## /m).find((part) => part.startsWith('Licencias y assets'));
  assert.ok(section, 'ARQUITECTURA.md debe tener la sección «Licencias y assets»');
  assert.match(section, /Three\.js[^\n]*MIT/);
  assert.match(section, /Vite[^\n]*MIT/);
  assert.match(section, /sintetiza/i);
});

test('la revisión de assets y licencias de E9 (RNF-11) nombra todo el contenido visible y las licencias instaladas son MIT', async () => {
  const doc = await readFile(ARCHITECTURE, 'utf8');
  const section = doc.split(/^## /m).find((part) => part.startsWith('Licencias y assets'));
  const review = section.split(/^\*\*/m).find((part) => part.startsWith('Revisión de assets y licencias de E9'));
  assert.ok(review, '«Licencias y assets» debe tener la «Revisión de assets y licencias de E9»');
  // Cada nombre que ve el jugador está revisado: uno nuevo obliga a revisarlo y anotarlo.
  const names = [
    CONFIG.ui.menu.title,
    ...CONFIG.cars.models.map((model) => model.name),
    ...CONFIG.race.aiDrivers.map((driver) => driver.name),
    ...CONFIG.tracks.circuits.map((circuit) => circuit.name),
    ...CONFIG.timeTrial.routes.map((route) => route.name),
    ...Object.keys(CONFIG.render.style.landscapes.themes),
  ];
  for (const name of names) assert.ok(review.includes(name), `la revisión no nombra «${name}»`);
  for (const kind of ['Modelos', 'Texturas', 'Tipografías', 'Sonidos', 'Música', 'Trazados', 'Nombres', 'Dependencias']) {
    assert.match(review, new RegExp(`\\| ${kind}`), `la revisión no tiene la fila «${kind}»`);
  }
  for (const dependency of ['three', 'vite']) {
    const installed = JSON.parse(await readFile(join(ROOT, 'node_modules', dependency, 'package.json'), 'utf8'));
    assert.equal(installed.license, 'MIT', dependency);
  }
});

// ---------------------------------------------------------------------------------------------------------
// 4. La documentación describe cada valor con su valor actual.

/** Las filas de la tabla de «Valores por calibrar» de ARQUITECTURA.md, como listas de celdas. */
async function calibrationRows() {
  const doc = await readFile(ARCHITECTURE, 'utf8');
  const section = doc.split(/^## /m).find((part) => part.startsWith('Valores por calibrar'));
  assert.ok(section, 'ARQUITECTURA.md debe tener la sección «Valores por calibrar»');
  return section
    .split('\n')
    .filter((line) => line.startsWith('|'))
    .map((line) => line.split('|').slice(1, -1).map((cell) => cell.trim()))
    .filter((cells) => cells.length >= 5 && !/^-+$/.test(cells[0]) && cells[0] !== 'Valor');
}

test('la tabla de ARQUITECTURA.md tiene cada valor por calibrar, su ruta, valor actual, estado y efecto', async () => {
  const rows = await calibrationRows();
  const byPath = new Map();
  for (const [name, where, current, proposal, effect] of rows) {
    const path = where.replaceAll('`', '');
    assert.ok(name && where && current && proposal && effect, `fila incompleta: ${name}`);
    assert.match(proposal, /^(Sí|No)$/, `«¿Propuesta?» debe empezar por Sí o No: ${name}`);
    assert.ok(effect.length > 20, `el efecto de ${name} debe explicar qué cambia en el juego`);
    byPath.set(path, current);
  }
  for (const path of REQUIRED_PATHS) assert.ok(byPath.has(path), `falta en la tabla: ${path}`);
  for (const path of byPath.keys()) assert.notEqual(valueAt(path), undefined, `la tabla cita una ruta que no existe: ${path}`);
});

test('el valor actual de la tabla coincide con la configuración', async () => {
  for (const [name, where, current] of await calibrationRows()) {
    const path = where.replaceAll('`', '');
    const value = valueAt(path);
    const text = current.replaceAll('`', '');
    if (Array.isArray(value) && value.every((item) => typeof item === 'object')) {
      for (const item of value) assert.ok(text.includes(item.name), `${name}: falta «${item.name}»`);
    } else if (Array.isArray(value)) {
      assert.ok(text.includes(value.join(', ')), `${name}: ${text} no es ${value.join(', ')}`);
    } else if (value !== null && typeof value === 'object') {
      for (const [key, item] of Object.entries(value)) assert.ok(text.includes(`${key}: ${item}`), `${name}: falta ${key}: ${item}`);
    } else {
      assert.ok(text.split(/[\s,;]+/).includes(String(value)), `${name}: ${text} no es ${value}`);
    }
  }
});

test('ARQUITECTURA.md describe la estimación de resultados con su desempate y las reglas antiabuso', async () => {
  const doc = await readFile(ARCHITECTURE, 'utf8');
  const estimation = doc.split(/^## /m).find((part) => part.startsWith('Estimación de resultados'));
  assert.ok(estimation, 'falta la sección «Estimación de resultados»');
  for (const term of ['ritmo', 'smoothingTime', 'minPace', 'maxPace', 'minRemainingTime', 'desempate', 'gridIndex', 'estimado', 'provisional']) {
    assert.ok(estimation.includes(term), `la estimación no explica «${term}»`);
  }
  const scoring = doc.split(/^## /m).find((part) => part.startsWith('Puntuación y reglas antiabuso'));
  assert.ok(scoring, 'falta la sección «Puntuación y reglas antiabuso»');
  for (const term of ['overtakeHoldTime', 'overtakeMaxPerRival', 'fastLapMinImprovement', 'primera vuelta', 'checkpoint']) {
    assert.ok(scoring.includes(term), `la puntuación no explica «${term}»`);
  }
});
