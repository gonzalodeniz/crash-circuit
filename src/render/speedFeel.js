// Sensación de velocidad de la cámara de seguimiento (E9, RF-075): el campo de visión se abre con la velocidad y, a
// alta velocidad, la cámara se balancea un poco (#179: despacio y sin girar la imagen). Es solo dibujo: parte de la
// vista que calcula `logic/chaseCamera.js` y de la velocidad del coche, y no cambia nada de la partida (RNF-05). Sin
// Three.js ni DOM, así que se prueba en Node.
import { groundSpeed } from '../logic/hudData.js';
import { rightOf } from '../logic/track.js';

const clamp01 = (value) => Math.min(1, Math.max(0, value));
// Curva suave (smoothstep): 0 en 0, 1 en 1, sin saltos de pendiente en los extremos y siempre creciente.
const smooth = (t) => t * t * (3 - 2 * t);
// Parte del tramo [from, to] recorrida por `ratio`, entre 0 y 1.
const rampOf = (ratio, from, to) => (to > from ? clamp01((ratio - from) / (to - from)) : Number(ratio >= to));

/**
 * Campo de visión (grados) que corresponde a una velocidad: `fov.min` hasta `fov.fromSpeed` × `maxSpeed`, `fov.max`
 * desde `fov.toSpeed` × `maxSpeed` y, entre medias, una curva suave y creciente. La marcha atrás cuenta por su valor
 * absoluto.
 * @param {number} speed m/s
 * @param {number} maxSpeed m/s (`carPerformance.maxSpeed`, la misma para todos los coches)
 * @param {{min: number, max: number, fromSpeed: number, toSpeed: number}} fov `render.speedFeel.fov`
 */
export function speedFov(speed, maxSpeed, fov) {
  const t = smooth(rampOf(Math.abs(speed) / maxSpeed, fov.fromSpeed, fov.toSpeed));
  return fov.min + (fov.max - fov.min) * t;
}

/**
 * Intensidad de la vibración (de 0 a 1) a una velocidad: 0 hasta `shake.fromSpeed` × `maxSpeed` y 1 a la velocidad
 * máxima, con la misma curva suave.
 * @param {number} speed m/s
 * @param {number} maxSpeed m/s
 * @param {{fromSpeed: number}} shake `render.speedFeel.shake`
 */
export function shakeStrength(speed, maxSpeed, shake) {
  return smooth(rampOf(Math.abs(speed) / maxSpeed, shake.fromSpeed, 1));
}

/**
 * Desplazamiento de la cámara por la vibración en el instante `time` (s) con intensidad `strength`: de lado como
 * mucho `shake.side` metros y en vertical como mucho `shake.up`. Cada eje suma dos ondas lentas (`shake.frequencies`,
 * de balanceo), con fases distintas, para que no sea un vaivén regular. Solo depende del tiempo, no de los fotogramas.
 */
export function shakeOffset(time, strength, shake) {
  const [f1, f2] = shake.frequencies;
  const wave = (a, b, phase) => (Math.sin(2 * Math.PI * a * time + phase) + Math.sin(2 * Math.PI * b * time)) / 2;
  return { side: shake.side * strength * wave(f1, f2, 0), up: shake.up * strength * wave(f2, f1, 1.3) };
}

/**
 * Estado de la sensación de velocidad de la cámara durante una carrera.
 * @param {object} speedFeel `render.speedFeel` de CONFIG
 * @param {number} maxSpeed m/s (`carPerformance.maxSpeed`)
 */
export function createSpeedFeel(speedFeel, maxSpeed) {
  const { fov, shake } = speedFeel;
  let currentFov = fov.min;
  let time = 0; // tiempo de la vibración: solo avanza con `dt`, así que se congela en la pausa

  return {
    /** Campo de visión actual (grados). */
    get fov() {
      return currentFov;
    },

    /** Vuelve al estado de un coche parado (al empezar una carrera nueva). */
    reset() {
      currentFov = fov.min;
      time = 0;
    },

    /**
     * Avanza `dt` segundos con el coche `car` y devuelve la vista de la cámara con el campo de visión y la vibración.
     * La vibración desplaza por igual la cámara y su punto de mira: la vista se traslada, no gira (#179). Con
     * `dt` = 0 (pausa) no cambia nada.
     * @param {{position: number[], target: number[]}} view vista de `computeChaseCamera`
     * @param {{heading: number, speed: number, slideX: number, slideZ: number}} car el coche del jugador
     * @param {number} dt segundos
     * @returns {{position: number[], target: number[], fov: number}}
     */
    frame(view, car, dt) {
      const speed = groundSpeed(car);
      const target = speedFov(speed, maxSpeed, fov);
      // Aproximación exponencial: el mismo resultado con cualquier número de fotogramas en el mismo tiempo. Con
      // `response` = 0, sin suavizado.
      const blend = dt <= 0 ? 0 : fov.response > 0 ? 1 - Math.exp(-dt / fov.response) : 1;
      currentFov += (target - currentFov) * blend;
      time += dt;
      const { side, up } = shakeOffset(time, shakeStrength(speed, maxSpeed, shake), shake);
      const right = rightOf(car.heading);
      const shift = ([x, y, z]) => [x + right.x * side, y + up, z + right.z * side];
      return { position: shift(view.position), target: shift(view.target), fov: currentFov };
    },
  };
}
