// Tráfico neutral de las rutas de contrarreloj (RF-068, RN-11, RN-12). Lógica pura, sin Three.js ni DOM (RNF-05).
//
// El tráfico no es participante: no tiene nombre, no compite y no entra en el HUD, el minimapa, la clasificación
// ni los resultados; vive en `trial.traffic`, fuera de `trial.participants`. Cada coche avanza por la ruta en el
// mismo sentido que el jugador, por un carril de la calzada, a una velocidad de crucero al azar dentro de unos
// límites, y de vez en cuando cambia de carril (variaciones acotadas de velocidad y carril, RF-068). En esta issue
// no choca con nadie: las colisiones con el tráfico llegan después (RF-069).
//
// Reglas:
// - Nunca bloquea por completo la calzada (RN-12): los coches que van «a la par» (a menos de `passSpan` metros
//   por la ruta unos de otros) nunca ocupan entre todos todos los carriles. Un coche que cambia de carril ocupa
//   los dos. Ningún cambio de carril, coche nuevo ni avance rompe la regla: el coche que la rompería espera.
// - La densidad sale de la configuración y depende de la ruta (RN-11): `density` coches por kilómetro, que se
//   mantienen en una zona alrededor del jugador (`zone`).
// - Solo aparece o se retira fuera de la vista del jugador (`isHiddenFrom`): lejos por delante de la cámara, donde
//   la niebla de la ruta ya lo esconde, o fuera de su campo de visión. Al empezar, los coches ya están en la ruta.
// - Avanza solo con tiempo activo: ni antes de la salida ni en la pausa (no se llama).
//
// El azar es el de la partida, guardado como número en `traffic.seed`: la misma semilla repite el mismo tráfico.
import { computeChaseCamera } from './chaseCamera.js';
import { nextSeeded } from './random.js';
import { forwardOf, pointAtDistance, rightOf } from './track.js';

/**
 * Desplazamiento lateral (m, positivo a la derecha) del centro de cada carril de una calzada: tantos carriles de
 * `laneWidth` como caben en `width`, centrados.
 * @returns {number[]} de izquierda a derecha
 */
export function trafficLanes(width, laneWidth) {
  const count = Math.floor(width / laneWidth);
  if (count < 2) throw new Error(`Calzada demasiado estrecha para el tráfico: ${width} m`);
  return Array.from({ length: count }, (_, i) => (i - (count - 1) / 2) * laneWidth);
}

/** Coches que se mantienen por delante y por detrás del jugador con la densidad de la ruta. */
export function trafficTargets(density, zone) {
  return {
    ahead: Math.round((density * zone.ahead) / 1000),
    behind: Math.round((density * zone.behind) / 1000),
  };
}

/** Carriles que ocupa un coche, como máscara de bits: el suyo y, mientras cambia, también el de destino. */
function laneMask({ lane, targetLane }) {
  return (1 << lane) | (targetLane === null ? 0 : 1 << targetLane);
}

/**
 * Busca coches a la par que ocupen entre todos todos los carriles (la calzada quedaría cerrada, RN-12).
 * @param {Array<{along: number, lane: number, targetLane: number|null}>} vehicles
 * @param {number} laneCount carriles de la calzada
 * @param {number} passSpan metros por la ruta por debajo de los cuales dos coches van a la par
 * @returns {object[]|null} el primer grupo que la cierra o `null` si siempre queda un carril libre
 */
export function findBlockage(vehicles, laneCount, passSpan) {
  const full = (1 << laneCount) - 1;
  const sorted = [...vehicles].sort((a, b) => a.along - b.along);
  for (let i = 0; i < sorted.length; i++) {
    let mask = 0;
    for (let j = i; j < sorted.length && sorted[j].along - sorted[i].along < passSpan; j++) {
      mask |= laneMask(sorted[j]);
      if (mask === full) return sorted.slice(i, j + 1);
    }
  }
  return null;
}

/**
 * Indica si un punto está fuera de la vista del jugador: más allá de `hidden.depth` metros por delante de la cámara
 * de seguimiento (donde la niebla ya no deja ver nada) o a más de `hidden.angle` rad de su dirección (fuera del
 * campo de visión, también por detrás). `radius` es el radio del coche que se quiere esconder entero.
 * @param {{x: number, z: number, heading: number}} viewer coche del jugador
 * @param {{x: number, z: number}} point
 * @param {number} radius metros
 * @param {object} config CONFIG (`timeTrial.traffic.hidden` y `render.chaseCamera`)
 */
export function isHiddenFrom(viewer, point, radius, config) {
  const { hidden } = config.timeTrial.traffic;
  const [cameraX, , cameraZ] = computeChaseCamera(viewer, config.render.chaseCamera).position;
  const forward = forwardOf(viewer.heading);
  const dx = point.x - cameraX;
  const dz = point.z - cameraZ;
  const depth = dx * forward.x + dz * forward.z;
  if (depth - radius >= hidden.depth) return true;
  const range = Math.hypot(dx, dz);
  if (range <= radius) return false;
  const angle = Math.acos(Math.min(1, Math.max(-1, depth / range)));
  return angle - Math.asin(radius / range) >= hidden.angle;
}

// Azar de la partida: avanza el estado guardado en el tráfico.
function random(traffic) {
  const step = nextSeeded(traffic.seed);
  traffic.seed = step.state;
  return step.value;
}

const between = (traffic, { min, max }) => min + (max - min) * random(traffic);

const laneChangeDelay = (traffic, { laneChange }) => between(traffic, { min: laneChange.minInterval, max: laneChange.maxInterval });

/**
 * Comprueba si un coche cabe en `candidate` (posición y carriles): respeta la distancia mínima con quien comparte
 * carril, por delante y por detrás, y no cierra la calzada. Sirve para un coche nuevo o un cambio de carril.
 * @param {object|null} self el coche que se mueve (no se compara consigo mismo), o `null` si es nuevo
 */
function fits(traffic, candidate, self, cfg) {
  const mask = laneMask(candidate);
  const near = [candidate];
  for (const other of traffic.vehicles) {
    if (other === self) continue;
    const gap = Math.abs(other.along - candidate.along);
    if (gap < cfg.minHeadway && (laneMask(other) & mask) !== 0) return false;
    if (gap < cfg.passSpan) near.push(other);
  }
  return findBlockage(near, traffic.lanes.length, cfg.passSpan) === null;
}

// Si el coche `vehicle`, en `along`, no cierra la calzada con los que tiene a la par.
function passableAt(traffic, vehicle, along, cfg) {
  const near = [{ along, lane: vehicle.lane, targetLane: vehicle.targetLane }];
  for (const other of traffic.vehicles) {
    if (other !== vehicle && Math.abs(other.along - along) < cfg.passSpan) near.push(other);
  }
  return findBlockage(near, traffic.lanes.length, cfg.passSpan) === null;
}

/**
 * Coloca el coche en la ruta: punto de su carril y rumbo de la calzada (medido entre `headingSpan` metros por
 * detrás y por delante, para que gire suave en las curvas), inclinado hacia el lado al que se desplaza.
 */
function placeVehicle(vehicle, track, cfg) {
  const behind = pointAtDistance(track, vehicle.along - cfg.headingSpan);
  const ahead = pointAtDistance(track, vehicle.along + cfg.headingSpan);
  const roadHeading = Math.atan2(ahead.x - behind.x, ahead.z - behind.z);
  const center = pointAtDistance(track, vehicle.along);
  const right = rightOf(roadHeading);
  vehicle.x = center.x + right.x * vehicle.offset;
  vehicle.z = center.z + right.z * vehicle.offset;
  // Girar hacia la derecha es restar al rumbo (véase `rightOf`).
  vehicle.heading = roadHeading - Math.atan2(vehicle.lateralSpeed, Math.max(vehicle.speed, cfg.speed.min));
}

// Coche nuevo, parado en su sitio hasta que se coloca: carril, crucero, primer cambio de carril y aspecto al azar.
function createVehicle(traffic, along, cfg) {
  const lane = Math.min(Math.floor(random(traffic) * traffic.lanes.length), traffic.lanes.length - 1);
  const cruiseSpeed = between(traffic, cfg.speed);
  return {
    id: traffic.nextId,
    along, // metros desde el principio de la ruta
    lane,
    targetLane: null, // carril al que se está cambiando
    offset: traffic.lanes[lane], // metros a la derecha de la línea central
    lateralSpeed: 0, // m/s hacia la derecha mientras cambia de carril
    speed: cruiseSpeed,
    cruiseSpeed,
    laneChangeIn: laneChangeDelay(traffic, cfg),
    look: random(traffic), // de 0 a 1: el dibujo elige con él la forma y el color
    x: 0,
    z: 0,
    heading: 0,
  };
}

function addVehicle(traffic, vehicle) {
  traffic.vehicles.push(vehicle);
  traffic.nextId += 1;
}

/**
 * Crea el tráfico de una ruta con los coches que ya circulan por ella al empezar: los que corresponden a la
 * densidad por delante de la salida, repartidos a partir de `startClearance` metros.
 * @param {object} route ruta (`buildRoute`)
 * @param {object} config CONFIG (`timeTrial.traffic`)
 * @param {() => number} [randomSource] fuente de azar de la partida (por defecto `Math.random`)
 */
export function createTraffic(route, config, randomSource = Math.random) {
  const cfg = config.timeTrial.traffic;
  const density = cfg.density[route.id];
  if (!(density >= 0)) throw new Error(`Ruta sin densidad de tráfico: ${route.id}`);
  const traffic = {
    density, // coches por kilómetro (RN-11)
    lanes: Object.freeze(trafficLanes(route.width, cfg.laneWidth)),
    capacity: cfg.maxVehicles, // como mucho, a la vez
    vehicles: [],
    nextId: 1,
    seed: Math.floor(randomSource() * 4294967296) >>> 0,
  };
  const first = route.start.distance + cfg.startClearance;
  const last = Math.min(route.start.distance + cfg.zone.ahead, route.length - cfg.endMargin);
  const count = Math.min(trafficTargets(density, cfg.zone).ahead, traffic.capacity);
  const spacing = (last - first) / Math.max(count, 1);
  for (let i = 0; i < count && last > first; i++) {
    const vehicle = createVehicle(traffic, first + (i + random(traffic)) * spacing, cfg);
    // Si su carril no cabe, prueba los demás; si ninguno, ese hueco queda libre.
    for (let tries = 0; tries < traffic.lanes.length; tries++) {
      if (fits(traffic, vehicle, null, cfg)) {
        placeVehicle(vehicle, route, cfg);
        addVehicle(traffic, vehicle);
        break;
      }
      vehicle.lane = (vehicle.lane + 1) % traffic.lanes.length;
      vehicle.offset = traffic.lanes[vehicle.lane];
    }
  }
  return traffic;
}

/**
 * Cambios de carril: quien está cambiando se desplaza hacia el nuevo y, al llegar, elige otro crucero y cuándo
 * volverá a cambiar; a quien le toca, empieza si cabe y, si no, lo reintenta poco después.
 */
function steerVehicles(traffic, dt, cfg) {
  const { laneChange } = cfg;
  for (const vehicle of traffic.vehicles) {
    if (vehicle.targetLane !== null) {
      const goal = traffic.lanes[vehicle.targetLane];
      const direction = Math.sign(goal - vehicle.offset);
      const reach = laneChange.lateralSpeed * dt;
      if (Math.abs(goal - vehicle.offset) <= reach) {
        Object.assign(vehicle, { offset: goal, lane: vehicle.targetLane, targetLane: null, lateralSpeed: 0 });
        vehicle.laneChangeIn = laneChangeDelay(traffic, cfg);
        vehicle.cruiseSpeed = between(traffic, cfg.speed);
      } else {
        vehicle.offset += direction * reach;
        vehicle.lateralSpeed = direction * laneChange.lateralSpeed;
      }
      continue;
    }
    vehicle.laneChangeIn -= dt;
    if (vehicle.laneChangeIn > 0) continue;
    const side = random(traffic) < 0.5 ? -1 : 1;
    const inRange = (lane) => lane >= 0 && lane < traffic.lanes.length;
    const targetLane = inRange(vehicle.lane + side) ? vehicle.lane + side : vehicle.lane - side;
    if (fits(traffic, { along: vehicle.along, lane: vehicle.lane, targetLane }, vehicle, cfg)) {
      vehicle.targetLane = targetLane;
    } else {
      vehicle.laneChangeIn = laneChange.retryDelay;
    }
  }
}

/**
 * Avance por la ruta, del primero al último: cada coche se acerca a su crucero, no se acerca a menos de
 * `minHeadway` del que lleva delante en su carril y no avanza hasta donde cerraría la calzada con los que irían a
 * la par (entonces se queda detrás de ellos, como mucho donde estaba). Nunca retrocede ni pasa de `end`.
 */
function moveVehicles(traffic, dt, cfg, end) {
  const order = [...traffic.vehicles].sort((a, b) => b.along - a.along);
  const moved = [];
  for (const vehicle of order) {
    const from = vehicle.along;
    const speed = vehicle.speed + Math.max(-cfg.acceleration * dt, Math.min(cfg.acceleration * dt, vehicle.cruiseSpeed - vehicle.speed));
    let to = Math.min(from + speed * dt, end);
    const mask = laneMask(vehicle);
    for (const leader of moved) {
      if ((laneMask(leader) & mask) !== 0) to = Math.min(to, leader.along - cfg.minHeadway);
    }
    to = Math.max(to, from);
    if (to > from && !passableAt(traffic, vehicle, to, cfg)) {
      // El sitio más adelantado que no cierra la calzada: justo detrás de alguno de los que ya han avanzado.
      const options = moved
        .map((leader) => leader.along - cfg.passSpan)
        .filter((along) => along > from && along < to)
        .sort((a, b) => b - a);
      to = options.find((along) => passableAt(traffic, vehicle, along, cfg)) ?? from;
    }
    vehicle.along = to;
    vehicle.speed = (to - from) / dt;
    moved.push(vehicle);
  }
}

/**
 * Retira los coches que han salido de la zona del jugador o han llegado al final de la ruta, pero solo cuando ya
 * no los ve (RN-12): mientras tanto siguen en la calzada.
 */
function retireVehicles(traffic, viewer, along, limits, config) {
  const { zone } = config.timeTrial.traffic;
  const retired = [];
  traffic.vehicles = traffic.vehicles.filter((vehicle) => {
    const away = vehicle.along < along - zone.behind || vehicle.along > along + zone.ahead || vehicle.along >= limits.end;
    const retire = away && isHiddenFrom(viewer, vehicle, limits.radius, config);
    if (retire) retired.push(vehicle);
    return !retire;
  });
  return retired;
}

/**
 * Repone los coches que faltan en la zona del jugador para la densidad de la ruta (sin pasar de esa cuenta entre
 * las dos partes): por delante si allí faltan y, si no, por detrás, en sitios al azar de esa parte; solo donde no
 * los ve, donde caben y sin cerrar la calzada. Prueba como mucho `spawnAttempts` sitios por paso.
 */
function replenish(traffic, track, viewer, along, limits, config) {
  const cfg = config.timeTrial.traffic;
  const targets = trafficTargets(traffic.density, cfg.zone);
  const added = [];
  for (let attempt = 0; attempt < cfg.spawnAttempts && traffic.vehicles.length < traffic.capacity; attempt++) {
    const ahead = traffic.vehicles.filter((v) => v.along >= along && v.along <= along + cfg.zone.ahead).length;
    const behind = traffic.vehicles.filter((v) => v.along < along && v.along >= along - cfg.zone.behind).length;
    if (ahead + behind >= targets.ahead + targets.behind) break;
    const spot = ahead < targets.ahead
      ? along + random(traffic) * cfg.zone.ahead
      : along - random(traffic) * cfg.zone.behind;
    const vehicle = createVehicle(traffic, spot, cfg);
    if (spot < limits.start || spot > limits.end) continue;
    placeVehicle(vehicle, track, cfg);
    if (isHiddenFrom(viewer, vehicle, limits.radius, config) && fits(traffic, vehicle, null, cfg)) {
      addVehicle(traffic, vehicle);
      added.push(vehicle);
    }
  }
  return added;
}

/**
 * Avanza el tráfico `dt` segundos de tiempo activo; lo modifica en el sitio. Con `dt` cero (cuenta atrás) no hace
 * nada, y en la pausa no se llama.
 * @param {ReturnType<typeof createTraffic>} traffic
 * @param {object} track ruta
 * @param {{x: number, z: number, heading: number, progress: {lapPosition: number}}} viewer coche del jugador
 * @param {number} dt segundos
 * @param {object} config CONFIG
 * @returns {{added: object[], retired: object[]}} los coches que aparecen y los que se retiran en este paso, donde
 *   estaban al hacerlo (los usan las pruebas)
 */
export function stepTraffic(traffic, track, viewer, dt, config) {
  if (!(dt > 0)) return { added: [], retired: [] };
  const cfg = config.timeTrial.traffic;
  const { car } = config.race;
  const limits = { start: car.length, end: track.length - cfg.endMargin, radius: Math.hypot(car.length, car.width) / 2 };
  steerVehicles(traffic, dt, cfg);
  moveVehicles(traffic, dt, cfg, limits.end);
  for (const vehicle of traffic.vehicles) placeVehicle(vehicle, track, cfg);
  const along = viewer.progress.lapPosition;
  const retired = retireVehicles(traffic, viewer, along, limits, config);
  const added = replenish(traffic, track, viewer, along, limits, config);
  return { added, retired };
}
