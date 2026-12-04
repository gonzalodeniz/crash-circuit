// Mundo arcade soleado y costero (E9, RF-074): cielo degradado con sol, terreno con hierba, playa y orilla, mar y
// vegetación (palmeras y arbustos). Todo se genera con código a partir de `render.style` (sin imágenes, modelos ni
// tipografías de terceros, RNF-11) y solo usa clases de Three.js que no necesitan WebGL, así que se prueba en Node.
// Dónde va cada cosa lo decide `worldLayout.js`; aquí solo se dibuja. Quien lo crea libera sus `disposables`.
import {
  BackSide,
  BufferAttribute,
  BufferGeometry,
  Color,
  CylinderGeometry,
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
 * Terreno, mar y vegetación de un circuito o una ruta.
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
  group.add(terrainMesh(grid, style, layers.ground, keep));
  group.add(seaMesh(grid, style, keep));
  for (const mesh of vegetationMeshes(placeVegetation(track, scenery, style, render.chaseCamera), style, layers.ground, keep)) {
    group.add(mesh);
  }
  return { group, disposables };
}

// Terreno: una malla con una fila de vértices cada `cellSize` metros, a la altura y del color de su zona (hierba,
// arena o fondo de la orilla); los colores se funden entre vértices.
function terrainMesh(grid, style, groundLevel, keep) {
  const { columns, rows, cellSize, minX, minZ, shore } = grid;
  const { coast, palette } = style;
  const zoneColors = {
    grass: new Color(palette.grass),
    sand: new Color(palette.sand),
    seabed: new Color(palette.seabed),
  };
  const positions = new Float32Array(columns * rows * 3);
  const colors = new Float32Array(columns * rows * 3);
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const index = row * columns + column;
      const distance = shore[index];
      positions.set([minX + column * cellSize, terrainHeight(distance, coast, groundLevel), minZ + row * cellSize], index * 3);
      const color = zoneColors[terrainZone(distance, coast, groundLevel)];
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

// Palmeras (tronco y copa) y arbustos en tres mallas instanciadas: tres llamadas de dibujo con cualquier cantidad.
function vegetationMeshes(plants, style, groundLevel, keep) {
  const { vegetation, palette } = style;
  const { palm, bush } = vegetation;
  const trunkGeometry = keep(new CylinderGeometry(palm.trunkRadiusTop, palm.trunkRadiusBottom, palm.trunkHeight, palm.trunkSegments, 1, true));
  trunkGeometry.translate(0, palm.trunkHeight / 2, 0);
  const leavesGeometry = keep(palmLeavesGeometry(palm));
  const bushGeometry = keep(new IcosahedronGeometry(1, 0));
  bushGeometry.scale(bush.radius, bush.height / 2, bush.radius);
  bushGeometry.translate(0, bush.height * 0.4, 0);

  const palms = plants.filter((plant) => plant.kind === 'palm');
  const bushes = plants.filter((plant) => plant.kind === 'bush');
  const instanced = (name, geometry, material, list, lean) => {
    const mesh = new InstancedMesh(geometry, keep(material), list.length);
    keep(mesh);
    mesh.name = name;
    const matrix = new Matrix4();
    const rotation = new Quaternion();
    const euler = new Euler(0, 0, 0, 'YXZ');
    const position = new Vector3();
    const scale = new Vector3();
    list.forEach((plant, i) => {
      rotation.setFromEuler(euler.set(lean, plant.turn, 0, 'YXZ'));
      position.set(plant.x, groundLevel, plant.z);
      scale.set(plant.scale, plant.scale, plant.scale);
      mesh.setMatrixAt(i, matrix.compose(position, rotation, scale));
    });
    return mesh;
  };
  return [
    instanced('palm-trunks', trunkGeometry, new MeshStandardMaterial({ color: palette.palmTrunk, flatShading: true }), palms, palm.lean),
    instanced('palm-leaves', leavesGeometry, new MeshStandardMaterial({ color: palette.palmLeaves, flatShading: true, side: DoubleSide }), palms, palm.lean),
    instanced('bushes', bushGeometry, new MeshStandardMaterial({ color: palette.bush, flatShading: true }), bushes, 0),
  ];
}
