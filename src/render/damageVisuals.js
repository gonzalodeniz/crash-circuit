// Daño visual de un coche (RF-034). Solo dibuja el daño que decide la lógica (`logic/impact.js`): marcas
// y carrocería ennegrecida, que se quedan hasta el final de la carrera, y chispas y humo que duran lo que
// la reacción al golpe. El coche destruido queda además casi negro. Cada clase de pieza (marcas leves, marcas
// fuertes, chispas y humo) es una sola malla instanciada, así que un coche dañado añade como mucho cuatro llamadas
// de dibujo (RNF-03). No necesita WebGL, así que se puede probar en Node.
import {
  BoxGeometry,
  Color,
  Euler,
  Group,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Quaternion,
  SphereGeometry,
  Vector3,
} from 'three';
import { ImpactSeverity } from '../logic/impact.js';

/** Ángulo áureo (rad): reparte las chispas alrededor del coche sin que se alineen. */
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

/**
 * Crea las piezas del daño de un coche, ocultas hasta que haya golpes.
 * @param {{length: number, width: number}} dimensions dimensiones del coche en metros (`race.car`)
 * @param {object} config sección `render.damage` de CONFIG
 * @param {{material: {color: Color}, bottom: number, height: number}} body carrocería (`createCarMesh`)
 * @returns {{group: Group, disposables: Array<{dispose: () => void}>,
 *   update: (damage: object, destroyed?: boolean) => void}} `group` se añade a la malla del coche; `update`
 *   recibe el `damage` del participante y si está destruido
 */
export function createDamageVisuals({ length, width }, config, body) {
  const disposables = [];
  const disposable = (resource) => {
    disposables.push(resource);
    return resource;
  };
  const group = new Group();
  group.name = 'damage';

  const cleanColor = body.material.color.clone();
  const sootColor = new Color(config.sootColor);

  // Se reutilizan en cada colocación: dibujar el daño no crea objetos.
  const matrix = new Matrix4();
  const position = new Vector3();
  const rotation = new Quaternion();
  const euler = new Euler();
  const scale = new Vector3();
  const place = (mesh, i, [x, y, z], [rx, ry, rz], [sx, sy, sz]) => {
    rotation.setFromEuler(euler.set(rx, ry, rz));
    mesh.setMatrixAt(i, matrix.compose(position.set(x, y, z), rotation, scale.set(sx, sy, sz)));
  };
  // Malla instanciada con `count` piezas como mucho.
  const instanced = (name, geometry, material, count) => {
    const mesh = disposable(new InstancedMesh(geometry, material, count));
    mesh.name = name;
    return mesh;
  };

  // Marcas: cajas de un metro escaladas a su tamaño, fijas en la carrocería.
  const markGeometry = disposable(new BoxGeometry(1, 1, 1));
  const markMaterial = disposable(new MeshStandardMaterial({ color: config.markColor }));
  const marks = {};
  for (const severity of Object.values(ImpactSeverity)) {
    const pieces = config.marks[severity];
    marks[severity] = instanced(`marks-${severity}`, markGeometry, markMaterial, pieces.length);
    pieces.forEach(({ at: [x, y, z], size, turn }, i) => {
      place(marks[severity], i, [x * width, body.bottom + y * body.height, z * length], [0, turn, 0], size);
    });
    group.add(marks[severity]);
  }

  // Chispas y humo se mueven en cada fotograma: la caja envolvente de su primera posición no sirve para
  // descartarlos fuera de la vista.
  const { sparks, smoke } = config;
  const sparkCount = Math.max(...Object.values(ImpactSeverity).map((severity) => sparks[severity].count));
  const sparkMesh = instanced(
    'sparks',
    disposable(new BoxGeometry(1, 1, 1)),
    disposable(new MeshBasicMaterial({ color: sparks.color })),
    sparkCount,
  );
  sparkMesh.frustumCulled = false;

  const smokeMaterial = disposable(
    new MeshBasicMaterial({ color: smoke.color, transparent: true, opacity: smoke.opacity, depthWrite: false }),
  );
  const smokeMesh = instanced('smoke', disposable(new SphereGeometry(smoke.radius, 8, 6)), smokeMaterial, smoke.count);
  smokeMesh.frustumCulled = false;
  group.add(sparkMesh, smokeMesh);

  const top = body.bottom + body.height;

  // Chispas que saltan desde el contorno del coche y vuelven a caer; `progress` va de 0 a 1. Solo se dibujan
  // las `count` primeras.
  function placeSparks({ count, size, spread }, progress) {
    sparkMesh.count = count;
    for (let i = 0; i < count; i++) {
      const angle = i * GOLDEN_ANGLE;
      const reach = spread * progress * (0.5 + (i % 3) / 4);
      const side = size * (1 - progress / 2);
      place(
        sparkMesh,
        i,
        [
          Math.sin(angle) * (width / 2 + reach),
          top * 0.7 + sparks.rise * Math.sin(Math.PI * progress) * ((i % 4) + 1) / 4,
          Math.cos(angle) * (length / 2 + reach),
        ],
        [angle, angle, 0],
        [side, side, side],
      );
    }
    sparkMesh.instanceMatrix.needsUpdate = true;
  }

  // Humo que sale del capó, sube y crece.
  function placeSmoke(progress) {
    for (let i = 0; i < smoke.count; i++) {
      const delay = i / smoke.count; // cada bocanada va algo por detrás de la anterior
      const age = Math.max(0, progress - delay / 2);
      const size = 1 + age * smoke.growth;
      place(
        smokeMesh,
        i,
        [((i % 2) - 0.5) * width * 0.4, top + age * smoke.rise, length * (0.3 - delay * 0.2)],
        [0, 0, 0],
        [size, size, size],
      );
    }
    smokeMesh.instanceMatrix.needsUpdate = true;
  }

  let shown = null;
  let shownDestroyed = false;
  function update(damage, destroyed = false) {
    // El estado de daño es inmutable: si es el mismo y sigue igual de destruido, no hay nada que cambiar.
    if (damage === shown && destroyed === shownDestroyed) return;
    shown = damage;
    shownDestroyed = destroyed;
    marks[ImpactSeverity.LIGHT].visible = damage.worst !== null;
    marks[ImpactSeverity.STRONG].visible = damage.worst === ImpactSeverity.STRONG;
    const darkening = destroyed ? config.wreck.darkening : damage.level * config.maxDarkening;
    body.material.color.copy(cleanColor).lerp(sootColor, darkening);

    sparkMesh.visible = damage.effect !== null;
    smokeMesh.visible = damage.effect === ImpactSeverity.STRONG;
    if (damage.effect === null) return;
    const progress = 1 - damage.effectTime / damage.effectDuration;
    placeSparks(sparks[damage.effect], progress);
    if (smokeMesh.visible) placeSmoke(progress);
  }
  update({ level: 0, worst: null, effect: null });

  return { group, disposables, update };
}
