const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const snap = require('../web/campus-snap.js');

const script = fs.readFileSync(path.join(__dirname, '..', 'web', 'campus-models.js'), 'utf8');
const campusBoundary = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', 'web', 'campus-models.json'), 'utf8')
).campusBoundary;

function setup(config, buildings) {
  const listeners = {};
  const layers = new Map([
    ['building', {}],
    ['building-top', {}],
    ['campus-buildings-3d', {}]
  ]);
  const sources = new Map();
  const notices = [];
  const container = {
    isConnected: true,
    querySelector: () => notices[0],
    appendChild: notice => notices.push(notice)
  };
  const map = {
    on: (event, callback) => { listeners[event] = callback; },
    getContainer: () => container,
    getLayer: id => layers.get(id),
    getSource: id => sources.get(id),
    addSource: (id, value) => sources.set(id, value),
    addLayer: layer => layers.set(layer.id, layer),
    setLayoutProperty: (id, property, value) => { layers.get(id)[property] = value; },
    querySourceFeatures: () => buildings
  };
  const window = {};
  const context = {
    window, URL, console: {error() {}},
    document: {
      baseURI: 'https://example.test/MApp/',
      createElement: () => ({style: {}, setAttribute() {}})
    },
    fetch: async () => ({ok: true, json: async () => config})
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'web', 'campus-snap.js'), 'utf8'), context);
  vm.runInNewContext(script, context);
  window.attachCampusModels(map);
  return {listeners, layers, sources, notices};
}

const boundary = {
  type: 'Polygon',
  coordinates: [[[0, 0], [2, 0], [2, 2], [0, 2], [0, 0]]]
};
const square = (x, y) => [[x, y], [x + 0.1, y], [x + 0.1, y + 0.1], [x, y + 0.1], [x, y]];

test('campus boundary includes the eastern campus and its southern recess', () => {
  const ring = campusBoundary.coordinates[0];
  assert.deepEqual(ring[0], ring[ring.length - 1]);
  assert.equal(snap.containsPoint(ring, [101.735, 3.217]), true);
  assert.equal(snap.containsPoint(ring, [101.737, 3.217]), false);
  assert.equal(snap.containsPoint(ring, [101.7315, 3.2135]), false);
});

test('splits grouped online buildings and shades those outside campus', async () => {
  const buildings = [{
    properties: {render_height: 10, render_min_height: 0},
    geometry: {type: 'MultiPolygon', coordinates: [[square(1, 1)], [square(3, 3)]]}
  }];
  const result = setup({campusBoundary: boundary, models: []}, buildings);
  await result.listeners['style.load']();
  const features = result.sources.get('split-campus-buildings').data.features;
  assert.equal(features.length, 2);
  assert.equal(features[0].properties.inside, true);
  assert.equal(features[1].properties.inside, false);
  assert.equal(features[0].properties.height, 10);
  assert.equal(result.layers.get('campus-buildings-3d').visibility, 'none');
  assert.ok(result.layers.has('outside-campus-shade'));
});

test('invalid campus settings display an error and retain the original map', async () => {
  const result = setup({campusBoundary: {}, models: []}, []);
  await result.listeners['style.load']();
  assert.match(result.notices[0].textContent, /Could not load campus model settings/);
  assert.equal(result.layers.get('campus-buildings-3d').visibility, undefined);
});
