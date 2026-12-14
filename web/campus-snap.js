(() => {
  const metersPerLat = 110574;
  const metersPerLng = lat => 111320 * Math.cos(lat * Math.PI / 180);
  const closed = ring => {
    const first = ring[0], last = ring[ring.length - 1];
    return first[0] === last[0] && first[1] === last[1] ? ring : [...ring, first];
  };

  function containsPoint(ring, point) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[i], b = ring[j];
      if ((a[1] > point[1]) !== (b[1] > point[1]) &&
          point[0] < (b[0] - a[0]) * (point[1] - a[1]) / (b[1] - a[1]) + a[0]) {
        inside = !inside;
      }
    }
    return inside;
  }

  function centroid(ring) {
    const [ox, oy] = ring[0];
    let area = 0, x = 0, y = 0;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const ax = ring[j][0] - ox, ay = ring[j][1] - oy, bx = ring[i][0] - ox, by = ring[i][1] - oy;
      const cross = ax * by - bx * ay;
      area += cross;
      x += (ax + bx) * cross;
      y += (ay + by) * cross;
    }
    if (Math.abs(area) < 1e-18) {
      const n = ring.length;
      return [ring.reduce((s, p) => s + p[0], 0) / n, ring.reduce((s, p) => s + p[1], 0) / n];
    }
    return [ox + x / (3 * area), oy + y / (3 * area)];
  }

  function distanceMeters(a, b) {
    const lat = (a[1] + b[1]) / 2;
    return Math.hypot((a[0] - b[0]) * metersPerLng(lat), (a[1] - b[1]) * metersPerLat);
  }

  function shift(point, eastMeters, northMeters) {
    return [point[0] + eastMeters / metersPerLng(point[1]), point[1] + northMeters / metersPerLat];
  }

  // Polygons are arrays of rings; returns the one containing `near`, else the
  // closest centroid within maxMeters.
  function findBuilding(polygons, near, maxMeters = 40) {
    let best = null, bestDistance = Infinity;
    for (const rings of polygons) {
      const outer = rings[0];
      if (!outer || outer.length < 4) continue;
      if (containsPoint(outer, near)) return rings;
      const distance = distanceMeters(centroid(outer), near);
      if (distance < bestDistance) { best = rings; bestDistance = distance; }
    }
    return bestDistance <= maxMeters ? best : null;
  }

  // Grow a ring slightly around its centroid so tile-clipped slivers on the
  // edge of a building still count as inside it.
  function expand(ring, factor = 1.06) {
    const c = centroid(ring);
    return closed(ring.map(p => [c[0] + (p[0] - c[0]) * factor, c[1] + (p[1] - c[1]) * factor]));
  }

  // Smallest rotated rectangle around the ring. `axisDegrees` is the long
  // side's direction, clockwise from east, in [0, 180).
  function orientedBox(ring) {
    const c = centroid(ring);
    const points = ring.map(p => [(p[0] - c[0]) * metersPerLng(c[1]), (p[1] - c[1]) * metersPerLat]);
    let best = null;
    for (let i = 1; i < points.length; i++) {
      const dx = points[i][0] - points[i - 1][0], dy = points[i][1] - points[i - 1][1];
      if (!dx && !dy) continue;
      const theta = Math.atan2(dy, dx), cos = Math.cos(theta), sin = Math.sin(theta);
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (const [x, y] of points) {
        const u = x * cos + y * sin, v = -x * sin + y * cos;
        minX = Math.min(minX, u); maxX = Math.max(maxX, u);
        minY = Math.min(minY, v); maxY = Math.max(maxY, v);
      }
      const w = maxX - minX, h = maxY - minY;
      if (!best || w * h < best.area) {
        best = {area: w * h, length: Math.max(w, h), width: Math.min(w, h),
                ccw: w >= h ? theta : theta + Math.PI / 2};
      }
    }
    if (!best) return {length: 0, width: 0, axisDegrees: 0};
    const clockwise = (-best.ccw * 180 / Math.PI) % 180;
    return {length: best.length, width: best.width, axisDegrees: (clockwise + 180) % 180};
  }

  // Fills in origin and footprint for a model that only has `near`.
  function snapModel(model, polygons) {
    const rings = findBuilding(polygons, model.near);
    if (!rings) return null;
    const [east, north] = model.offsetMeters ?? [0, 0];
    return {
      ...model,
      origin: shift(centroid(rings[0]), east, north),
      footprint: {type: 'Polygon', coordinates: [expand(rings[0])]}
    };
  }

  // The single definition of how a glTF scene sits on the map; the app and
  // the fit tool both use it so they always agree.
  function modelTransform(THREE, maplibregl, model) {
    const origin = maplibregl.MercatorCoordinate.fromLngLat(model.origin, model.altitudeMeters ?? 0);
    const scale = origin.meterInMercatorCoordinateUnits();
    return new THREE.Matrix4()
      .makeTranslation(origin.x, origin.y, origin.z)
      .scale(new THREE.Vector3(scale, -scale, scale))
      .multiply(new THREE.Matrix4().makeRotationZ(-(model.rotationDegrees ?? 0) * Math.PI / 180))
      .multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2));
  }

  function addModelLights(THREE, scene) {
    scene.add(new THREE.AmbientLight(0xffffff, 0.5));
    const sun = new THREE.DirectionalLight(0xffffff, 1.1);
    sun.position.set(1, 4, 1);
    scene.add(sun);
  }

  const api = {containsPoint, centroid, distanceMeters, shift, findBuilding, expand,
               orientedBox, snapModel, modelTransform, addModelLights};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.CampusSnap = api;
})();
