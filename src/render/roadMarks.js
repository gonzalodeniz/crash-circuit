// Marcas repetidas de la calzada que hacen perceptible la velocidad (E9, RF-075): bordillo a los dos lados, sobre el
// borde blanco, y línea central discontinua, en circuitos y rutas. Son pintura plana: no tapan la carretera, no se
// pueden atravesar y ningún módulo de `logic/` las conoce, así que no cambian colisiones, trazados ni dificultad. Dos
// mallas instanciadas (dos llamadas de dibujo con cualquier circuito o ruta), creadas al construir la escena y
// liberadas con la carrera (RNF-04). No necesita WebGL.
import { Group, InstancedMesh, Matrix4, MeshStandardMaterial, PlaneGeometry, Quaternion, Vector3 } from 'three';
import { isOpenTrack, pointAtDistance, rightOf } from '../logic/track.js';

// Centros de `count` marcas repartidas cada `period` metros desde el principio del trazado.
const centers = (count, period) => Array.from({ length: count }, (_, i) => (i + 0.5) * period);

// Una marca de `length` metros centrada en `along` y desplazada `side` metros a la derecha de la línea central: con el
// rumbo de la cuerda entre sus dos extremos, para que siga las curvas.
function markAt(track, along, length, side) {
  const from = pointAtDistance(track, along - length / 2);
  const to = pointAtDistance(track, along + length / 2);
  const middle = pointAtDistance(track, along);
  const heading = Math.atan2(to.x - from.x, to.z - from.z);
  const right = rightOf(heading);
  return { x: middle.x + right.x * side, z: middle.z + right.z * side, heading, length };
}

/**
 * Dónde van las marcas, como datos. En un circuito se reparten a lo largo de toda la vuelta con un número entero
 * de periodos (el dibujo no se corta en la meta); en una ruta, de su principio a su final.
 * @param {{width: number, length: number, closed: boolean}} track trazado de `buildTrack` o `buildRoute`
 * @param {{borderExtra: number}} road `render.road`
 * @param {{kerb: {length: number}, centerDash: {length: number, gap: number}}} speedFeel `render.speedFeel`
 * @returns {{kerbs: Array<{x: number, z: number, heading: number, length: number}>,
 *   dashes: Array<{x: number, z: number, heading: number, length: number}>}}
 */
export function placeRoadMarks(track, road, { kerb, centerDash }) {
  const open = isOpenTrack(track);
  const fit = (period) => Math.max(1, (open ? Math.floor : Math.round)(track.length / period));

  // Bordillo: bloques de color alternos con el borde blanco, así que cada par ocupa dos bloques.
  const pairs = fit(2 * kerb.length);
  const block = open ? kerb.length : track.length / (2 * pairs);
  const kerbSide = track.width / 2 + road.borderExtra / 2;
  const kerbs = [];
  for (const pairCenter of centers(pairs, 2 * block)) {
    const along = pairCenter - block / 2; // el bloque de color es la primera mitad de cada par
    for (const side of [-kerbSide, kerbSide]) kerbs.push(markAt(track, along, block, side));
  }

  // Línea central: un trazo y un hueco por periodo.
  const dashPeriod = centerDash.length + centerDash.gap;
  const dashCount = fit(dashPeriod);
  const period = open ? dashPeriod : track.length / dashCount;
  const dashes = centers(dashCount, period).map((along) => markAt(track, along, centerDash.length, 0));
  return { kerbs, dashes };
}

/**
 * Dibuja las marcas de un trazado: grupo `road-marks` con dos mallas instanciadas, `kerbs` y `center-dashes`.
 * @param {object} track trazado de la carrera
 * @param {object} render sección `render` de CONFIG (`speedFeel`, `road` y `layers`)
 * @returns {{group: Group, disposables: Array<{dispose: () => void}>}}
 */
export function createRoadMarks(track, render) {
  const { speedFeel, road, layers } = render;
  const { kerbs, dashes } = placeRoadMarks(track, road, speedFeel);
  const group = new Group();
  group.name = 'road-marks';
  const disposables = [];
  const matrix = new Matrix4();
  const rotation = new Quaternion();
  const up = new Vector3(0, 1, 0);
  const position = new Vector3();
  const scale = new Vector3();

  const addMarks = (name, marks, width, color, y) => {
    // Plano de `width` × 1 m tumbado en el suelo, con el largo a lo largo del eje Z (el del avance); cada marca lo
    // estira a su largo. `polygonOffset` lo adelanta un poco sobre lo que pinta debajo.
    const geometry = new PlaneGeometry(width, 1).rotateX(-Math.PI / 2);
    const material = new MeshStandardMaterial({ color, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    const mesh = new InstancedMesh(geometry, material, marks.length);
    mesh.name = name;
    marks.forEach(({ x, z, heading, length }, i) => {
      rotation.setFromAxisAngle(up, heading);
      mesh.setMatrixAt(i, matrix.compose(position.set(x, y, z), rotation, scale.set(1, 1, length)));
    });
    disposables.push(geometry, material, mesh);
    group.add(mesh);
  };
  addMarks('kerbs', kerbs, road.borderExtra, speedFeel.kerb.color, layers.kerb);
  addMarks('center-dashes', dashes, speedFeel.centerDash.width, speedFeel.centerDash.color, layers.roadMarks);
  return { group, disposables };
}
