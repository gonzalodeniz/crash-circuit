// Escena real con un renderizador y una ventana falsos, y seguimiento de los recursos liberados (RNF-04). No es
// una prueba (no termina en `.test.js`).
import { Texture } from 'three';
import { CONFIG } from '../../src/config/config.js';
import { SceneRenderer } from '../../src/render/sceneRenderer.js';

export function createHarness() {
  let scene = null;
  const log = { renderDisposed: 0, listeners: new Set() };
  const renderer = {
    setPixelRatio() {},
    setSize() {},
    render(renderedScene) { scene = renderedScene; },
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
  const sceneRenderer = new SceneRenderer(renderer, viewport, CONFIG.render, CONFIG.cars.models);
  sceneRenderer.render(); // da acceso a la escena que se ha creado
  return { sceneRenderer, scene, log };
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
