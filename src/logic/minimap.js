// Datos del minimapa (RF-049, RF-050, RF-012 parcial): transformación de las coordenadas del circuito a las
// del dibujo, trazado y marcadores de los coches. Lógica pura, sin Three.js ni DOM (RNF-05).
//
// Es una vista desde arriba con orientación fija (no gira con el coche): la +X del circuito va a la derecha y
// la +Z hacia abajo. Así no queda en espejo: girar a la derecha en la pista es girar a la derecha en el mapa.
// Las unidades del dibujo son las de un cuadrado de `size` de lado, con `y` hacia abajo; el tamaño en
// pantalla lo decide la interfaz.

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
 * Lo que no cambia del minimapa durante una carrera. Se encaja el límite exterior del circuito
 * (`race.scenery.bounds`), del que ningún coche puede salir: así el trazado nunca se recorta y un coche
 * fuera de la calzada sigue dibujado en su sitio real.
 * @param {{track: {points: Array<{x: number, z: number}>, width: number}, scenery: {bounds: object}}} race
 * @param {{size: number, padding: number, road: {minWidth: number}}} minimapConfig sección `ui.minimap` de CONFIG
 * @returns {{size: number, transform: ReturnType<typeof createMinimapTransform>,
 *   road: Array<{x: number, y: number}>, roadWidth: number}} `road` es la línea central, un polígono cerrado
 */
export function buildMinimapLayout(race, { size, padding, road }) {
  const transform = createMinimapTransform(race.scenery.bounds, { size, padding });
  return Object.freeze({
    size,
    transform,
    road: race.track.points.map(({ x, z }) => transform.toMap(x, z)),
    roadWidth: Math.max(race.track.width * transform.scale, road.minWidth),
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
