// Renderizado con Three.js. Solo dibuja; no contiene lógica de competición (RNF-05).
import {
  AmbientLight,
  BufferAttribute,
  BufferGeometry,
  Color,
  BoxGeometry,
  CylinderGeometry,
  DataTexture,
  DirectionalLight,
  DodecahedronGeometry,
  Euler,
  Fog,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  NearestFilter,
  PerspectiveCamera,
  PlaneGeometry,
  Quaternion,
  RGBAFormat,
  Scene,
  SRGBColorSpace,
  Vector3,
} from 'three';
import { isOpenTrack, rightOf } from '../logic/track.js';
import { ParticipantStatus } from '../logic/race.js';
import { createSky, createWorld } from './arcadeWorld.js';
import { createCarMesh } from './carMesh.js';
import { createDamageVisuals } from './damageVisuals.js';
import { createDestructionEffects } from './destructionEffects.js';
import { createRoadMarks } from './roadMarks.js';
import { createTrafficMeshes, trafficLook } from './trafficMeshes.js';
import { skyDirection } from './worldLayout.js';

export class SceneRenderer {
  #config;
  #carModels;
  #renderer;
  #scene;
  #camera;
  // Todo lo que pertenece a la carrera actual y se libera al salir de ella (RNF-04).
  #raceGroup = null;
  #raceDisposables = [];
  #carMeshes = new Map();
  #carDamage = new Map();
  #destructionEffects = null;
  #traffic = null; // mallas del tráfico de una ruta (`trafficMeshes.js`), o `null` en un circuito
  #trafficWreckIds = new Set(); // restos de tráfico con efecto de destrucción anotado (`traffic-<id>`)
  #raceSky = null; // cielo de la carrera (`arcadeWorld.js`), que acompaña a la cámara
  // Vista previa de la selección: plataforma fija y coche giratorio, con recursos aparte (RNF-04).
  #previewGroup = null;
  #previewDisposables = [];
  #previewCar = null;
  #previewCarDisposables = [];
  #previewSky = null;
  #viewport;
  #removeResizeListener;

  /**
   * El renderizador y la ventana llegan por parámetro (el renderizador lo crea `main.js` y la ventana, `game.js`) para que la escena se pueda
   * construir y probar en Node, con un renderizador falso, sin WebGL ni DOM.
   * @param {object} renderer renderizador de Three.js (`WebGLRenderer`) o uno con `setPixelRatio`, `setSize`, `render` y `dispose`
   * @param {{width: () => number, height: () => number, pixelRatio: () => number, onResize: (listener: () => void) => () => void}} viewport
   *   tamaño y densidad de píxeles de la ventana, y registro del aviso de cambio de tamaño (devuelve la función que lo quita)
   * @param {object} renderConfig sección `render` de CONFIG
   * @param {Array<{id: string, appearance: object}>} carModels catálogo de modelos (`cars.models` de CONFIG)
   */
  constructor(renderer, viewport, renderConfig, carModels) {
    this.#config = renderConfig;
    this.#carModels = carModels;
    this.#viewport = viewport;

    this.#renderer = renderer;
    this.#renderer.setPixelRatio(Math.min(viewport.pixelRatio(), renderConfig.maxPixelRatio));

    this.#scene = new Scene();
    // Fuera de la carrera y de la vista previa (menú) solo se ve el fondo, del color del horizonte.
    this.#scene.background = new Color(renderConfig.style.palette.skyHorizon);

    const cam = renderConfig.camera;
    this.#camera = new PerspectiveCamera(cam.fov, 1, cam.near, cam.far);
    this.#camera.position.set(...cam.position);
    this.#camera.lookAt(...cam.lookAt);

    // La luz del sol llega desde el mismo rumbo que el sol visible (`style.sun`), pero más alta.
    const { light, sun: sunLook } = renderConfig.style;
    const sun = new DirectionalLight(light.sunColor, light.sunIntensity);
    const toSun = skyDirection(sunLook.azimuth, light.elevation);
    sun.position.set(toSun.x * light.distance, toSun.y * light.distance, toSun.z * light.distance);
    this.#scene.add(sun);
    this.#scene.add(new AmbientLight(light.ambientColor, light.ambientIntensity));

    this.resize();
    this.#removeResizeListener = viewport.onResize(() => this.resize());
  }

  /** Registra un recurso de la carrera para liberarlo después. */
  #disposable(resource) {
    this.#raceDisposables.push(resource);
    return resource;
  }

  #appearanceOf(carModelId) {
    return this.#carModels.find((model) => model.id === carModelId).appearance;
  }

  /**
   * Crea la escena de la carrera: el mundo arcade (cielo con sol, terreno con playa, mar y vegetación; RF-074),
   * calzada, meta, límites, obstáculos, un coche por participante, con su daño visual, y la reserva de los efectos de
   * destrucción. En una ruta de contrarreloj (abierta) la calzada no se cierra, los checkpoints y la meta tienen un
   * arco visible (RF-063), hay niebla a lo lejos (`render.routeFog`, del color del horizonte) y se dibuja el tráfico
   * (RF-068). Si ya había una, la libera antes.
   * @param {{track: object, scenery: object, participants: object[], car: {length: number, width: number},
   *   traffic?: object}} race estado de la carrera (lógica)
   */
  buildRace(race) {
    this.disposeRace();
    const { road, layers, style } = this.#config;
    this.#raceGroup = new Group();

    this.#raceSky = createSky(style);
    this.#raceDisposables.push(...this.#raceSky.disposables);
    this.#raceGroup.add(this.#raceSky.mesh);
    this.#raceSky.follow(this.#camera.position.toArray());
    const world = createWorld(race.track, race.scenery, this.#config);
    this.#raceDisposables.push(...world.disposables);
    this.#raceGroup.add(world.group);

    // Borde blanco (más ancho y ligeramente más bajo) y calzada encima.
    this.#addRibbon(race.track, race.track.width + road.borderExtra * 2, layers.border, road.borderColor);
    this.#addRibbon(race.track, race.track.width, layers.road, road.color);
    // Bordillo y línea central, que pasan rápido bajo la cámara (RF-075).
    const marks = createRoadMarks(race.track, this.#config);
    this.#raceDisposables.push(...marks.disposables);
    this.#raceGroup.add(marks.group);
    const finishTexture = this.#addFinishLine(race.track);
    if (isOpenTrack(race.track)) {
      this.#addRouteGates(race.track, finishTexture);
      const { near, far } = this.#config.routeFog;
      this.#scene.fog = new Fog(style.palette.skyHorizon, near, far);
    }
    this.#addScenery(race.scenery);
    if (race.traffic) this.#addTraffic(race);

    this.#addDestructionEffects(race.car);
    for (const participant of race.participants) this.#addCar(participant, race);
    this.#scene.add(this.#raceGroup);
  }

  // Efectos de destrucción (RF-037), compartidos por todos los coches y liberados con la carrera.
  #addDestructionEffects(dimensions) {
    const { destructionEffect, car, layers } = this.#config;
    this.#destructionEffects = createDestructionEffects(dimensions, destructionEffect, {
      wheelColor: car.wheelColor,
      ground: layers.road,
    });
    this.#raceDisposables.push(...this.#destructionEffects.disposables);
    this.#raceGroup.add(this.#destructionEffects.group);
  }

  // Tráfico de la ruta (RF-068): una reserva fija para `race.traffic.capacity` coches, liberada con la carrera.
  #addTraffic(race) {
    this.#traffic = createTrafficMeshes(race.car, this.#config, race.traffic.capacity);
    this.#raceDisposables.push(...this.#traffic.disposables);
    this.#raceGroup.add(this.#traffic.group);
    this.updateTraffic(race.traffic);
  }

  /**
   * Coloca los coches de tráfico y los restos de los destruidos donde los ha dejado la lógica (`race.traffic`) y
   * anota el efecto de destrucción de cada resto (RF-069), con los colores de su coche. Sin tráfico no hace nada.
   */
  updateTraffic(traffic) {
    if (!this.#traffic) return;
    this.#traffic.update(traffic.vehicles, traffic.wrecks);
    const effects = this.#destructionEffects;
    if (!effects || (traffic.wrecks.length === 0 && this.#trafficWreckIds.size === 0)) return;
    const { cabinColor } = this.#config.traffic;
    const shown = new Set();
    for (const { id, look, x, z, heading, wreck } of traffic.wrecks) {
      const key = `traffic-${id}`;
      const { color } = trafficLook(look, this.#config.traffic);
      effects.track({ id: key, x, z, heading, wreck }, { bodyColor: color, cabinColor, accentColor: color });
      shown.add(key);
    }
    // Los restos retirados dejan de mostrar su efecto.
    for (const key of this.#trafficWreckIds) {
      if (!shown.has(key)) effects.track({ id: key, wreck: null }, null);
    }
    this.#trafficWreckIds = shown;
  }

  // Cinta plana siguiendo la línea central, con la anchura indicada y a la altura `y`. En un circuito se cierra
  // sobre sí misma; en una ruta empieza en el primer punto y acaba en el último.
  #addRibbon(track, width, y, color) {
    const count = track.points.length;
    const open = isOpenTrack(track);
    const positions = new Float32Array(count * 2 * 3);
    const indices = [];
    for (let i = 0; i < count; i++) {
      const heading = track.headings[i];
      // La normal de un vértice es la media de los rumbos de sus dos tramos vecinos (el primero de una ruta solo
      // tiene uno).
      const previous = open && i === 0 ? heading : track.headings[(i - 1 + count) % count];
      const mean = Math.atan2(Math.sin(heading) + Math.sin(previous), Math.cos(heading) + Math.cos(previous));
      const right = rightOf(mean);
      const point = track.points[i];
      const half = width / 2;
      positions.set([point.x - right.x * half, y, point.z - right.z * half], i * 6);
      positions.set([point.x + right.x * half, y, point.z + right.z * half], i * 6 + 3);
      if (open && i === count - 1) break; // la ruta no vuelve al principio
      const next = (i + 1) % count; // en un circuito, el último tramo cierra la cinta con el primero
      indices.push(i * 2, i * 2 + 1, next * 2, i * 2 + 1, next * 2 + 1, next * 2);
    }
    const geometry = this.#disposable(new BufferGeometry());
    geometry.setAttribute('position', new BufferAttribute(positions, 3));
    // Orden de vértices tal que la cara visible mira hacia arriba (Y+).
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    const material = this.#disposable(new MeshStandardMaterial({ color }));
    this.#raceGroup.add(new Mesh(geometry, material));
  }

  // Línea de meta a cuadros, atravesada en la calzada en el punto de meta. Devuelve su textura, que reutiliza la
  // pancarta de la meta de una ruta.
  #addFinishLine(track) {
    const { finishLine } = this.#config.road;
    const columns = finishLine.checkerColumns;
    const rows = finishLine.checkerRows;
    const data = new Uint8Array(columns * rows * 4);
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        const value = (row + column) % 2 === 0 ? finishLine.lightShade : finishLine.darkShade;
        data.set([value, value, value, 255], (row * columns + column) * 4);
      }
    }
    const texture = this.#disposable(new DataTexture(data, columns, rows, RGBAFormat));
    texture.colorSpace = SRGBColorSpace;
    texture.magFilter = NearestFilter;
    texture.minFilter = NearestFilter;
    texture.needsUpdate = true;

    const geometry = this.#disposable(new PlaneGeometry(track.width, finishLine.depth));
    const material = this.#disposable(new MeshStandardMaterial({ map: texture }));
    const mesh = new Mesh(geometry, material);
    mesh.rotation.x = -Math.PI / 2;
    // Con rotation.y = rumbo, el ancho del plano (eje X) queda atravesado respecto al avance.
    mesh.rotation.order = 'YXZ';
    mesh.rotation.y = track.finish.heading;
    mesh.position.set(track.finish.x, this.#config.layers.finishLine, track.finish.z);
    this.#raceGroup.add(mesh);
    return texture;
  }

  // Puertas visibles de una ruta (RF-063): cada checkpoint, una franja de color de lado a lado de la calzada y un
  // arco con una pancarta del mismo color; la meta, ya pintada a cuadros, un arco con la pancarta a cuadros. Todas
  // comparten geometrías y materiales, y se liberan con la carrera.
  #addRouteGates(track, finishTexture) {
    const gates = this.#config.routeGates;
    const group = new Group();
    group.name = 'route-gates';
    const span = track.width + 2 * gates.postWidth; // los postes quedan justo fuera de la calzada
    const stripeGeometry = this.#disposable(new PlaneGeometry(track.width, gates.stripeDepth));
    const postGeometry = this.#disposable(new BoxGeometry(gates.postWidth, gates.postHeight, gates.postWidth));
    const bannerGeometry = this.#disposable(new BoxGeometry(span + gates.postWidth, gates.bannerHeight, gates.bannerThickness));
    const postMaterial = this.#disposable(new MeshStandardMaterial({ color: gates.postColor }));
    const checkpointMaterial = this.#disposable(new MeshStandardMaterial({ color: gates.checkpointColor }));
    const finishMaterial = this.#disposable(new MeshStandardMaterial({ map: finishTexture }));

    const addArch = (gate, bannerMaterial) => {
      const arch = new Group();
      arch.position.set(gate.x, 0, gate.z);
      arch.rotation.y = gate.heading; // el eje X local queda atravesado en la calzada
      for (const side of [-1, 1]) {
        const post = new Mesh(postGeometry, postMaterial);
        post.position.set((side * span) / 2, gates.postHeight / 2, 0);
        arch.add(post);
      }
      const banner = new Mesh(bannerGeometry, bannerMaterial);
      banner.position.y = gates.postHeight - gates.bannerHeight / 2;
      arch.add(banner);
      group.add(arch);
    };
    for (const checkpoint of track.checkpoints) {
      const stripe = new Mesh(stripeGeometry, checkpointMaterial);
      stripe.rotation.order = 'YXZ';
      stripe.rotation.set(-Math.PI / 2, checkpoint.heading, 0);
      stripe.position.set(checkpoint.x, this.#config.layers.finishLine, checkpoint.z);
      group.add(stripe);
      addArch(checkpoint, checkpointMaterial);
    }
    addArch(track.finish, finishMaterial);
    this.#raceGroup.add(group);
  }

  // Límite exterior y obstáculos (RF-015), tal y como los da la lógica. Los obstáculos se dibujan con mallas
  // instanciadas, una por material (rocas y cada color de neumáticos): las llamadas de dibujo no crecen con el
  // número de obstáculos del circuito (RNF-03).
  #addScenery({ bounds, obstacles }) {
    const group = new Group();
    group.name = 'scenery';
    this.#addLimits(group, bounds);

    const { tyres, rock } = this.#config.obstacles;
    const layerHeight = tyres.height / tyres.layers;
    const rocks = [];
    const tyreLayers = tyres.colors.map(() => []);
    obstacles.forEach((obstacle, index) => {
      if (obstacle.type === 'rock') {
        const height = obstacle.radius * rock.heightRatio;
        // Giro distinto en cada roca para que no parezcan iguales.
        rocks.push({ x: obstacle.x, y: height / 2, z: obstacle.z, turn: index, scale: [obstacle.radius, height, obstacle.radius] });
        return;
      }
      for (let layer = 0; layer < tyres.layers; layer++) {
        tyreLayers[index % tyres.colors.length].push({
          x: obstacle.x, y: layerHeight * (layer + 0.5), z: obstacle.z, turn: 0, scale: [obstacle.radius, 1, obstacle.radius],
        });
      }
    });

    const layerGeometry = new CylinderGeometry(1, 1, layerHeight * (1 - tyres.layerGapRatio), tyres.segments);
    this.#addInstances(group, 'tyres', layerGeometry, tyres.colors.map((color) => new MeshStandardMaterial({ color })), tyreLayers);
    const rockMaterial = new MeshStandardMaterial({ color: rock.color, flatShading: true });
    this.#addInstances(group, 'rocks', new DodecahedronGeometry(1), [rockMaterial], [rocks]);
    this.#raceGroup.add(group);
  }

  // Una malla instanciada por material, con una instancia por pieza (`{x, y, z, turn, scale}`). Los materiales
  // sin piezas no se dibujan. Todo se libera con la carrera.
  #addInstances(group, name, geometry, materials, piecesByMaterial) {
    this.#disposable(geometry);
    const matrix = new Matrix4();
    const rotation = new Quaternion();
    const euler = new Euler();
    const position = new Vector3();
    const scale = new Vector3();
    materials.forEach((material, m) => {
      this.#disposable(material);
      const pieces = piecesByMaterial[m];
      if (pieces.length === 0) return;
      const mesh = this.#disposable(new InstancedMesh(geometry, material, pieces.length));
      mesh.name = name;
      pieces.forEach(({ x, y, z, turn, scale: [sx, sy, sz] }, i) => {
        rotation.setFromEuler(euler.set(0, turn, 0));
        mesh.setMatrixAt(i, matrix.compose(position.set(x, y, z), rotation, scale.set(sx, sy, sz)));
      });
      group.add(mesh);
    });
  }

  // Muro exterior: cuatro tramos con la cara interior justo en el límite.
  #addLimits(group, { minX, maxX, minZ, maxZ }) {
    const { color, height, thickness } = this.#config.limits;
    const material = this.#disposable(new MeshStandardMaterial({ color }));
    const wall = (width, depth, x, z) => {
      const mesh = new Mesh(this.#disposable(new BoxGeometry(width, height, depth)), material);
      mesh.position.set(x, height / 2, z);
      group.add(mesh);
    };
    const centerX = (minX + maxX) / 2;
    const centerZ = (minZ + maxZ) / 2;
    const spanX = maxX - minX + 2 * thickness;
    wall(spanX, thickness, centerX, minZ - thickness / 2);
    wall(spanX, thickness, centerX, maxZ + thickness / 2);
    wall(thickness, maxZ - minZ, minX - thickness / 2, centerZ);
    wall(thickness, maxZ - minZ, maxX + thickness / 2, centerZ);
  }

  // Coche del participante con el aspecto de su modelo (RF-002) y su daño visual (RF-034); sus recursos
  // se liberan con la carrera.
  #addCar(participant, race) {
    const appearance = this.#appearanceOf(participant.carModelId);
    const { group, disposables, body } = createCarMesh(race.car, this.#config.car, appearance);
    const damage = createDamageVisuals(race.car, this.#config.damage, body);
    group.add(damage.group);
    this.#raceDisposables.push(...disposables, ...damage.disposables);
    this.#carMeshes.set(participant.id, group);
    this.#carDamage.set(participant.id, damage);
    this.#raceGroup.add(group);
    this.updateCar(participant);
  }

  /**
   * Coloca el coche de un participante en su pose (x, z, rumbo), muestra su daño, si está destruido lo
   * aplasta y anota su efecto de destrucción (RF-037) y, mientras está protegido tras reaparecer, lo hace
   * parpadear (RF-042).
   */
  updateCar(participant) {
    const group = this.#carMeshes.get(participant.id);
    if (!group) return;
    // El parpadeo sale del tiempo que le queda de protección, así que se detiene con la simulación.
    const { blinkPeriod, visibleFraction } = this.#config.protection;
    const { protection } = participant;
    group.visible = !protection || (protection.timeLeft / blinkPeriod) % 1 < visibleFraction;
    group.position.set(participant.x, 0, participant.z);
    group.rotation.y = participant.heading;
    const destroyed = participant.status === ParticipantStatus.DESTRUIDO;
    group.scale.y = destroyed ? this.#config.damage.wreck.heightScale : 1;
    this.#carDamage.get(participant.id).update(participant.damage, destroyed);
    this.#destructionEffects.track(participant, this.#appearanceOf(participant.carModelId));
  }

  /**
   * Muestra en una plataforma el coche del modelo indicado, con su aspecto, y coloca la cámara de la
   * vista previa. Si ya había otro modelo, libera antes su geometría y sus materiales (RNF-04).
   * @param {{length: number, width: number}} dimensions dimensiones del coche (`race.car`)
   * @param {string} modelId identificador del modelo
   */
  showCarPreview(dimensions, modelId) {
    const preview = this.#config.carPreview;
    if (!this.#previewGroup) {
      this.#previewGroup = new Group();
      const { ground, style } = this.#config;
      const groundMesh = new Mesh(
        this.#previewResource(new PlaneGeometry(ground.size, ground.size)),
        this.#previewResource(new MeshStandardMaterial({ color: style.palette.grass })),
      );
      groundMesh.rotation.x = -Math.PI / 2;
      groundMesh.position.y = this.#config.layers.ground;
      const platform = new Mesh(
        this.#previewResource(new CylinderGeometry(preview.platformRadius, preview.platformRadius, preview.platformHeight, preview.platformSegments)),
        this.#previewResource(new MeshStandardMaterial({ color: preview.platformColor })),
      );
      platform.position.y = -preview.platformHeight / 2; // la cara superior queda a y = 0
      this.#previewSky = createSky(style);
      this.#previewDisposables.push(...this.#previewSky.disposables);
      this.#previewGroup.add(this.#previewSky.mesh, groundMesh, platform);
      this.#scene.add(this.#previewGroup);
    }
    this.#disposePreviewCar();
    const { group, disposables } = createCarMesh(dimensions, this.#config.car, this.#appearanceOf(modelId));
    this.#previewCarDisposables = disposables;
    this.#previewCar = group;
    this.#previewGroup.add(group);
    this.setCamera({ position: preview.cameraPosition, target: preview.cameraTarget });
  }

  #previewResource(resource) {
    this.#previewDisposables.push(resource);
    return resource;
  }

  /** Gira el coche de la vista previa `dt` segundos. */
  spinCarPreview(dt) {
    if (this.#previewCar) this.#previewCar.rotation.y += this.#config.carPreview.spinSpeed * dt;
  }

  #disposePreviewCar() {
    if (this.#previewCar) this.#previewGroup.remove(this.#previewCar);
    for (const resource of this.#previewCarDisposables) resource.dispose();
    this.#previewCarDisposables = [];
    this.#previewCar = null;
  }

  /** Libera la vista previa: coche, plataforma y suelo (RNF-04). */
  disposePreview() {
    this.#disposePreviewCar();
    if (this.#previewGroup) this.#scene.remove(this.#previewGroup);
    for (const resource of this.#previewDisposables) resource.dispose();
    this.#previewDisposables = [];
    this.#previewGroup = null;
    this.#previewSky = null;
  }

  /**
   * Coloca la cámara con la posición y el punto de mira calculados por la lógica y, si se indica, el campo de visión
   * (grados; en la carrera lo abre la velocidad, RF-075; si no, el de `render.camera`). El cielo la acompaña.
   */
  setCamera({ position, target, fov = this.#config.camera.fov }) {
    this.#camera.position.set(...position);
    this.#camera.lookAt(...target);
    if (this.#camera.fov !== fov) {
      this.#camera.fov = fov;
      this.#camera.updateProjectionMatrix();
    }
    this.#raceSky?.follow(position);
    this.#previewSky?.follow(position);
  }

  /** Adapta el lienzo y la cámara al tamaño de la ventana. */
  resize() {
    const width = this.#viewport.width();
    const height = this.#viewport.height();
    this.#renderer.setSize(width, height, false);
    this.#camera.aspect = width / height;
    this.#camera.updateProjectionMatrix();
  }

  render() {
    this.#destructionEffects?.draw();
    this.#renderer.render(this.#scene, this.#camera);
  }

  /** Libera geometrías, materiales y texturas de la carrera y la quita de la escena (RNF-04). */
  disposeRace() {
    if (this.#raceGroup) this.#scene.remove(this.#raceGroup);
    for (const resource of this.#raceDisposables) resource.dispose();
    this.#raceDisposables = [];
    this.#carMeshes.clear();
    this.#carDamage.clear();
    this.#destructionEffects = null;
    this.#traffic = null;
    this.#trafficWreckIds = new Set();
    this.#raceSky = null;
    this.#scene.fog = null;
    this.#raceGroup = null;
  }

  /** Libera la carrera, la vista previa y el contexto WebGL (RNF-04). */
  dispose() {
    this.#removeResizeListener();
    this.disposeRace();
    this.disposePreview();
    this.#renderer.dispose();
  }
}
