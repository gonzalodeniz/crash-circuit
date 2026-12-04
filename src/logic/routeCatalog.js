// Catálogo de rutas del modo Contrarreloj (RF-062, RF-063, RN-11). Lógica pura: no importa Three.js ni el DOM
// (RNF-05). Las rutas solo difieren en el trazado y su entorno: la dificultad nunca sale del coche (RN-07, RN-11).
import { buildRoute, routeSectionCount } from './track.js';

/**
 * Rutas del catálogo, en el orden en que se muestran, con los valores comunes ya aplicados: los tipos de
 * obstáculo y la holgura mínima de los circuitos (`tracks.common`), los de `timeTrial.common` y el número de
 * tramos (`timeTrial.sectionCount`).
 */
export function routeDefinitions(config) {
  const { obstacleTypes, minObstacleGap } = config.tracks.common;
  const { common, sectionCount, routes } = config.timeTrial;
  return routes.map((route) => ({ obstacleTypes, minObstacleGap, ...common, sectionCount, ...route }));
}

/** Definición de la ruta con ese identificador, o `undefined` si no existe. */
export function findRouteDefinition(config, id) {
  return routeDefinitions(config).find((definition) => definition.id === id);
}

/** Definición de la ruta con ese identificador; lanza un error si no existe. */
export function requireRouteDefinition(config, id) {
  const definition = findRouteDefinition(config, id);
  if (!definition) throw new Error(`Ruta desconocida: ${id}`);
  return definition;
}

/**
 * Datos básicos de una ruta para la selección (RF-062): nombre, dificultad, anchura, longitud de la salida a la
 * meta en metros y número de tramos. Construye la ruta para medirla.
 */
export function routeSummary(config, id) {
  const definition = requireRouteDefinition(config, id);
  const route = buildRoute(definition);
  return {
    id: definition.id,
    name: definition.name,
    difficulty: definition.difficulty,
    width: definition.width,
    length: route.finish.distance - route.start.distance,
    sections: routeSectionCount(route),
  };
}

/** Datos básicos de las cuatro rutas, en el orden del catálogo. */
export function routeSummaries(config) {
  return config.timeTrial.routes.map((route) => routeSummary(config, route.id));
}
