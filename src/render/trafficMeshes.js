// Dibujo del tráfico de las rutas de contrarreloj (RF-068, RNF-10, RNF-11). Solo dibuja lo que decide la lógica
// (`logic/traffic.js`). No necesita WebGL, así que se puede probar en Node.
//
// Los coches de tráfico son formas genéricas y originales (carrocería, cabina y cuatro ruedas, sin marcas ni
// logotipos), distintas de los cuatro modelos de los participantes. Cada pieza es una sola malla instanciada con
// una reserva fija de `capacity` coches: dibujar el tráfico cuesta tres llamadas de dibujo con cualquier número de
// coches, y que aparezcan o se retiren no crea ni libera nada; todo se libera con la carrera (RNF-04).
//
// Los restos de un coche de tráfico destruido (RF-069) se dibujan con las mismas mallas, aplastados y con la
// carrocería casi negra, igual que un participante destruido (`render.damage.wreck`).
import {
  BoxGeometry,
  Color,
  CylinderGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  Quaternion,
  Vector3,
} from 'three';

const UP = new Vector3(0, 1, 0);
const WHEEL_AXIS = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), Math.PI / 2); // cilindro tumbado

/**
 * Forma y color de un coche de tráfico según su `look` (de 0 a 1, lo elige la lógica al azar).
 * @param {number} look
 * @param {{kinds: object[], colors: number[]}} trafficConfig sección `render.traffic` de CONFIG
 * @returns {{kind: object, color: number}}
 */
export function trafficLook(look, { kinds, colors }) {
  const combinations = kinds.length * colors.length;
  const index = Math.min(Math.floor(look * combinations), combinations - 1);
  return { kind: kinds[index % kinds.length], color: colors[Math.floor(index / kinds.length)] };
}

/**
 * Crea la reserva de mallas del tráfico.
 * @param {{length: number, width: number}} dimensions dimensiones de un coche (`race.car`)
 * @param {object} renderConfig sección `render` de CONFIG (`traffic`, para las ruedas `car` y, para los restos,
 *   `damage`)
 * @param {number} capacity coches de tráfico y restos como mucho a la vez (`trial.traffic.capacity`)
 * @returns {{group: Group, disposables: Array<{dispose: () => void}>,
 *   update: (vehicles: object[], wrecks?: object[]) => void}}
 */
export function createTrafficMeshes({ length, width }, renderConfig, capacity) {
  const { traffic, car, damage } = renderConfig;
  const soot = new Color(damage.sootColor);
  const disposables = [];
  const disposable = (resource) => {
    disposables.push(resource);
    return resource;
  };
  const group = new Group();
  group.name = 'traffic';
  const instanced = (name, geometry, color, count) => {
    const mesh = disposable(new InstancedMesh(disposable(geometry), disposable(new MeshStandardMaterial({ color })), count));
    mesh.name = name;
    mesh.count = 0;
    // Las instancias se mueven por toda la ruta: el volumen de la geometría no sirve para descartarlas.
    mesh.frustumCulled = false;
    group.add(mesh);
    return mesh;
  };
  // Carrocería y cabina son cajas de 1 m escaladas por instancia; la carrocería se tiñe con el color de cada coche.
  const bodies = instanced('traffic-bodies', new BoxGeometry(1, 1, 1), 0xffffff, capacity);
  const cabins = instanced('traffic-cabins', new BoxGeometry(1, 1, 1), traffic.cabinColor, capacity);
  const wheels = instanced(
    'traffic-wheels',
    new CylinderGeometry(car.wheelRadius, car.wheelRadius, car.wheelWidth, car.wheelSegments),
    car.wheelColor,
    capacity * 4,
  );
  const wheelOffsets = [-1, 1].flatMap((sx) => [-1, 1].map((sz) => [sx * (width / 2), car.wheelRadius, sz * (length / 2 - car.wheelInset)]));

  // Objetos reutilizados en cada fotograma: actualizar el tráfico no crea ninguno.
  const matrix = new Matrix4();
  const turn = new Quaternion();
  const wheelTurn = new Quaternion();
  const position = new Vector3();
  const offset = new Vector3();
  const scale = new Vector3();
  const wheelScale = new Vector3(1, 1, 1);
  const color = new Color();
  const place = (mesh, index, vehicle, [x, y, z], rotation, size) => {
    offset.set(x, y, z).applyQuaternion(turn);
    position.set(vehicle.x + offset.x, offset.y, vehicle.z + offset.z);
    mesh.setMatrixAt(index, matrix.compose(position, rotation, size));
  };

  // Coche `i` de la reserva; los restos, aplastados a `heightScale` de su altura y con la carrocería oscurecida.
  const draw = (i, vehicle, wrecked) => {
    const { kind, color: bodyColor } = trafficLook(vehicle.look, traffic);
    const squash = wrecked ? damage.wreck.heightScale : 1;
    turn.setFromAxisAngle(UP, vehicle.heading);
    const bodyBase = car.wheelRadius * squash;
    const bodyHeight = kind.bodyHeight * squash;
    const cabinHeight = kind.cabinHeight * squash;
    place(bodies, i, vehicle, [0, bodyBase + bodyHeight / 2, 0], turn, scale.set(width, bodyHeight, length));
    color.setHex(bodyColor);
    if (wrecked) color.lerp(soot, damage.wreck.darkening);
    bodies.setColorAt(i, color);
    place(
      cabins, i, vehicle,
      [0, bodyBase + bodyHeight + cabinHeight / 2, -length * kind.cabinOffsetRatio],
      turn,
      scale.set(width * kind.cabinWidthRatio, cabinHeight, length * kind.cabinLengthRatio),
    );
    wheelTurn.multiplyQuaternions(turn, WHEEL_AXIS);
    // La rueda está tumbada: su eje X local queda en vertical, así que aplastarla es escalar ese eje.
    wheelScale.set(squash, 1, 1);
    wheelOffsets.forEach(([x, y, z], w) => place(wheels, i * 4 + w, vehicle, [x, y * squash, z], wheelTurn, wheelScale));
  };

  /** Coloca cada coche de tráfico y cada resto donde dice la lógica y oculta las instancias que sobran. */
  const update = (vehicles, wrecks = []) => {
    const count = Math.min(vehicles.length + wrecks.length, capacity);
    for (let i = 0; i < count; i++) {
      const wrecked = i >= vehicles.length;
      draw(i, wrecked ? wrecks[i - vehicles.length] : vehicles[i], wrecked);
    }
    bodies.count = count;
    cabins.count = count;
    wheels.count = count * 4;
    for (const mesh of [bodies, cabins, wheels]) mesh.instanceMatrix.needsUpdate = true;
    if (bodies.instanceColor) bodies.instanceColor.needsUpdate = true;
  };

  return { group, disposables, update };
}
