// Escena real con un renderizador y una ventana falsos, y seguimiento de los recursos liberados (RNF-04). No es
// una prueba (no termina en `.test.js`).
import { BufferGeometry, Material, Object3D, Texture } from 'three';
import { CONFIG } from '../../src/config/config.js';
import { SceneRenderer } from '../../src/render/sceneRenderer.js';

/**
 * Memoria que tendría ocupada la GPU, contada como `WebGLRenderer.info.memory`: un recurso cuenta desde el
 * primer `render` en que aparece en la escena hasta que avisa de su `dispose()`. Las mallas instanciadas son
 * las de las partículas de los efectos de destrucción.
 */
function createGpuMemory() {
  const live = { geometries: new Set(), materials: new Set(), textures: new Set(), instancedMeshes: new Set() };
  const onDispose = ({ target }) => {
    for (const kind of Object.values(live)) kind.delete(target);
  };
  const upload = (kind, resource) => {
    if (kind.has(resource)) return;
    kind.add(resource);
    resource.addEventListener('dispose', onDispose); // el mismo escucha no se añade dos veces
  };
  // Lo último subido de cada objeto, para no repasar en cada fotograma lo que no ha cambiado. Si se libera
  // un recurso de un objeto que sigue en escena, se vuelve a subir, como haría `WebGLRenderer`.
  const uploaded = new WeakMap();
  const isCurrent = (object) => {
    const last = uploaded.get(object);
    return last !== undefined && last.geometry === object.geometry && last.material === object.material && !last.stale;
  };
  return {
    upload(scene) {
      scene.traverse((object) => {
        if (isCurrent(object)) return;
        const found = []; // [clase, recurso] de este objeto
        if (object.isInstancedMesh) found.push([live.instancedMeshes, object]);
        if (object.geometry) found.push([live.geometries, object.geometry]);
        for (const material of [object.material].flat().filter(Boolean)) {
          found.push([live.materials, material]);
          for (const value of Object.values(material)) if (value instanceof Texture) found.push([live.textures, value]);
        }
        for (const [kind, resource] of found) upload(kind, resource);
        const entry = { geometry: object.geometry, material: object.material, stale: false };
        // Cualquier `dispose()` de uno de sus recursos obliga a repasarlo en el siguiente dibujo.
        for (const [, resource] of found) resource.addEventListener('dispose', () => (entry.stale = true));
        uploaded.set(object, entry);
      });
    },
    /** Cuántos recursos de cada clase siguen ocupando memoria. */
    counts() {
      return Object.fromEntries(Object.entries(live).map(([name, kind]) => [name, kind.size]));
    },
  };
}

/**
 * @param {{renderConfig?: object}} [options] `renderConfig`: sección `render` de CONFIG (por defecto, la real)
 */
export function createHarness({ renderConfig = CONFIG.render } = {}) {
  let scene = null;
  const memory = createGpuMemory();
  const log = { renderDisposed: 0, listeners: new Set(), memory };
  const renderer = {
    setPixelRatio() {},
    setSize() {},
    render(renderedScene, camera) {
      scene = renderedScene;
      log.camera = camera; // la cámara del último dibujo (posición, punto de mira y campo de visión)
      memory.upload(renderedScene);
    },
    dispose() { log.renderDisposed++; },
  };
  const viewport = {
    width: () => 800,
    height: () => 600,
    pixelRatio: () => 1,
    onResize: (listener) => {
      log.listeners.add(listener);
      return () => log.listeners.delete(listener);
    },
  };
  const sceneRenderer = new SceneRenderer(renderer, viewport, renderConfig, CONFIG.cars.models);
  sceneRenderer.render(); // da acceso a la escena que se ha creado
  return { sceneRenderer, scene, log };
}

/**
 * Marca de los contadores globales de Three.js: cada geometría, material, textura u objeto 3D (mallas y
 * grupos) que se crea recibe el identificador siguiente. Las marcas crean un objeto de cada clase para leerlo.
 */
export function creationMark() {
  return {
    geometries: new BufferGeometry().id,
    materials: new Material().id,
    textures: new Texture().id,
    objects: new Object3D().id,
  };
}

/** Cuántos objetos de cada clase se han creado entre dos marcas (sin contar los de la propia marca). */
export function createdBetween(before, after) {
  return Object.fromEntries(Object.keys(before).map((kind) => [kind, after[kind] - before[kind] - 1]));
}

// Todo recurso con `dispose()` que cuelga de un grupo: geometrías, materiales y las texturas de estos.
export function resourcesOf(group) {
  const resources = new Set();
  group.traverse((object) => {
    if (object.geometry) resources.add(object.geometry);
    for (const material of [object.material].flat().filter(Boolean)) {
      resources.add(material);
      for (const value of Object.values(material)) if (value instanceof Texture) resources.add(value);
    }
  });
  return resources;
}

// Cuenta las llamadas a `dispose()` de cada recurso.
export function trackDisposals(resources, calls = new Map()) {
  for (const resource of resources) {
    calls.set(resource, 0);
    const original = resource.dispose.bind(resource);
    resource.dispose = () => {
      calls.set(resource, calls.get(resource) + 1);
      original();
    };
  }
  return calls;
}

export const allDisposed = (calls) => [...calls.values()].every((count) => count > 0);
export const noneDisposed = (calls) => [...calls.values()].every((count) => count === 0);
export const raceGroups = (scene) => scene.children.filter((child) => child.isGroup);
