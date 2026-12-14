const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const script = fs.readFileSync(path.join(__dirname, '..', 'tools', 'model-fit', 'fit.js'), 'utf8')
  .replace(/^import .*;\r?\n/gm, '')
  .replace(/start\(\)\.catch\(error => status\(`Could not start: \$\{error\.message\}`, true\)\);/, '');

test('fit opacity controls independently preserve model material transparency', () => {
  const elements = Object.fromEntries([
    ['rotation', '0'], ['east', '0'], ['north', '0'], ['altitude', '0'],
    ['opacity', '0.5'], ['originalOpacity', '0'], ['fit', '']
  ].map(([id, value]) => [id, {value, innerHTML: ''}]));
  const window = {};
  const context = vm.createContext({window, document: {getElementById: id => elements[id]}});
  vm.runInContext(script, context);

  const opaque = {opacity: 1, transparent: false};
  const translucent = {opacity: 0.4, transparent: true};
  let originalOpacity;
  window.__fit.materials = [
    {material: opaque, originalOpacity: 1, originalTransparent: false},
    {material: translucent, originalOpacity: 0.4, originalTransparent: true}
  ];
  window.__fit.map = {
    getLayer: () => true,
    setPaintProperty: (layer, property, value) => { originalOpacity = value; }
  };
  vm.runInContext('refresh()', context);
  assert.equal(originalOpacity, 0);
  assert.equal(opaque.opacity, 0.5);
  assert.equal(opaque.transparent, true);
  assert.equal(translucent.opacity, 0.2);
  assert.equal(translucent.transparent, true);

  elements.opacity.value = '1';
  elements.originalOpacity.value = '0.75';
  vm.runInContext('refresh()', context);
  assert.equal(originalOpacity, 0.75);
  assert.equal(opaque.opacity, 1);
  assert.equal(opaque.transparent, false);
  assert.equal(translucent.opacity, 0.4);
  assert.equal(translucent.transparent, true);
});

test('editable OBJ templates share positions while retaining hard-edge normals', () => {
  const window = {};
  const context = vm.createContext({window, document: {getElementById: () => ({})}});
  vm.runInContext(script, context);

  const positions = [
    [0, 0, 0], [1, 0, 0], [1, 0, -1],
    [0, 0, 0], [1, 0, -1], [0, 0, -1]
  ];
  const normals = [
    [0, 1, 0], [0, 1, 0], [0, 1, 0],
    [1, 0, 0], [1, 0, 0], [1, 0, 0]
  ];
  const attribute = values => ({
    count: values.length,
    getX: index => values[index][0],
    getY: index => values[index][1],
    getZ: index => values[index][2]
  });
  const mesh = {
    isMesh: true,
    name: 'Building',
    geometry: {
      index: null,
      getAttribute: name => name === 'position' ? attribute(positions) : attribute(normals)
    }
  };
  const obj = window.__fit.serializeTemplateObj({traverse: callback => callback(mesh)});
  const vertices = obj.match(/^v /gm) || [];
  const splitNormals = obj.match(/^vn /gm) || [];
  const faces = obj.match(/^f .+$/gm) || [];

  assert.equal(vertices.length, 4);
  assert.equal(splitNormals.length, 2);
  assert.equal(faces.length, 2);
  assert.match(obj, /f 1\/\/1 2\/\/1 3\/\/1/);
  assert.match(obj, /f 1\/\/2 3\/\/2 4\/\/2/);
});
