// Datos del minimapa (RF-049, RF-050, RF-012 parcial; en contrarreloj, RF-071 y RF-063 parcial): transformación
// de las coordenadas del circuito o de la ruta a las del dibujo, trazado, puertas de la ruta y marcadores de los
// coches. Lógica pura, sin Three.js ni DOM (RNF-05).
//
// Es una vista desde arriba con orientación fija (no gira con el coche): la +X del circuito va a la derecha y
// la +Z hacia abajo. Así no queda en espejo: girar a la derecha en la pista es girar a la derecha en el mapa.
// Las unidades del dibujo son las de un cuadrado de `size` de lado, con `y` hacia abajo; el tamaño en
// pantalla lo decide la interfaz.
import { isOpenTrack, rightOf } from './track.js';

/**
 * Transformación que encaja el rectángulo `bounds` del circuito, centrado y con la misma escala en los dos
 * ejes, en un cuadrado de `size` unidades dejando al menos `padding` por cada lado.
 * @param {{minX: number, maxX: number, minZ: number, maxZ: number}} bounds
 * @param {{size: number, padding: number}} view
 * @returns {{scale: number, toMap: (x: number, z: number) => {x: number, y: number}}} `scale` en unidades
 *   del dibujo por metro
 */
export function createMinimapTransform(bounds, { size, padding }) {
  const scale = (size - 2 * padding) / Math.max(bounds.maxX - bounds.minX, bounds.maxZ - bounds.minZ);
  const centerX = (bounds.minX + bounds.maxX) / 2;
  const centerZ = (bounds.minZ + bounds.maxZ) / 2;
  return Object.freeze({
    scale,
    toMap: (x, z) => ({ x: size / 2 + (x - centerX) * scale, y: size / 2 + (z - centerZ) * scale }),
  });
}

/**
 * Lo que no cambia del minimapa durante una partida. Se encaja el límite exterior del circuito o de la ruta
 * (`race.scenery.bounds`), del que ningún coche puede salir: así el trazado nunca se recorta y un coche
 * fuera de la calzada sigue dibujado en su sitio real.
 *
 * En una ruta abierta de contrarreloj (RF-071, RF-063 parcial) la línea no se cierra y se añaden sus puertas: una
 * raya por checkpoint, en orden, y la de la meta, que cruzan la calzada dibujada y sobresalen `gates.overhang`
 * unidades por cada lado. En un circuito los checkpoints no se ven (como en la pista), así que no hay puertas.
 * @param {{track: {points: Array<{x: number, z: number}>, width: number, closed: boolean,
 *   checkpoints: Array<object>, finish: object}, scenery: {bounds: object}}} race
 * @param {{size: number, padding: number, road: {minWidth: number}, gates: {overhang: number}}} minimapConfig
 *   sección `ui.minimap` de CONFIG
 * @returns {{size: number, transform: ReturnType<typeof createMinimapTransform>,
 *   road: Array<{x: number, y: number}>, roadWidth: number, closed: boolean,
 *   gates: Array<{kind: 'checkpoint'|'finish', from: {x: number, y: number}, to: {x: number, y: number}}>}}
 *   `road` es la línea central (un polígono cerrado si `closed`)
 */
export function buildMinimapLayout(race, { size, padding, road, gates }) {
  const { track } = race;
  const transform = createMinimapTransform(race.scenery.bounds, { size, padding });
  const roadWidth = Math.max(track.width * transform.scale, road.minWidth);
  const open = isOpenTrack(track);
  const halfLength = roadWidth / 2 + gates.overhang;
  const gateLine = (kind, gate) => {
    const center = transform.toMap(gate.x, gate.z);
    // Sin espejo ni giro: la derecha del recorrido en la pista es la derecha en el dibujo.
    const right = rightOf(gate.heading);
    return Object.freeze({
      kind,
      from: { x: center.x - right.x * halfLength, y: center.y - right.z * halfLength },
      to: { x: center.x + right.x * halfLength, y: center.y + right.z * halfLength },
    });
  };
  return Object.freeze({
    size,
    transform,
    road: track.points.map(({ x, z }) => transform.toMap(x, z)),
    roadWidth,
    closed: !open,
    gates: Object.freeze(open
      ? [...track.checkpoints.map((gate) => gateLine('checkpoint', gate)), gateLine('finish', track.finish)]
      : []),
  });
}

/**
 * Un marcador por participante en su posición real de este instante (un coche destruido está donde chocó
 * hasta que reaparece). El del jugador va el último, para dibujarlo por encima de los demás.
 * @param {{participants: Array<{id: string, isPlayer: boolean, x: number, z: number}>}} race
 * @param {ReturnType<typeof createMinimapTransform>} transform
 * @returns {Array<{id: string, isPlayer: boolean, x: number, y: number}>}
 */
export function minimapMarkers(race, transform) {
  return [...race.participants]
    .sort((a, b) => Number(a.isPlayer) - Number(b.isPlayer))
    .map(({ id, isPlayer, x, z }) => ({ id, isPlayer, ...transform.toMap(x, z) }));
}
