const assert = require('node:assert/strict');
const test = require('node:test');
const snap = require('../web/campus-snap.js');

const base = [101.7275, 3.2173];

// Rectangle `length` x `width` metres whose long side points `clockwiseDegrees` from east.
function rectangle(length, width, clockwiseDegrees) {
  const a = clockwiseDegrees * Math.PI / 180;
  const along = [Math.cos(a), -Math.sin(a)], across = [Math.sin(a), Math.cos(a)];
  const corner = (u, v) => snap.shift(base,
    along[0] * u + across[0] * v, along[1] * u + across[1] * v);
  const ring = [corner(-length / 2, -width / 2), corner(length / 2, -width / 2),
                corner(length / 2, width / 2), corner(-length / 2, width / 2)];
  return [...ring, ring[0]];
}

test('measures the long side direction and size of a rotated building', () => {
  const box = snap.orientedBox(rectangle(40, 10, 30));
  assert.ok(Math.abs(box.axisDegrees - 30) < 0.5, `axis ${box.axisDegrees}`);
  assert.ok(Math.abs(box.length - 40) < 0.5 && Math.abs(box.width - 10) < 0.5);
});

test('snaps to the containing building or the nearest one within range', () => {
  const near = [rectangle(20, 20, 0)];
  const far = [rectangle(20, 20, 0).map(p => snap.shift(p, 500, 0))];
  const polygons = [...near, ...far].map(ring => [ring]);
  assert.equal(snap.findBuilding(polygons, base), polygons[0]);
  assert.equal(snap.findBuilding(polygons, snap.shift(base, 0, 30)), polygons[0]);
  assert.equal(snap.findBuilding(polygons, snap.shift(base, 0, 200)), null);
});

test('snapModel centres on the building and applies the offset', () => {
  const model = {file: 'a.glb', near: base, offsetMeters: [3, 0]};
  const snapped = snap.snapModel(model, [[rectangle(20, 20, 0)]]);
  assert.ok(snap.distanceMeters(snapped.origin, snap.shift(base, 3, 0)) < 0.2);
  assert.equal(snapped.footprint.type, 'Polygon');
  assert.equal(snap.snapModel({file: 'a.glb', near: [0, 0]}, [[rectangle(20, 20, 0)]]), null);
});
