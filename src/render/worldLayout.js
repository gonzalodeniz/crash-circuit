// Disposición del mundo arcade soleado y costero (E9, RF-074) como datos: dónde hay tierra, playa y mar, dónde va la
// decoración (palmeras y arbustos en los circuitos y, en las rutas, la del paisaje de cada tramo, RF-077, con
// `routeLandscape.js`) y hacia dónde está el sol. No importa Three.js ni el DOM, así que se prueba sin
// navegador; `arcadeWorld.js` lo dibuja. Es solo decoración: la lógica de la competición no lo conoce, así que no
// cambia trazados, colisiones ni dificultad (los obstáculos con colisión siguen siendo los de `logic/scenery.js`).
import { computeChaseCamera } from '../logic/chaseCamera.js';
import { createSeededRandom } from '../logic/random.js';
import { isOpenTrack, pointAtDistance, rightOf } from '../logic/track.js';
import { createLandscapeField, routeLandscapeIds } from './routeLandscape.js';

/** Rectángulo `{minX, maxX, minZ, maxZ}` ampliado `margin` metros por cada lado. */
export function expandRect({ minX, maxX, minZ, maxZ }, margin) {
  return { minX: minX - margin, maxX: maxX + margin, minZ: minZ - margin, maxZ: maxZ + margin };
}

/** Distancia de un punto a un rectángulo: cero dentro. */
export function distanceOutsideRect({ minX, maxX, minZ, maxZ }, x, z) {
  const dx = Math.max(minX - x, 0, x - maxX);
  const dz = Math.max(minZ - z, 0, z - maxZ);
  return Math.hypot(dx, dz);
}

/** Distancia de un punto al borde del rectángulo (el muro exterior), esté dentro o fuera. */
function distanceToRectEdge(rect, x, z) {
  const outside = distanceOutsideRect(rect, x, z);
  if (outside > 0) return outside;
  return Math.min(x - rect.minX, rect.maxX - x, z - rect.minZ, rect.maxZ - z);
}

/** Caja de la línea central. */
function centerlineBox(track) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const { x, z } of track.points) {
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minZ = Math.min(minZ, z);
    maxZ = Math.max(maxZ, z);
  }
  return { minX, maxX, minZ, maxZ };
}

/** Rectángulo que cubre los dos rectángulos. */
function unionRect(a, b) {
  return {
    minX: Math.min(a.minX, b.minX),
    maxX: Math.max(a.maxX, b.maxX),
    minZ: Math.min(a.minZ, b.minZ),
    maxZ: Math.max(a.maxZ, b.maxZ),
  };
}

/** Distancia a la línea central a partir de la cual el terreno ya está del todo bajo el mar. */
function shoreLimit(coast) {
  return coast.landReach + coast.slopeWidth + coast.cellSize;
}

/**
 * Distancia a la costa de un punto: negativa o cero en tierra firme (cuanto más negativa, más lejos del mar) y
 * positiva desde la orilla hacia el mar. Hay tierra hasta `coast.landReach` metros de la línea central y, en un
 * circuito, también en todo el recinto del muro exterior ampliado `coast.boundsMargin` metros, de modo que todo lo que
 * se puede recorrer en un circuito es tierra. En una ruta, el recinto es mucho mayor que lo que se ve entre la
 * niebla, así que la tierra solo acompaña a la carretera y el mar queda a la vista a los dos lados.
 * @param {object} track trazado (`buildTrack` o `buildRoute`)
 * @param {{bounds: object}} scenery escenario (`buildScenery`)
 * @param {object} coast `render.style.coast`
 * @returns {(x: number, z: number) => number}
 */
export function createShoreField(track, scenery, coast, roadDistance = createRoadDistance(track, shoreLimit(coast))) {
  const island = isOpenTrack(track) ? null : expandRect(scenery.bounds, coast.boundsMargin);
  return (x, z) => {
    const fromRoad = roadDistance(x, z) - coast.landReach;
    return island ? Math.min(fromRoad, distanceOutsideRect(island, x, z)) : fromRoad;
  };
}

/** Lado (m) de las celdas del índice de tramos de `createRoadDistance`. */
const ROAD_INDEX_CELL = 40;

/** Clave numérica de una celda (i, j) del índice. */
const cellKey = (i, j) => (i + 32768) * 65536 + (j + 32768);

/**
 * Punto más cercano de la línea central a un punto, igual que `nearestOnCenterline(track, x, z)` mientras no pase de
 * `limit` metros, pero con un índice de los tramos por celdas: el terreno y la decoración lo piden miles de veces por
 * circuito o ruta. Da `{distance, along}`: la distancia a la línea central y a cuántos metros del principio del
 * trazado está ese punto. Más lejos de `limit`, la distancia es `limit` o más y `along` puede ser `NaN`.
 * @param {object} track trazado
 * @param {number} limit distancia a partir de la cual basta saber que se está lejos
 * @returns {(x: number, z: number) => {distance: number, along: number}}
 */
export function createRoadLocator(track, limit) {
  const { points, starts } = track;
  const segments = isOpenTrack(track) ? points.length - 1 : points.length;
  const cells = new Map();
  for (let s = 0; s < segments; s++) {
    const a = points[s];
    const b = points[(s + 1) % points.length];
    for (let i = Math.floor(Math.min(a.x, b.x) / ROAD_INDEX_CELL); i <= Math.floor(Math.max(a.x, b.x) / ROAD_INDEX_CELL); i++) {
      for (let j = Math.floor(Math.min(a.z, b.z) / ROAD_INDEX_CELL); j <= Math.floor(Math.max(a.z, b.z) / ROAD_INDEX_CELL); j++) {
        const k = cellKey(i, j);
        if (!cells.has(k)) cells.set(k, []);
        cells.get(k).push(s);
      }
    }
  }
  // Un tramo de una celda del anillo `ring` queda al menos a (ring - 1) celdas del punto.
  const maxRing = Math.ceil(limit / ROAD_INDEX_CELL) + 1;
  return (x, z) => {
    const ci = Math.floor(x / ROAD_INDEX_CELL);
    const cj = Math.floor(z / ROAD_INDEX_CELL);
    let best = Infinity;
    let along = NaN;
    for (let ring = 0; ring <= maxRing; ring++) {
      if (best <= (ring - 1) * ROAD_INDEX_CELL) return { distance: best, along };
      for (let i = ci - ring; i <= ci + ring; i++) {
        const edge = i === ci - ring || i === ci + ring;
        for (let j = cj - ring; j <= cj + ring; j += edge ? 1 : 2 * ring) {
          const found = cells.get(cellKey(i, j));
          if (!found) continue;
          for (const s of found) {
            const a = points[s];
            const b = points[(s + 1) % points.length];
            const t = segmentParameter(x, z, a, b);
            const distance = Math.hypot(x - (a.x + (b.x - a.x) * t), z - (a.z + (b.z - a.z) * t));
            if (distance < best) {
              best = distance;
              along = starts[s] + t * Math.hypot(b.x - a.x, b.z - a.z);
            }
          }
        }
      }
    }
    return { distance: Math.min(best, maxRing * ROAD_INDEX_CELL), along };
  };
}

/**
 * Distancia de un punto a la línea central, igual que `nearestOnCenterline(track, x, z).distance` mientras no pase de
 * `limit` metros (más lejos, da `limit` o más). Véase `createRoadLocator`.
 * @returns {(x: number, z: number) => number}
 */
export function createRoadDistance(track, limit) {
  const locate = createRoadLocator(track, limit);
  return (x, z) => locate(x, z).distance;
}

/** Distancia a la costa a partir de la cual la orilla queda bajo el agua. */
export function waterlineDistance(coast, groundLevel) {
  return (coast.slopeWidth * (groundLevel - coast.seaLevel)) / coast.shoreDrop;
}

/**
 * Altura del terreno a una distancia `shore` de la costa: llano en tierra firme (`groundLevel`) y, desde la orilla,
 * bajando `coast.shoreDrop` metros en `coast.slopeWidth` metros, hasta quedar bajo el mar.
 */
export function terrainHeight(shore, coast, groundLevel) {
  if (shore <= 0) return groundLevel;
  return groundLevel - coast.shoreDrop * Math.min(shore / coast.slopeWidth, 1);
}

/** Zona del terreno a una distancia `shore` de la costa: hierba, arena seca (playa) o fondo bajo el agua. */
export function terrainZone(shore, coast, groundLevel) {
  if (shore <= -coast.sandWidth) return 'grass';
  if (shore < waterlineDistance(coast, groundLevel)) return 'sand';
  return 'seabed';
}

/**
 * Rejilla del terreno: cubre la tierra y la orilla con `coast.cellSize` metros de celda; más allá, solo hay mar.
 * @returns {{minX: number, minZ: number, cellSize: number, columns: number, rows: number, shore: Float32Array,
 *   along: Float32Array|null}} `columns` × `rows` vértices, fila a fila (Z) y columna a columna (X), con su distancia a
 *   la costa y, en una ruta, a cuántos metros de su principio está el punto más cercano de la carretera (para el
 *   paisaje de cada tramo; `NaN` lejos de ella, donde ya solo hay mar)
 */
export function buildTerrainGrid(track, scenery, coast) {
  const locate = createRoadLocator(track, shoreLimit(coast));
  const field = createShoreField(track, scenery, coast, (x, z) => locate(x, z).distance);
  const open = isOpenTrack(track);
  const edge = coast.slopeWidth + 2 * coast.cellSize; // la orilla ya ha bajado del todo antes del borde
  let extent = expandRect(centerlineBox(track), coast.landReach + edge);
  if (!open) extent = unionRect(extent, expandRect(scenery.bounds, coast.boundsMargin + edge));
  const { cellSize } = coast;
  const columns = Math.ceil((extent.maxX - extent.minX) / cellSize) + 1;
  const rows = Math.ceil((extent.maxZ - extent.minZ) / cellSize) + 1;
  const shore = new Float32Array(columns * rows);
  const along = open ? new Float32Array(columns * rows) : null;
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const x = extent.minX + column * cellSize;
      const z = extent.minZ + row * cellSize;
      shore[row * columns + column] = field(x, z);
      if (along) along[row * columns + column] = locate(x, z).along;
    }
  }
  return { minX: extent.minX, minZ: extent.minZ, cellSize, columns, rows, shore, along };
}

/**
 * Dirección (vector unitario) hacia un punto del cielo con un rumbo y una altura: el rumbo con la convención de
 * `heading` (0 mira a +Z) y la altura en radianes sobre el horizonte.
 */
export function skyDirection(azimuth, elevation) {
  return {
    x: Math.sin(azimuth) * Math.cos(elevation),
    y: Math.sin(elevation),
    z: Math.cos(azimuth) * Math.cos(elevation),
  };
}

/**
 * Mezcla del degradado del cielo en un punto de la cúpula con altura relativa `height` (-1 abajo, 1 arriba): 0 es el
 * color del horizonte (también por debajo de él) y 1, el del cenit.
 */
export function skyBlend(height, exponent) {
  return height <= 0 ? 0 : Math.min(height, 1) ** exponent;
}

// --- Vegetación -----------------------------------------------------------------------------------------------

/** Si el círculo (x, z, r) toca el triángulo (a, b, c) del plano XZ. */
function circleTouchesTriangle(x, z, r, a, b, c) {
  const side = (p, q) => (q.x - p.x) * (z - p.z) - (q.z - p.z) * (x - p.x);
  const s1 = side(a, b);
  const s2 = side(b, c);
  const s3 = side(c, a);
  if ((s1 >= 0 && s2 >= 0 && s3 >= 0) || (s1 <= 0 && s2 <= 0 && s3 <= 0)) return true;
  return distanceToSegment(x, z, a, b) < r || distanceToSegment(x, z, b, c) < r || distanceToSegment(x, z, c, a) < r;
}

/** Fracción (de 0 en `a` a 1 en `b`) del punto del segmento ab más cercano a (x, z). */
function segmentParameter(x, z, a, b) {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const lengthSquared = dx * dx + dz * dz;
  return lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / lengthSquared));
}

/** Distancia del punto (x, z) al segmento ab. */
export function distanceToSegment(x, z, a, b) {
  const t = segmentParameter(x, z, a, b);
  return Math.hypot(x - (a.x + (b.x - a.x) * t), z - (a.z + (b.z - a.z) * t));
}

/**
 * Recorre lo que la cámara de seguimiento ve de la calzada: con el coche cada `sight.step` metros del trazado, en
 * cada desplazamiento lateral de `sight.lanes`, la calzada de los `sight.distance` metros siguientes en secciones
 * cada `sight.targetStep` metros. Llama a `visit(a, b, c)` con triángulos que, juntos, cubren la cámara, la calzada
 * vista y todo lo que hay entre ellas (en el plano XZ).
 */
function forEachSightTriangle(track, chaseCamera, sight, visit) {
  const half = track.width / 2;
  const open = isOpenTrack(track);
  const edgesAt = (distance) => {
    const point = pointAtDistance(track, distance);
    const right = rightOf(point.heading);
    return [
      { x: point.x - right.x * half, z: point.z - right.z * half },
      { x: point.x + right.x * half, z: point.z + right.z * half },
    ];
  };
  for (let along = 0; along < track.length; along += sight.step) {
    const sections = [];
    for (let ahead = 0; ahead <= sight.distance; ahead += sight.targetStep) {
      if (open && along + ahead > track.length) break;
      sections.push(edgesAt(along + ahead));
    }
    const pose = pointAtDistance(track, along);
    const right = rightOf(pose.heading);
    for (const lane of sight.lanes) {
      const car = { x: pose.x + right.x * half * lane, z: pose.z + right.z * half * lane, heading: pose.heading };
      const [cx, , cz] = computeChaseCamera(car, chaseCamera).position;
      const camera = { x: cx, z: cz };
      const [firstLeft, firstRight] = sections[0];
      visit(camera, firstLeft, firstRight);
      for (let k = 0; k + 1 < sections.length; k++) {
        const [l0, r0] = sections[k];
        const [l1, r1] = sections[k + 1];
        visit(camera, l0, l1);
        visit(camera, r0, r1);
        visit(camera, l1, r1);
        visit(l0, r0, l1);
        visit(r0, r1, l1);
      }
    }
  }
}

/**
 * Radio (m) que ocupa en el suelo, visto desde arriba, una planta de la clase indicada sin escalar: el de la copa de
 * una palmera, desplazada por la inclinación del tronco, o el de un arbusto.
 */
export function plantRadius(kind, vegetation) {
  const { palm, bush } = vegetation;
  return kind === 'palm' ? palm.leafLength + palm.trunkHeight * Math.sin(palm.lean) : bush.radius;
}

/**
 * Radio (m) que ocupa en el suelo, visto desde arriba, una pieza de decoración sin escalar: palmeras y arbustos
 * (`plantRadius`), pinos y cipreses (su copa), casas (la mitad de la diagonal del tejado) y peñas.
 * @param {string} kind `palm`, `bush`, `pine`, `cypress`, `house` o `crag`
 * @param {object} style `render.style`
 */
export function decorRadius(kind, style) {
  const { pine, cypress, house, crag } = style.landscapes.shapes;
  switch (kind) {
    case 'palm':
    case 'bush':
      return plantRadius(kind, style.vegetation);
    case 'pine':
      return Math.max(pine.crownRadius, pine.trunkRadius);
    case 'cypress':
      return cypress.radius;
    case 'house':
      return Math.hypot(house.width / 2 + house.roofOverhang, house.depth / 2 + house.roofOverhang);
    case 'crag':
      return crag.radius;
    default:
      throw new Error(`Decoración desconocida: ${kind}`);
  }
}

/**
 * Qué decoración toca en cada punto: en un circuito, palmeras y arbustos mezclados (`vegetation.palmShare`) con la
 * densidad de `vegetation`; en una ruta, la del paisaje de su tramo (`routeLandscape.js`), que en una transición
 * entre dos tramos es la de uno u otro según lo avanzada que esté. `roll` es un número al azar en [0, 1).
 * @returns {{maxDensity: number, at: (along: number, roll: number) => {kind: string, density: number, landscape?: string}}}
 */
function decorationChooser(track, style) {
  const { vegetation, landscapes } = style;
  if (!isOpenTrack(track)) {
    return {
      maxDensity: vegetation.density,
      at: (along, roll) => ({ kind: roll < vegetation.palmShare ? 'palm' : 'bush', density: vegetation.density }),
    };
  }
  const field = createLandscapeField(track, landscapes);
  const ids = routeLandscapeIds(track, landscapes);
  return {
    maxDensity: Math.max(...ids.map((id) => landscapes.themes[id].density)),
    at(along, roll) {
      const { from, to, blend } = field(along);
      const landscape = roll < blend ? to : from;
      const { decoration, density } = landscapes.themes[landscape];
      return { kind: decoration, density, landscape };
    },
  };
}

/**
 * Coloca la decoración de un circuito o una ruta: palmeras y arbustos en los circuitos y, en las rutas, la del paisaje
 * de cada tramo (`style.landscapes`). Siempre da lo mismo para el mismo trazado (`vegetation.seed`). Ninguna pieza
 * pisa la calzada, toca un obstáculo, sale de la tierra firme ni tapa la calzada a la cámara de seguimiento; en un
 * circuito, todas quedan por fuera del muro exterior, donde no llega ningún coche.
 * @param {object} track trazado (`buildTrack` o `buildRoute`)
 * @param {{bounds: object, obstacles: ReadonlyArray<{x: number, z: number, radius: number}>}} scenery escenario
 * @param {object} style `render.style`
 * @param {object} chaseCamera `render.chaseCamera`
 * @returns {Array<{kind: string, x: number, z: number, scale: number, turn: number, landscape?: string}>} en una
 *   ruta, `landscape` es el paisaje al que pertenece cada pieza (sus colores)
 */
export function placeVegetation(track, scenery, style, chaseCamera) {
  const { vegetation, coast } = style;
  const random = createSeededRandom(vegetation.seed);
  const locate = createRoadLocator(track, Math.max(shoreLimit(coast), vegetation.maxRoadDistance + vegetation.spacing));
  const field = createShoreField(track, scenery, coast, (x, z) => locate(x, z).distance);
  const chooser = decorationChooser(track, style);
  const open = isOpenTrack(track);
  let extent = expandRect(centerlineBox(track), vegetation.maxRoadDistance);
  if (!open) extent = unionRect(extent, expandRect(scenery.bounds, coast.boundsMargin));
  const { spacing } = vegetation;
  const roadReach = track.width / 2 + vegetation.roadClearance;
  const faceRoad = style.landscapes.shapes.house.faceRoad;

  const candidates = [];
  for (let z0 = extent.minZ; z0 < extent.maxZ; z0 += spacing) {
    for (let x0 = extent.minX; x0 < extent.maxX; x0 += spacing) {
      // Siempre los mismos números por celda, para que una pieza descartada no cambie las demás.
      const x = x0 + random() * spacing;
      const z = z0 + random() * spacing;
      const keepRoll = random();
      const kindRoll = random();
      const scale = vegetation.scale.min + random() * (vegetation.scale.max - vegetation.scale.min);
      const turnRoll = random();
      if (keepRoll >= chooser.maxDensity) continue;
      const spot = locate(x, z);
      const { kind, density, landscape } = chooser.at(spot.along, kindRoll);
      if (keepRoll >= density) continue;
      const radius = decorRadius(kind, style) * scale;
      if (open ? distanceToRectEdge(scenery.bounds, x, z) < vegetation.wallGap + radius
        : distanceOutsideRect(scenery.bounds, x, z) < vegetation.boundsClearance + radius) continue;
      if (spot.distance < roadReach + radius || (open && spot.distance > vegetation.maxRoadDistance)) continue;
      if (field(x, z) > -vegetation.shoreClearance - radius) continue;
      const nearObstacle = scenery.obstacles.some(
        (obstacle) => Math.hypot(obstacle.x - x, obstacle.z - z) < obstacle.radius + radius + vegetation.obstacleClearance,
      );
      if (nearObstacle) continue;
      // Las casas miran a la carretera (girando un número entero de cuartos de vuelta); lo demás, al azar.
      const turn = kind === 'house' && faceRoad
        ? pointAtDistance(track, spot.along).heading + Math.floor(turnRoll * 4) * (Math.PI / 2)
        : turnRoll * 2 * Math.PI;
      candidates.push({ kind, x, z, scale, turn, radius, ...(landscape ? { landscape } : {}) });
    }
  }

  // Descarta lo que tapa la calzada a la cámara, con un índice espacial de las candidatas.
  const { sight } = vegetation;
  const cell = spacing;
  const buckets = new Map();
  let widest = 0;
  candidates.forEach((plant, index) => {
    const k = cellKey(Math.floor(plant.x / cell), Math.floor(plant.z / cell));
    if (!buckets.has(k)) buckets.set(k, []);
    buckets.get(k).push(index);
    widest = Math.max(widest, plant.radius);
  });
  const blocked = new Uint8Array(candidates.length);
  const reach = widest + sight.margin;
  forEachSightTriangle(track, chaseCamera, sight, (a, b, c) => {
    const i0 = Math.floor((Math.min(a.x, b.x, c.x) - reach) / cell);
    const i1 = Math.floor((Math.max(a.x, b.x, c.x) + reach) / cell);
    const j0 = Math.floor((Math.min(a.z, b.z, c.z) - reach) / cell);
    const j1 = Math.floor((Math.max(a.z, b.z, c.z) + reach) / cell);
    for (let i = i0; i <= i1; i++) {
      for (let j = j0; j <= j1; j++) {
        for (const index of buckets.get(cellKey(i, j)) ?? []) {
          if (blocked[index]) continue;
          const plant = candidates[index];
          if (circleTouchesTriangle(plant.x, plant.z, plant.radius + sight.margin, a, b, c)) blocked[index] = 1;
        }
      }
    }
  });
  return candidates
    .filter((_, index) => !blocked[index])
    .map(({ radius, ...piece }) => piece);
}
