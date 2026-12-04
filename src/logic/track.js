// Trazado del circuito como dato de lógica pura: no importa Three.js ni el DOM (RNF-05).
// Convenciones: plano XZ con Y hacia arriba. `heading` (rumbo) es el ángulo tal que el
// sentido de avance es (sin heading, cos heading), igual que `rotation.y` en Three.js.
// El sentido de la carrera es el de índices crecientes de la línea central.
// Hay dos clases de trazado: el circuito cerrado (`buildTrack`, `closed: true`), cuya línea central enlaza el
// último punto con el primero, y la ruta abierta de contrarreloj (`buildRoute`, `closed: false`, RF-062), que va
// de la salida a la meta sin volver. Las funciones de consulta valen para los dos: en una ruta las distancias no
// dan la vuelta, sino que se quedan entre el principio y el final.

/** Vector unitario de avance para un rumbo. */
export function forwardOf(heading) {
  return { x: Math.sin(heading), z: Math.cos(heading) };
}

/** Vector unitario hacia la derecha del piloto (Y hacia arriba) para un rumbo. */
export function rightOf(heading) {
  return { x: -Math.cos(heading), z: Math.sin(heading) };
}

/** Indica si el trazado es una ruta abierta (de contrarreloj) en lugar de un circuito cerrado. */
export function isOpenTrack(track) {
  return track.closed === false;
}

/**
 * Número de tramos de una ruta de contrarreloj (RF-063): sus checkpoints la dividen, y la meta cierra el último.
 * @param {{checkpoints: Array<object>}} route ruta de `buildRoute`
 */
export function routeSectionCount(route) {
  return route.checkpoints.length + 1;
}

/** Número de tramos de la línea central: en un circuito, uno por punto (el último cierra); en una ruta, uno menos. */
function segmentCount(track) {
  return isOpenTrack(track) ? track.points.length - 1 : track.points.length;
}

// Catmull-Rom uniforme cerrada: devuelve `samplesPerSegment` puntos por cada tramo entre
// puntos de control. El último tramo enlaza con el primero, sin duplicar el punto inicial.
function sampleClosedCatmullRom(controlPoints, samplesPerSegment) {
  const count = controlPoints.length;
  const points = [];
  for (let i = 0; i < count; i++) {
    const p0 = controlPoints[(i - 1 + count) % count];
    const p1 = controlPoints[i];
    const p2 = controlPoints[(i + 1) % count];
    const p3 = controlPoints[(i + 2) % count];
    for (let step = 0; step < samplesPerSegment; step++) {
      const t = step / samplesPerSegment;
      const t2 = t * t;
      const t3 = t2 * t;
      const blend = (a, b, c, d) =>
        0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      points.push({ x: blend(p0[0], p1[0], p2[0], p3[0]), z: blend(p0[1], p1[1], p2[1], p3[1]) });
    }
  }
  return points;
}

// Catmull-Rom uniforme abierta: `samplesPerSegment` puntos por tramo entre puntos de control y, al final, el
// último punto de control. En los extremos se repite el punto de control, así la curva empieza y acaba en ellos.
function sampleOpenCatmullRom(controlPoints, samplesPerSegment) {
  const count = controlPoints.length;
  const points = [];
  for (let i = 0; i < count - 1; i++) {
    const p0 = controlPoints[Math.max(i - 1, 0)];
    const p1 = controlPoints[i];
    const p2 = controlPoints[i + 1];
    const p3 = controlPoints[Math.min(i + 2, count - 1)];
    for (let step = 0; step < samplesPerSegment; step++) {
      const t = step / samplesPerSegment;
      const t2 = t * t;
      const t3 = t2 * t;
      const blend = (a, b, c, d) =>
        0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      points.push({ x: blend(p0[0], p1[0], p2[0], p3[0]), z: blend(p0[1], p1[1], p2[1], p3[1]) });
    }
  }
  const last = controlPoints[count - 1];
  points.push({ x: last[0], z: last[1] });
  return points;
}

/**
 * Distancias acumuladas (`starts[i]`, al llegar al punto i), rumbos (`headings[i]`, el del tramo i -> i+1) y
 * longitud de una línea central. En una ruta abierta el último punto no tiene tramo propio y repite el rumbo
 * del anterior.
 */
function measureCenterline(points, closed) {
  const count = points.length;
  const starts = [];
  const headings = [];
  let length = 0;
  for (let i = 0; i < count; i++) {
    starts.push(length);
    if (!closed && i === count - 1) {
      headings.push(headings[i - 1]);
      break;
    }
    const a = points[i];
    const b = points[(i + 1) % count];
    headings.push(Math.atan2(b.x - a.x, b.z - a.z));
    length += Math.hypot(b.x - a.x, b.z - a.z);
  }
  return { starts, headings, length };
}

/**
 * Construye el trazado a partir de su definición (un circuito de `tracks.circuits` de CONFIG, con los
 * valores de `tracks.common`; véase `requireTrackDefinition`).
 * La línea central es un polígono cerrado: el tramo del último punto al primero existe
 * y es uno más. La meta está en el punto 0 y su rumbo es el del primer tramo.
 */
export function buildTrack(definition) {
  const { id, name, width, controlPoints, samplesPerSegment, checkpointCount, checkpointMargin } = definition;
  if (controlPoints.length < 3) throw new Error('Un circuito cerrado necesita al menos 3 puntos de control');
  if (!(checkpointCount >= 1)) throw new Error('Un circuito necesita al menos 1 checkpoint (RF-022)');
  const points = sampleClosedCatmullRom(controlPoints, samplesPerSegment);
  const { starts, headings, length } = measureCenterline(points, true);

  const finish = { x: points[0].x, z: points[0].z, heading: headings[0] };
  const track = { id, name, width, closed: true, points, starts, headings, length, finish };

  // Puertas de cruce: la meta (distancia 0) y los checkpoints invisibles, en el orden de la carrera.
  // Todas cruzan la calzada en perpendicular a la línea central y sobresalen `checkpointMargin`.
  const halfWidth = width / 2 + checkpointMargin;
  track.finish = { ...finish, distance: 0, halfWidth };
  track.checkpoints = Array.from({ length: checkpointCount }, (_, i) => {
    const distance = (length * (i + 1)) / (checkpointCount + 1);
    return { index: i, distance, ...pointAtDistance(track, distance), halfWidth };
  });
  track.checkpoints.forEach(Object.freeze);
  Object.freeze(track.checkpoints);
  Object.freeze(track.finish);
  return Object.freeze(track);
}

/**
 * Construye una ruta abierta de contrarreloj (RF-062, RF-063) a partir de su definición (una ruta de
 * `timeTrial.routes` de CONFIG, con los valores de `timeTrial.common`; véase `requireRouteDefinition`).
 * La línea central va del primer punto de control al último sin cerrarse. El coche sale a `startDistance`
 * metros del principio (`route.start`, con el rumbo de la ruta) y la meta (`route.finish`) está a
 * `finishRunoff` metros del final, para que quede carretera después de cruzarla. Entre la salida y la meta hay
 * `sectionCount` tramos del mismo largo, separados por `sectionCount - 1` checkpoints visibles
 * (`route.checkpoints`): la meta cierra el último tramo. Las puertas tienen la misma forma que las de un circuito.
 */
export function buildRoute(definition) {
  const {
    id, name, width, controlPoints, samplesPerSegment, sectionCount, checkpointMargin, startDistance, finishRunoff,
  } = definition;
  if (controlPoints.length < 2) throw new Error('Una ruta necesita al menos 2 puntos de control');
  if (!(sectionCount >= 1)) throw new Error('Una ruta necesita al menos 1 tramo (RF-063)');
  const points = sampleOpenCatmullRom(controlPoints, samplesPerSegment);
  const { starts, headings, length } = measureCenterline(points, false);
  const finishDistance = length - finishRunoff;
  if (!(startDistance >= 0 && finishDistance > startDistance)) throw new Error(`Ruta demasiado corta: ${id}`);

  const track = { id, name, width, closed: false, points, starts, headings, length };
  const halfWidth = width / 2 + checkpointMargin;
  const gateAt = (distance) => ({ distance, ...pointAtDistance(track, distance), halfWidth });
  const sectionLength = (finishDistance - startDistance) / sectionCount;
  track.start = Object.freeze({ distance: startDistance, ...pointAtDistance(track, startDistance) });
  track.finish = Object.freeze(gateAt(finishDistance));
  track.checkpoints = Object.freeze(
    Array.from({ length: sectionCount - 1 }, (_, i) => Object.freeze({ index: i, ...gateAt(startDistance + sectionLength * (i + 1)) })),
  );
  return Object.freeze(track);
}

/**
 * Indica si el desplazamiento de `from` a `to` cruza la puerta en el sentido de la carrera
 * (de detrás a delante de su plano) dentro de su anchura. Cruzar hacia atrás no cuenta.
 * @param {{x: number, z: number, heading: number, halfWidth: number}} gate meta o checkpoint
 * @param {{x: number, z: number}} from posición anterior
 * @param {{x: number, z: number}} to posición nueva
 */
export function crossesGateForward(gate, from, to) {
  const forward = forwardOf(gate.heading);
  const before = (from.x - gate.x) * forward.x + (from.z - gate.z) * forward.z;
  const after = (to.x - gate.x) * forward.x + (to.z - gate.z) * forward.z;
  if (!(before < 0 && after >= 0)) return false;
  const t = before / (before - after);
  const right = rightOf(gate.heading);
  const crossX = from.x + (to.x - from.x) * t - gate.x;
  const crossZ = from.z + (to.z - from.z) * t - gate.z;
  return Math.abs(crossX * right.x + crossZ * right.z) <= gate.halfWidth;
}

/**
 * Normaliza una distancia al intervalo [0, length) del circuito cerrado. En una ruta abierta no da la vuelta: la
 * deja entre el principio y el final, [0, length].
 */
export function wrapDistance(track, distance) {
  if (isOpenTrack(track)) return Math.min(Math.max(distance, 0), track.length);
  return ((distance % track.length) + track.length) % track.length;
}

/**
 * Distancia con signo equivalente en el circuito cerrado: el valor del intervalo (-length/2, length/2]
 * (la mitad exacta es positiva). Sirve para saber si una posición está detrás de la meta (negativa)
 * o delante (positiva), y para el desplazamiento más corto entre dos posiciones.
 */
export function signedDistance(track, distance) {
  // En una ruta no hay vuelta: la distancia ya es la del recorrido, con su signo.
  if (isOpenTrack(track)) return distance;
  const wrapped = wrapDistance(track, distance);
  return wrapped > track.length / 2 ? wrapped - track.length : wrapped;
}

/** Índice del tramo de la línea central que contiene la distancia `s` (ya normalizada a [0, length)). */
function segmentIndexAt(track, s) {
  // Búsqueda binaria del tramo que contiene s.
  let low = 0;
  let high = segmentCount(track) - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (track.starts[mid] <= s) low = mid;
    else high = mid - 1;
  }
  return low;
}

/** Posición y rumbo de la línea central a `distance` desde la meta (el circuito es cíclico). */
export function pointAtDistance(track, distance) {
  const s = wrapDistance(track, distance);
  const low = segmentIndexAt(track, s);
  const a = track.points[low];
  const b = track.points[(low + 1) % track.points.length];
  const segmentLength = (low + 1 < track.points.length ? track.starts[low + 1] : track.length) - track.starts[low];
  const t = segmentLength === 0 ? 0 : (s - track.starts[low]) / segmentLength;
  return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, heading: track.headings[low] };
}

// Punto más cercano de la línea central entre `count` tramos consecutivos desde `first` (cíclico).
function nearestAmong(track, x, z, first, count) {
  let best = { distance: Infinity, along: 0 };
  const total = segmentCount(track);
  for (let k = 0; k < count; k++) {
    const i = (first + k) % total;
    const a = track.points[i];
    const b = track.points[(i + 1) % track.points.length];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const segmentLength2 = dx * dx + dz * dz;
    const t = segmentLength2 === 0 ? 0 : Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / segmentLength2));
    const distance = Math.hypot(x - (a.x + dx * t), z - (a.z + dz * t));
    if (distance < best.distance) best = { distance, along: track.starts[i] + t * Math.sqrt(segmentLength2) };
  }
  return best;
}

/**
 * Distancia lateral mínima de un punto a la línea central y distancia recorrida del punto más cercano.
 * Sin `hint` recorre todos los tramos. Con `hint` (`{along, span}`: posición anterior del coche en el
 * trazado y semiancho de búsqueda, en metros) solo mira los tramos próximos, lo que mantiene barato el
 * paso de diez coches en movimiento. Si el resultado local queda a más de la anchura de la calzada
 * (coche muy lejos de donde estaba, p. ej. recolocado), se repite la búsqueda completa.
 * @param {{along: number, span: number}} [hint]
 */
export function nearestOnCenterline(track, x, z, hint) {
  const total = segmentCount(track);
  if (hint && 2 * hint.span < track.length) {
    const first = segmentIndexAt(track, wrapDistance(track, hint.along - hint.span));
    const last = segmentIndexAt(track, wrapDistance(track, hint.along + hint.span));
    // En una ruta los tramos no dan la vuelta: `first` nunca queda después de `last`.
    const count = isOpenTrack(track) ? last - first + 1 : ((last - first + total) % total) + 1;
    const local = nearestAmong(track, x, z, first, count);
    if (local.distance <= track.width) return local;
  }
  return nearestAmong(track, x, z, 0, total);
}

/** Indica si un punto está sobre la calzada; `margin` reduce la anchura útil (p. ej. la mitad del coche). */
export function isOnRoad(track, x, z, margin = 0) {
  return nearestOnCenterline(track, x, z).distance + margin <= track.width / 2;
}

/**
 * Sitúa un punto respecto a la calzada ampliada `margin` metros a cada lado: si está sobre ella
 * (`onRoad`) y la distancia recorrida del punto más cercano de la línea central (`along`). Con `hint`
 * (véase `nearestOnCenterline`) mira primero los tramos cercanos y solo recorre todo el trazado si allí
 * no está sobre la calzada: el resultado es el mismo que sin él.
 * @param {{along: number, span: number}} [hint]
 */
export function locateOnRoad(track, x, z, margin = 0, hint) {
  const halfWidth = track.width / 2 + margin;
  let nearest = hint ? nearestOnCenterline(track, x, z, hint) : null;
  if (!nearest || nearest.distance > halfWidth) nearest = nearestOnCenterline(track, x, z);
  return { along: nearest.along, onRoad: nearest.distance <= halfWidth };
}

/**
 * Posición de parrilla `index` (0 = pole): filas de dos coches escalonadas por detrás de la meta
 * (en el sentido contrario al de la carrera), con el rumbo del trazado en ese punto.
 * @param {object} gridConfig sección `grid` de CONFIG
 */
export function gridSlot(track, gridConfig, index) {
  const row = Math.floor(index / 2);
  const side = index % 2 === 0 ? -1 : 1; // -1: izquierda; 1: derecha
  const along = -(gridConfig.firstSlotDistance + row * gridConfig.slotSpacing);
  const center = pointAtDistance(track, along);
  const right = rightOf(center.heading);
  const lateral = side * gridConfig.lateralOffset;
  return {
    index,
    x: center.x + right.x * lateral,
    z: center.z + right.z * lateral,
    heading: center.heading,
  };
}
