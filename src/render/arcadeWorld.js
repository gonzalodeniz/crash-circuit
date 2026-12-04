// Mundo arcade soleado y costero (E9, RF-074): cielo degradado con sol, terreno con hierba, playa y orilla, mar y
// decoración (palmeras y arbustos en los circuitos y, en las rutas, la del paisaje de cada tramo, RF-077: palmeras,
// arbustos, pinos, cipreses, casas o peñas). Todo se genera con código a partir de `render.style` (sin imágenes,
// modelos ni tipografías de terceros, RNF-11) y solo usa clases de Three.js que no necesitan WebGL, así que se prueba
// en Node. Dónde va cada cosa lo deciden `worldLayout.js` y `routeLandscape.js`; aquí solo se dibuja. Quien lo crea
// libera sus `disposables`.
import {
  BackSide,
  BufferAttribute,
  BoxGeometry,
  BufferGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DodecahedronGeometry,
  DoubleSide,
  Euler,
  Group,
  IcosahedronGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  Quaternion,
  SphereGeometry,
  Vector3,
} from 'three';
import { createLandscapeField, routeLandscapeIds } from './routeLandscape.js';
import {
  buildTerrainGrid, placeVegetation, skyBlend, skyDirection, terrainHeight, terrainZone,
} from './worldLayout.js';

/** Orden de dibujo del cielo, el halo y el sol: antes que todo lo demás, sin escribir profundidad. */
const SKY_ORDER = { dome: -3, halo: -2, sun: -1 };

/**
 * Cúpula del cielo con el degradado de `palette.skyHorizon` a `palette.skyZenith` y el sol (disco y halo). No le
 * afecta la niebla y no escribe profundidad: se dibuja la primera y todo lo demás queda delante. Debe acompañar a la
 * cámara (`follow`).
 * @param {object} style `render.style`
 * @returns {{mesh: Mesh, sun: Mesh, disposables: object[], follow: (position: number[]) => void}}
 */
export function createSky(style) {
  const { palette, sky, sun } = style;
  const disposables = [];
  const keep = (resource) => {
    disposables.push(resource);
    return resource;
  };

  const geometry = keep(new SphereGeometry(sky.radius, sky.widthSegments, sky.heightSegments));
  const horizon = new Color(palette.skyHorizon);
  const zenith = new Color(palette.skyZenith);
  const positions = geometry.attributes.position;
  const colors = new Float32Array(positions.count * 3);
  const mixed = new Color();
  for (let i = 0; i < positions.count; i++) {
    mixed.copy(horizon).lerp(zenith, skyBlend(positions.getY(i) / sky.radius, sky.exponent));
    colors.set([mixed.r, mixed.g, mixed.b], i * 3);
  }
  geometry.setAttribute('color', new BufferAttribute(colors, 3));
  const skyMaterial = { side: BackSide, fog: false, depthWrite: false };
  const dome = new Mesh(geometry, keep(new MeshBasicMaterial({ ...skyMaterial, vertexColors: true })));
  dome.name = 'sky';
  dome.renderOrder = SKY_ORDER.dome;
  dome.frustumCulled = false;

  const direction = skyDirection(sun.azimuth, sun.elevation);
  const disc = (name, radius, color, order) => {
    const mesh = new Mesh(
      keep(new SphereGeometry(radius, sun.segments, sun.segments / 2)),
      keep(new MeshBasicMaterial({ color, fog: false, depthWrite: false })),
    );
    mesh.name = name;
    mesh.renderOrder = order;
    mesh.position.set(direction.x * sun.distance, direction.y * sun.distance, direction.z * sun.distance);
    dome.add(mesh);
    return mesh;
  };
  disc('sun-halo', sun.haloRadius, palette.sunHalo, SKY_ORDER.halo);
  const sunMesh = disc('sun', sun.radius, palette.sun, SKY_ORDER.sun);

  return {
    mesh: dome,
    sun: sunMesh,
    disposables,
    follow(position) {
      dome.position.set(position[0], position[1], position[2]);
    },
  };
}

/**
 * Terreno, mar y decoración de un circuito o una ruta. En una ruta, el suelo y la decoración de cada tramo son los
 * de su paisaje (`style.landscapes`, RF-077), fundidos alrededor de cada checkpoint.
 * @param {object} track trazado (`buildTrack` o `buildRoute`)
 * @param {object} scenery escenario (`buildScenery`)
 * @param {object} render sección `render` de CONFIG (`style`, `layers`, `chaseCamera`)
 * @returns {{group: Group, disposables: object[]}}
 */
export function createWorld(track, scenery, render) {
  const { style, layers } = render;
  const group = new Group();
  group.name = 'arcade-world';
  const disposables = [];
  const keep = (resource) => {
    disposables.push(resource);
    return resource;
  };

  const grid = buildTerrainGrid(track, scenery, style.coast);
  group.add(terrainMesh(grid, groundColors(track, style), style, layers.ground, keep));
  group.add(seaMesh(grid, style, keep));
  const pieces = placeVegetation(track, scenery, style, render.chaseCamera);
  for (const mesh of decorationMeshes(pieces, decorationKinds(track, style), style, layers.ground, keep)) group.add(mesh);
  return { group, disposables };
}

/**
 * Colores del suelo de un vértice del terreno según la distancia por la carretera de su punto más cercano (`along`):
 * en un circuito, siempre los de la paleta; en una ruta, la tierra firme (`grass`) y la playa (`sand`) del paisaje de
 * su tramo, fundidas en las transiciones. El fondo de la orilla es siempre el de la paleta.
 * @returns {(along: number) => {grass: Color, sand: Color, seabed: Color}}
 */
function groundColors(track, style) {
  const { palette, landscapes } = style;
  const seabed = new Color(palette.seabed);
  const fixed = { grass: new Color(palette.grass), sand: new Color(palette.sand), seabed };
  const ids = routeLandscapeIds(track, landscapes);
  if (!ids) return () => fixed;
  const themes = new Map(ids.map((id) => {
    const { ground, sand } = landscapes.themes[id];
    return [id, { grass: new Color(ground), sand: new Color(sand), seabed }];
  }));
  const field = createLandscapeField(track, landscapes);
  return (along) => {
    const { from, to, blend } = field(along);
    if (blend === 0) return themes.get(from);
    const a = themes.get(from);
    const b = themes.get(to);
    return { grass: a.grass.clone().lerp(b.grass, blend), sand: a.sand.clone().lerp(b.sand, blend), seabed };
  };
}

// Terreno: una malla con una fila de vértices cada `cellSize` metros, a la altura y del color de su zona (hierba,
// arena o fondo de la orilla) con los colores de `colorsAt`; los colores se funden entre vértices.
function terrainMesh(grid, colorsAt, style, groundLevel, keep) {
  const { columns, rows, cellSize, minX, minZ, shore, along } = grid;
  const { coast } = style;
  const positions = new Float32Array(columns * rows * 3);
  const colors = new Float32Array(columns * rows * 3);
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const index = row * columns + column;
      const distance = shore[index];
      positions.set([minX + column * cellSize, terrainHeight(distance, coast, groundLevel), minZ + row * cellSize], index * 3);
      const color = colorsAt(along ? along[index] : 0)[terrainZone(distance, coast, groundLevel)];
      colors.set([color.r, color.g, color.b], index * 3);
    }
  }
  const indices = [];
  for (let row = 0; row + 1 < rows; row++) {
    for (let column = 0; column + 1 < columns; column++) {
      const a = row * columns + column;
      const below = a + columns; // la fila siguiente (Z mayor)
      // Orden de vértices con la cara visible hacia arriba (Y+).
      indices.push(a, below, a + 1, below, below + 1, a + 1);
    }
  }
  const geometry = keep(new BufferGeometry());
  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  geometry.setAttribute('color', new BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const mesh = new Mesh(geometry, keep(new MeshStandardMaterial({ vertexColors: true, roughness: 1 })));
  mesh.name = 'terrain';
  return mesh;
}

// Mar: un plano a `coast.seaLevel` que cubre el terreno y llega `coast.seaReach` metros más allá, hasta el horizonte.
function seaMesh(grid, style, keep) {
  const { columns, rows, cellSize, minX, minZ } = grid;
  const { coast, palette } = style;
  const width = (columns - 1) * cellSize + 2 * coast.seaReach;
  const depth = (rows - 1) * cellSize + 2 * coast.seaReach;
  const mesh = new Mesh(
    keep(new PlaneGeometry(width, depth)),
    keep(new MeshStandardMaterial({ color: palette.sea, roughness: 0.35 })),
  );
  mesh.name = 'sea';
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(minX + ((columns - 1) * cellSize) / 2, coast.seaLevel, minZ + ((rows - 1) * cellSize) / 2);
  return mesh;
}

// Copa de una palmera: `leaves` hojas en estrella desde lo alto del tronco, cada una plegada por su nervio, que sube
// `leafLift` y cae `leafDroop` metros en la punta.
function palmLeavesGeometry(palm) {
  const { trunkHeight: top, leaves, leafLength: length, leafWidth: width, leafLift: lift, leafDroop: droop } = palm;
  const vertices = [];
  for (let i = 0; i < leaves; i++) {
    const angle = (2 * Math.PI * i) / leaves;
    const dx = Math.cos(angle);
    const dz = Math.sin(angle);
    const at = (along, side, height) => [dx * along - dz * side, top + height, dz * along + dx * side];
    const base = at(0, 0, 0);
    const ridge = at(length * 0.5, 0, lift);
    const tip = at(length, 0, -droop);
    const left = at(length * 0.45, -width / 2, lift * 0.6);
    const right = at(length * 0.45, width / 2, lift * 0.6);
    vertices.push(...base, ...left, ...ridge, ...base, ...ridge, ...right, ...left, ...tip, ...ridge, ...ridge, ...tip, ...right);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(vertices), 3));
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * Clases de decoración que se dibujan en un circuito o una ruta: palmeras y arbustos en los circuitos y, en una ruta,
 * las de sus paisajes, en el orden en que aparecen. Cada clase tiene sus mallas aunque no llegue a tener piezas, así
 * que las llamadas de dibujo de una ruta son siempre las mismas.
 */
export function decorationKinds(track, style) {
  const ids = routeLandscapeIds(track, style.landscapes);
  if (!ids) return ['palm', 'bush'];
  return [...new Set(ids.map((id) => style.landscapes.themes[id].decoration))];
}

/**
 * Partes de cada clase de decoración: el nombre de su malla instanciada, la parte de los colores del paisaje que
 * usa (`colors` de `landscapes.themes`), su geometría (sin escalar, con la base en el suelo) y si se inclina como
 * el tronco de las palmeras. En los circuitos, los colores son los de la paleta (`circuitColor`).
 */
const DECORATION_PARTS = {
  palm: [
    { mesh: 'palm-trunks', part: 'trunk', circuitColor: 'palmTrunk', leans: true, geometry: (style) => {
      const { palm } = style.vegetation;
      return new CylinderGeometry(palm.trunkRadiusTop, palm.trunkRadiusBottom, palm.trunkHeight, palm.trunkSegments, 1, true)
        .translate(0, palm.trunkHeight / 2, 0);
    } },
    { mesh: 'palm-leaves', part: 'crown', circuitColor: 'palmLeaves', leans: true, doubleSided: true,
      geometry: (style) => palmLeavesGeometry(style.vegetation.palm) },
  ],
  bush: [
    { mesh: 'bushes', part: 'crown', circuitColor: 'bush', geometry: (style) => {
      const { bush } = style.vegetation;
      return new IcosahedronGeometry(1, 0).scale(bush.radius, bush.height / 2, bush.radius).translate(0, bush.height * 0.4, 0);
    } },
  ],
  pine: [
    { mesh: 'pine-trunks', part: 'trunk', geometry: (style) => {
      const { pine } = style.landscapes.shapes;
      return new CylinderGeometry(pine.trunkRadius * 0.7, pine.trunkRadius, pine.trunkHeight, pine.segments, 1, true)
        .translate(0, pine.trunkHeight / 2, 0);
    } },
    { mesh: 'pine-crowns', part: 'crown', geometry: (style) => {
      const { pine } = style.landscapes.shapes;
      // La copa empieza un poco por debajo de lo alto del tronco, para que no se vea el hueco.
      return new ConeGeometry(pine.crownRadius, pine.crownHeight, pine.segments)
        .translate(0, pine.trunkHeight * 0.8 + pine.crownHeight / 2, 0);
    } },
  ],
  cypress: [
    { mesh: 'cypresses', part: 'crown', geometry: (style) => {
      const { cypress } = style.landscapes.shapes;
      return new ConeGeometry(cypress.radius, cypress.height, cypress.segments).translate(0, cypress.height / 2, 0);
    } },
  ],
  house: [
    { mesh: 'house-walls', part: 'walls', geometry: (style) => {
      const { house } = style.landscapes.shapes;
      return new BoxGeometry(house.width, house.height, house.depth).translate(0, house.height / 2, 0);
    } },
    { mesh: 'house-roofs', part: 'roof', geometry: (style) => {
      const { house } = style.landscapes.shapes;
      // Pirámide de base cuadrada de lado 1 (un cono de cuatro lados girado), estirada hasta cubrir las paredes.
      return new ConeGeometry(Math.SQRT1_2, 1, 4)
        .rotateY(Math.PI / 4)
        .scale(house.width + 2 * house.roofOverhang, house.roofHeight, house.depth + 2 * house.roofOverhang)
        .translate(0, house.height + house.roofHeight / 2, 0);
    } },
  ],
  crag: [
    { mesh: 'crags', part: 'rock', geometry: (style) => {
      const { crag } = style.landscapes.shapes;
      // Medio hundida en el suelo, como si asomara de la tierra.
      return new DodecahedronGeometry(1).scale(crag.radius, crag.height / 2, crag.radius * 0.85).translate(0, crag.height * 0.3, 0);
    } },
  ],
};

/** Nombres de las mallas instanciadas de cada clase de decoración. */
export const DECORATION_MESHES = Object.fromEntries(
  Object.entries(DECORATION_PARTS).map(([kind, parts]) => [kind, parts.map(({ mesh }) => mesh)]),
);

/** Parte de los colores del paisaje (`landscapes.themes[].colors`) que usa cada malla de decoración. */
export const DECORATION_COLOR_PARTS = Object.fromEntries(
  Object.values(DECORATION_PARTS).flat().map(({ mesh, part }) => [mesh, part]),
);

// Decoración en mallas instanciadas, una por parte de cada clase (`kinds`): siempre las mismas llamadas de dibujo, con
// cualquier cantidad de piezas. El color de cada pieza va en su instancia: el de su paisaje en una ruta o el de la
// paleta en un circuito.
function decorationMeshes(pieces, kinds, style, groundLevel, keep) {
  const { vegetation, palette, landscapes } = style;
  const matrix = new Matrix4();
  const rotation = new Quaternion();
  const euler = new Euler(0, 0, 0, 'YXZ');
  const position = new Vector3();
  const scale = new Vector3();
  const color = new Color();
  const meshes = [];
  for (const kind of kinds) {
    const list = pieces.filter((piece) => piece.kind === kind);
    for (const { mesh: name, part, circuitColor, leans, doubleSided, geometry } of DECORATION_PARTS[kind]) {
      const material = new MeshStandardMaterial({ flatShading: true, ...(doubleSided ? { side: DoubleSide } : {}) });
      const mesh = new InstancedMesh(keep(geometry(style)), keep(material), list.length);
      keep(mesh);
      mesh.name = name;
      const lean = leans ? vegetation.palm.lean : 0;
      list.forEach((piece, i) => {
        rotation.setFromEuler(euler.set(lean, piece.turn, 0, 'YXZ'));
        position.set(piece.x, groundLevel, piece.z);
        scale.set(piece.scale, piece.scale, piece.scale);
        mesh.setMatrixAt(i, matrix.compose(position, rotation, scale));
        mesh.setColorAt(i, color.set(piece.landscape ? landscapes.themes[piece.landscape].colors[part] : palette[circuitColor]));
      });
      meshes.push(mesh);
    }
  }
  return meshes;
}
