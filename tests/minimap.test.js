// Minimapa (RF-049, RF-050, RF-012 parcial, RNF-04, RNF-05, RNF-08), sin navegador.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config/config.js';
import { buildMinimapLayout, createMinimapTransform, minimapMarkers } from '../src/logic/minimap.js';
import { ParticipantStatus } from '../src/logic/race.js';
import { pointAtDistance, rightOf } from '../src/logic/track.js';
import { RaceMinimap } from '../src/ui/raceMinimap.js';
import { NONE, openRace, place, step, waitRespawn, wreck } from './helpers/accidents.js';

const MINIMAP = CONFIG.ui.minimap;
const GAS = Object.freeze({ ...NONE, accelerate: true });
const TRACK_IDS = CONFIG.tracks.circuits.map((circuit) => circuit.id);

const layoutOf = (race) => buildMinimapLayout(race, MINIMAP);
const markersOf = (race) => minimapMarkers(race, layoutOf(race).transform);
const playerMarker = (race) => markersOf(race).find((marker) => marker.isPlayer);
const reach = (kind) => kind.radius + kind.outlineWidth / 2;

function assertPoint(actual, expected, label = '') {
  assert.ok(Math.hypot(actual.x - expected.x, actual.y - expected.y) < 1e-9, `${label} ${JSON.stringify(actual)}`);
}

function assertInside(point, margin, label) {
  for (const value of [point.x, point.y]) {
    assert.ok(value >= margin - 1e-9 && value <= MINIMAP.size - margin + 1e-9, `${label}: ${value} fuera del minimapa`);
  }
}

test('la transformación encaja el rectángulo centrado, con la misma escala en los dos ejes y sin espejo', () => {
  const transform = createMinimapTransform({ minX: -100, maxX: 300, minZ: 0, maxZ: 100 }, { size: 220, padding: 10 });
  assert.equal(transform.scale, 0.5);
  assertPoint(transform.toMap(-100, 0), { x: 10, y: 85 });
  assertPoint(transform.toMap(300, 100), { x: 210, y: 135 });
  assertPoint(transform.toMap(100, 50), { x: 110, y: 110 });
});

test('el trazado de los cuatro circuitos cabe entero, con toda su anchura, en el minimapa (RF-049)', () => {
  assert.equal(TRACK_IDS.length, 4);
  for (const trackId of TRACK_IDS) {
    const race = openRace(trackId);
    const layout = layoutOf(race);
    assert.equal(layout.road.length, race.track.points.length, `${trackId}: trazado completo`);
    for (const point of layout.road) assertInside(point, layout.roadWidth / 2, trackId);
    // Aprovecha el espacio: la dimensión mayor del trazado ocupa buena parte del cuadrado.
    const span = (key) => Math.max(...layout.road.map((p) => p[key])) - Math.min(...layout.road.map((p) => p[key]));
    assert.ok(Math.max(span('x'), span('y')) > MINIMAP.size * 0.6, `${trackId}: se ve grande`);
  }
});

test('un coche en cualquier punto del límite exterior sigue entero dentro del minimapa', () => {
  const margin = Math.max(reach(MINIMAP.player), reach(MINIMAP.rival));
  for (const trackId of TRACK_IDS) {
    const race = openRace(trackId);
    const { transform } = layoutOf(race);
    const { minX, maxX, minZ, maxZ } = race.scenery.bounds;
    for (const x of [minX, maxX]) {
      for (const z of [minZ, maxZ]) assertInside(transform.toMap(x, z), margin, trackId);
    }
  }
});

test('un punto de la pista se transforma en el punto correspondiente del minimapa (RF-012)', () => {
  for (const trackId of TRACK_IDS) {
    const race = openRace(trackId);
    const { track } = race;
    const layout = layoutOf(race);
    for (const index of [0, 7, Math.floor(track.points.length / 2), track.points.length - 1]) {
      assertPoint(layout.transform.toMap(track.points[index].x, track.points[index].z), layout.road[index], trackId);
    }
    // Un coche colocado en la línea central queda sobre el trazado dibujado; a un lado, a la distancia a escala.
    const along = track.length * 0.3;
    const center = pointAtDistance(track, along);
    place(race, race.player, along);
    assertPoint(playerMarker(race), layout.transform.toMap(center.x, center.z), trackId);
    const onCenter = playerMarker(race);
    place(race, race.player, along, { lateral: 4 });
    const aside = playerMarker(race);
    const right = rightOf(center.heading);
    assertPoint(
      aside,
      { x: onCenter.x + right.x * 4 * layout.transform.scale, y: onCenter.y + right.z * 4 * layout.transform.scale },
      trackId,
    );
  }
});

test('hay diez marcadores, uno solo del jugador, que va el último para quedar encima (RF-050)', () => {
  const race = openRace();
  const markers = markersOf(race);
  assert.equal(markers.length, 10);
  assert.equal(new Set(markers.map((marker) => marker.id)).size, 10);
  assert.deepEqual(markers.filter((marker) => marker.isPlayer).map((marker) => marker.id), [race.player.id]);
  assert.equal(markers.at(-1).id, race.player.id);
});

test('el marcador del jugador destaca por tamaño y color (RF-050)', () => {
  const { player, rival, padding } = MINIMAP;
  assert.ok(player.radius >= rival.radius * 1.5);
  assert.notEqual(player.color, rival.color);
  assert.ok(padding >= reach(player), 'el margen admite el marcador entero');
});

test('los marcadores siguen a los coches al conducir (RF-012)', () => {
  const race = openRace();
  race.participants.forEach((participant, i) => place(race, participant, 20 + i * 12));
  const before = markersOf(race);
  const inputs = Object.fromEntries(race.participants.map((p) => [p.id, GAS]));
  for (let i = 0; i < 60; i++) step(race, inputs);
  const { transform } = layoutOf(race);
  for (const marker of markersOf(race)) {
    const car = race.participants.find((p) => p.id === marker.id);
    assertPoint(marker, transform.toMap(car.x, car.z), marker.id);
    const old = before.find((m) => m.id === marker.id);
    assert.ok(Math.hypot(marker.x - old.x, marker.y - old.y) > 0, `${marker.id}: se ha movido`);
  }
});

test('un coche destruido sigue donde chocó y al reaparecer su marcador pasa al sitio nuevo; siempre hay diez', () => {
  const race = openRace();
  for (const car of [race.player, race.participants.find((p) => !p.isPlayer)]) {
    // Fuera de la calzada: la reaparición lo devuelve a ella.
    place(race, car, 60, { lateral: race.track.width });
    const crash = markersOf(race).find((m) => m.id === car.id);
    wreck(car);
    step(race);
    assert.equal(car.status, ParticipantStatus.DESTRUIDO);
    assert.equal(markersOf(race).length, 10);
    assertPoint(markersOf(race).find((m) => m.id === car.id), crash, car.id);
    waitRespawn(race, car);
    const markers = markersOf(race);
    assert.equal(markers.length, 10);
    const respawned = markers.find((m) => m.id === car.id);
    assertPoint(respawned, layoutOf(race).transform.toMap(car.x, car.z), car.id);
    assert.ok(Math.hypot(respawned.x - crash.x, respawned.y - crash.y) > 1, `${car.id}: ha cambiado de sitio`);
  }
});

// DOM mínimo falso: árbol de elementos con atributos y estilos.
function fakeElement(tag) {
  const element = {
    tag,
    parent: null,
    children: [],
    attributes: {},
    styles: {},
    style: {
      setProperty(name, value) {
        element.styles[name] = value;
      },
    },
    hidden: false,
    setAttribute(name, value) {
      this.attributes[name] = value;
    },
    append(...nodes) {
      for (const node of nodes) node.parent = this;
      this.children.push(...nodes);
    },
    remove() {
      this.parent.children.splice(this.parent.children.indexOf(this), 1);
    },
  };
  return element;
}

function withFakeDocument(run) {
  const previous = globalThis.document;
  globalThis.document = { createElement: fakeElement, createElementNS: (namespace, tag) => fakeElement(tag) };
  try {
    run(fakeElement('body'));
  } finally {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  }
}

const all = (node) => [node, ...node.children.flatMap(all)];

test('la interfaz dibuja el circuito y diez marcadores con el aspecto de la configuración', () => {
  withFakeDocument((body) => {
    const minimap = new RaceMinimap(body, MINIMAP);
    const [root] = body.children;
    assert.equal(root.hidden, true);
    assert.equal(root.styles.width, MINIMAP.screenSize);
    assert.equal(root.styles.top, MINIMAP.top);
    assert.equal(root.styles.right, MINIMAP.right);
    const race = openRace();
    const layout = layoutOf(race);
    minimap.setLayout(layout);
    minimap.show();
    minimap.update(markersOf(race));
    assert.equal(root.hidden, false);

    const nodes = all(root);
    const path = nodes.find((node) => node.tag === 'path');
    assert.equal(path.attributes.d.split(' L ').length, race.track.points.length);
    assert.ok(path.attributes.d.endsWith(' Z'), 'trazado cerrado');
    const circles = nodes.filter((node) => node.tag === 'circle');
    assert.equal(circles.length, 10);
    const players = circles.filter((node) => node.attributes.fill === MINIMAP.player.color);
    assert.equal(players.length, 1);
    assert.equal(players[0], circles.at(-1), 'dibujado encima de los demás');
    assert.equal(players[0].attributes.r, String(MINIMAP.player.radius));
    assert.ok(circles.slice(0, 9).every((node) => node.attributes.fill === MINIMAP.rival.color));
    const marker = markersOf(race).at(-1);
    assert.ok(Math.abs(Number(players[0].attributes.cx) - marker.x) <= 0.005);
    assert.ok(Math.abs(Number(players[0].attributes.cy) - marker.y) <= 0.005);

    minimap.hide();
    assert.equal(root.hidden, true);
  });
});

test('al repetir y cambiar de circuito se reutilizan los elementos y no se acumulan (RNF-04)', () => {
  withFakeDocument((body) => {
    const minimap = new RaceMinimap(body, MINIMAP);
    let first = null;
    let previousPath = null;
    for (const trackId of [...TRACK_IDS, TRACK_IDS[0]]) {
      const race = openRace(trackId);
      minimap.setLayout(layoutOf(race));
      minimap.update(markersOf(race));
      const nodes = all(body);
      first ??= nodes;
      assert.equal(nodes.length, first.length, trackId);
      assert.ok(nodes.every((node, i) => node === first[i]), `${trackId}: mismos elementos`);
      const { d } = nodes.find((node) => node.tag === 'path').attributes;
      assert.notEqual(d, previousPath, `${trackId}: trazado nuevo`);
      previousPath = d;
    }
    minimap.update(markersOf(openRace()).slice(-3));
    assert.equal(all(body).filter((node) => node.tag === 'circle').length, 3, 'los que sobran se quitan');
    minimap.dispose();
    assert.equal(body.children.length, 0);
  });
});
