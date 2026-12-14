import * as THREE from 'three';
import {GLTFLoader} from 'https://unpkg.com/three@0.169.0/examples/jsm/loaders/GLTFLoader.js';

const snap = window.CampusSnap;
const $ = id => document.getElementById(id);
const state = {
  config: null, files: [], file: null, scene: null, materials: [], box: null,
  building: null, near: null, waitingForBuilding: false, origin: null
};
window.__fit = state;

function status(message, error = false) {
  const element = $('status');
  element.textContent = message;
  element.className = error ? 'error' : '';
}

const params = () => ({
  rotation: Number($('rotation').value), east: Number($('east').value) || 0,
  north: Number($('north').value) || 0, altitude: Number($('altitude').value) || 0,
  opacity: Number($('opacity').value)
});

const normalize = degrees => ((degrees + 180) % 360 + 360) % 360 - 180;

function metersFrom(origin, point) {
  return [(point[0] - origin[0]) * 111320 * Math.cos(origin[1] * Math.PI / 180),
          (point[1] - origin[1]) * 110574];
}

function area(points) {
  let sum = 0;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    sum += points[j][0] * points[i][1] - points[i][0] * points[j][1];
  }
  return Math.abs(sum) / 2;
}

// Model box in map metres: centre offset from the model origin once rotated.
function modelFootprint() {
  if (!state.box) return null;
  const {min, max} = state.box;
  const rotation = params().rotation * Math.PI / 180;
  const cos = Math.cos(rotation), sin = Math.sin(rotation);
  const toMap = (x, z) => {
    const east = x, north = -z;
    return [east * cos + north * sin, -east * sin + north * cos];
  };
  const [cx, cy] = toMap((min.x + max.x) / 2, (min.z + max.z) / 2);
  return {
    center: [cx, cy], toMap,
    sizeX: max.x - min.x, sizeZ: max.z - min.z, height: max.y - Math.min(min.y, 0)
  };
}

function updateOrigin() {
  if (!state.building) { state.origin = null; return; }
  const {east, north} = params();
  state.origin = snap.shift(snap.centroid(state.building.rings[0]), east, north);
  state.map.triggerRepaint();
}

function updateFit() {
  const table = $('fit');
  const building = state.building, model = modelFootprint();
  if (!building) { table.innerHTML = ''; return; }
  const box = snap.orientedBox(building.rings[0]);
  const fmt = value => value.toFixed(1);
  const rows = [['', 'Old', 'Yours', 'Δ'], ['Length (m)', fmt(box.length)], ['Width (m)', fmt(box.width)],
                ['Height (m)', fmt(building.height)]];
  let overlap = '';
  if (model) {
    const long = Math.max(model.sizeX, model.sizeZ), short = Math.min(model.sizeX, model.sizeZ);
    const pair = (row, mine) => { row[2] = fmt(mine); row[3] = (mine - Number(row[1]) >= 0 ? '+' : '') + fmt(mine - Number(row[1])); };
    pair(rows[1], long); pair(rows[2], short); pair(rows[3], model.height);

    const centroid = snap.centroid(building.rings[0]);
    const polygon = building.rings[0].map(point => metersFrom(centroid, point));
    const [east, north] = metersFrom(centroid, state.origin);
    const cos = Math.cos(params().rotation * Math.PI / 180), sin = Math.sin(params().rotation * Math.PI / 180);
    let inside = 0;
    const steps = 80;
    for (let i = 0; i < steps; i++) {
      for (let j = 0; j < steps; j++) {
        const x = state.box.min.x + (i + 0.5) / steps * model.sizeX;
        const z = state.box.min.z + (j + 0.5) / steps * model.sizeZ;
        const point = [east + x * cos + -z * sin, north + -x * sin + -z * cos];
        if (snap.containsPoint(polygon, point)) inside++;
      }
    }
    const rectArea = model.sizeX * model.sizeZ, shared = inside / (steps * steps) * rectArea;
    const union = rectArea + area(polygon) - shared;
    const axis = (params().rotation + (model.sizeX >= model.sizeZ ? 0 : 90) + 360) % 180;
    const diff = Math.abs(axis - box.axisDegrees);
    overlap = `<tr><td>Footprint overlap</td><td colspan="3">${union ? (shared / union * 100).toFixed(0) : 0}%</td></tr>` +
      `<tr><td>Direction off</td><td colspan="3">${Math.min(diff, 180 - diff).toFixed(1)}°</td></tr>`;
  }
  table.innerHTML = rows.map((row, index) => `<tr>${[0, 1, 2, 3].map(i =>
    index === 0 ? `<th>${row[i]}</th>` : `<td>${row[i] ?? '–'}</td>`).join('')}</tr>`).join('') + overlap;
}

function refresh() {
  updateOrigin();
  const opacity = params().opacity;
  for (const {material, originalOpacity, originalTransparent} of state.materials) {
    material.opacity = originalOpacity * opacity;
    const transparent = originalTransparent || opacity < 1;
    if (material.transparent !== transparent) {
      material.transparent = transparent;
      material.needsUpdate = true;
    }
  }
  if (state.map.getLayer('selected-old')) {
    state.map.setPaintProperty('selected-old', 'fill-extrusion-opacity', Number($('originalOpacity').value));
  }
  updateFit();
}

function serializeTemplateObj(group) {
  const lines = ['# Editable campus building reference'];
  let vertexOffset = 0, normalOffset = 0, faceCount = 0;
  const keyFor = values => values.map(value => {
    const rounded = Math.abs(value) < 0.000005 ? 0 : Number(value.toFixed(5));
    return rounded.toFixed(5);
  }).join(',');

  group.traverse(object => {
    if (!object.isMesh) return;
    const geometry = object.geometry;
    const positions = geometry.getAttribute('position');
    const normals = geometry.getAttribute('normal');
    if (!positions || !normals || positions.count !== normals.count) {
      throw new Error(`Mesh ${object.name || '(unnamed)'} has no compatible normals.`);
    }

    const vertexIds = new Map(), normalIds = new Map();
    const vertexRefs = [], normalRefs = [];
    for (let i = 0; i < positions.count; i++) {
      const position = [positions.getX(i), -positions.getZ(i), positions.getY(i)];
      const positionKey = keyFor(position);
      if (!vertexIds.has(positionKey)) {
        vertexIds.set(positionKey, vertexOffset + vertexIds.size + 1);
        lines.push(`v ${position.map(value => value.toFixed(5)).join(' ')}`);
      }
      vertexRefs.push(vertexIds.get(positionKey));

      const normal = [normals.getX(i), -normals.getZ(i), normals.getY(i)];
      const length = Math.hypot(...normal);
      if (length === 0) throw new Error(`Mesh ${object.name || '(unnamed)'} has a zero normal.`);
      const unitNormal = normal.map(value => value / length);
      const normalKey = keyFor(unitNormal);
      if (!normalIds.has(normalKey)) {
        normalIds.set(normalKey, normalOffset + normalIds.size + 1);
        lines.push(`vn ${unitNormal.map(value => value.toFixed(5)).join(' ')}`);
      }
      normalRefs.push(normalIds.get(normalKey));
    }

    const indices = geometry.index ? geometry.index.array : null;
    const indexCount = indices ? indices.length : positions.count;
    if (indexCount % 3 !== 0) {
      throw new Error(`Mesh ${object.name || '(unnamed)'} is not triangulated.`);
    }
    lines.push(`o ${(object.name || 'Building').replace(/[\r\n]/g, ' ')}`);
    for (let i = 0; i < indexCount; i += 3) {
      const corners = [0, 1, 2].map(offset => indices ? indices[i + offset] : i + offset);
      if (corners.some(index => index >= positions.count)) {
        throw new Error(`Mesh ${object.name || '(unnamed)'} has an invalid index.`);
      }
      const vertices = corners.map(index => vertexRefs[index]);
      if (new Set(vertices).size < 3) continue;
      lines.push(`f ${corners.map(index => `${vertexRefs[index]}//${normalRefs[index]}`).join(' ')}`);
      faceCount++;
    }
    vertexOffset += vertexIds.size;
    normalOffset += normalIds.size;
  });

  if (!faceCount) throw new Error('The building template has no exportable faces.');
  return `${lines.join('\n')}\n`;
}

state.serializeTemplateObj = serializeTemplateObj;

function selectBuilding(near) {
  const polygons = [];
  const meta = [];
  for (const feature of state.map.querySourceFeatures('openmaptiles', {sourceLayer: 'building'})) {
    const g = feature.geometry;
    const list = g.type === 'MultiPolygon' ? g.coordinates : g.type === 'Polygon' ? [g.coordinates] : [];
    for (const rings of list) {
      polygons.push(rings);
      meta.push({height: feature.properties.render_height ?? 12, base: feature.properties.render_min_height ?? 0});
    }
  }
  const rings = snap.findBuilding(polygons, near);
  if (!rings) return false;
  const index = polygons.indexOf(rings);
  state.near = near;
  state.building = {rings, ...meta[index], polygons, meta};
  state.map.getSource('selected').setData({
    type: 'Feature', properties: {height: meta[index].height, base: meta[index].base},
    geometry: {type: 'Polygon', coordinates: rings}
  });
  state.waitingForBuilding = false;
  refresh();
  const box = snap.orientedBox(rings[0]);
  status(`Snapped to a ${box.length.toFixed(0)} × ${box.width.toFixed(0)} m building. ` +
    (state.scene ? 'Adjust rotation, then save.' : 'Choose a model.'));
  return true;
}

async function loadModel(url, name) {
  status(`Loading ${name}…`);
  try {
    const gltf = await new GLTFLoader().loadAsync(url);
    const scene = new THREE.Scene();
    snap.addModelLights(THREE, scene);
    scene.add(gltf.scene);
    state.materials = [];
    gltf.scene.traverse(object => {
      if (!object.isMesh) return;
      const clones = (Array.isArray(object.material) ? object.material : [object.material]).map(material => {
        const copy = material.clone();
        state.materials.push({material: copy, originalOpacity: copy.opacity, originalTransparent: copy.transparent});
        return copy;
      });
      object.material = Array.isArray(object.material) ? clones : clones[0];
    });
    state.scene = scene;
    state.box = new THREE.Box3().setFromObject(gltf.scene);
    state.file = name;
    refresh();
    status(state.building ? 'Model loaded. Adjust rotation, then save.' : 'Model loaded. Click a building.');
  } catch (error) {
    state.scene = null;
    state.box = null;
    status(`Could not load ${name}: ${error.message}`, true);
  }
}

const ghost = {
  id: 'ghost-model', type: 'custom', renderingMode: '3d',
  onAdd(map, gl) {
    this.renderer = new THREE.WebGLRenderer({canvas: map.getCanvas(), context: gl, antialias: true});
    this.renderer.autoClear = false;
    this.camera = new THREE.Camera();
  },
  render(gl, matrix) {
    if (!state.scene || !state.origin) return;
    this.renderer.resetState();
    const p = params();
    const transform = snap.modelTransform(THREE, maplibregl,
      {origin: state.origin, altitudeMeters: p.altitude, rotationDegrees: p.rotation});
    this.camera.projectionMatrix.fromArray(matrix).multiply(transform);
    this.renderer.render(state.scene, this.camera);
  }
};

function templateGroup() {
  const centroid = snap.centroid(state.building.rings[0]);
  const group = new THREE.Group();
  const add = (rings, height, base, name, color) => {
    const toVector = point => new THREE.Vector2(...metersFrom(centroid, point));
    const shape = new THREE.Shape(rings[0].slice(0, -1).map(toVector));
    for (const hole of rings.slice(1)) shape.holes.push(new THREE.Path(hole.slice(0, -1).map(toVector)));
    const geometry = new THREE.ExtrudeGeometry(shape, {depth: Math.max(height - base, 1), bevelEnabled: false});
    geometry.rotateX(-Math.PI / 2); // x east, y up, -z north
    geometry.translate(0, base, 0);
    const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({color}));
    mesh.name = name;
    group.add(mesh);
  };
  const {rings, height, base, polygons, meta} = state.building;
  add(rings, height, base, 'OLD_BUILDING', 0xd98b6a);
  if ($('nearby').checked) {
    polygons.forEach((other, index) => {
      if (other === rings || other[0].length < 4) return;
      if (snap.distanceMeters(snap.centroid(other[0]), centroid) > 60) return;
      add(other, meta[index].height, meta[index].base, `NEARBY_${index}`, 0xb5b9bf);
    });
  }
  return group;
}

function downloadTemplate() {
  if (!state.building) return status('Click a building first.', true);
  try {
    const result = serializeTemplateObj(templateGroup());
    const link = document.createElement('a');
    const name = (state.file || 'building').replace(/^models\//, '').replace(/\.glb$/i, '');
    link.href = URL.createObjectURL(new Blob([result], {type: 'text/plain;charset=utf-8'}));
    link.download = `${name}-template.obj`;
    link.click();
    URL.revokeObjectURL(link.href);
    status(`Downloaded ${link.download}. Import it directly in Blender; shared vertices are preserved.`);
  } catch (error) {
    status(`Template export failed: ${error.message || error}`, true);
  }
}

async function save() {
  if (!state.building || !state.scene || !state.file) return status('Choose a model and a building first.', true);
  const p = params();
  const entry = {
    file: state.file, near: state.near.map(v => Number(v.toFixed(7))),
    origin: state.origin.map(v => Number(v.toFixed(8))),
    altitudeMeters: p.altitude, rotationDegrees: p.rotation,
    footprint: {type: 'Polygon', coordinates: [snap.expand(state.building.rings[0])]}
  };
  try {
    const response = await fetch('/api/save', {
      method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(entry)
    });
    if (!response.ok) throw new Error(await response.text());
    const result = await response.json();
    status(`${result.replaced ? 'Updated' : 'Added'} ${result.saved} in campus-models.json. Restart or reload the app to see it.`);
  } catch (error) {
    status(`Could not save: ${error.message}`, true);
  }
}

function bindControls() {
  const sync = (from, to) => from.addEventListener('input', () => { to.value = from.value; refresh(); });
  sync($('rotation'), $('rotationNumber'));
  sync($('rotationNumber'), $('rotation'));
  for (const id of ['east', 'north', 'altitude', 'opacity', 'originalOpacity']) $(id).addEventListener('input', refresh);
  const setRotation = value => { $('rotation').value = $('rotationNumber').value = normalize(Number(value.toFixed(1))); refresh(); };
  $('flip').onclick = () => setRotation(params().rotation + 180);
  $('align').onclick = () => {
    if (!state.building || !state.box) return status('Choose a model and a building first.', true);
    const box = snap.orientedBox(state.building.rings[0]);
    const sizeX = state.box.max.x - state.box.min.x, sizeZ = state.box.max.z - state.box.min.z;
    setRotation(box.axisDegrees - (sizeX >= sizeZ ? 0 : 90));
  };
  $('center').onclick = () => {
    const model = modelFootprint();
    if (!model) return status('Choose a model first.', true);
    $('east').value = (-model.center[0]).toFixed(2);
    $('north').value = (-model.center[1]).toFixed(2);
    refresh();
  };
  $('topdown').onclick = () => state.map.easeTo({pitch: 0, bearing: 0, duration: 300});
  $('tilted').onclick = () => state.map.easeTo({pitch: 55, duration: 300});
  $('save').onclick = save;
  $('template').onclick = downloadTemplate;
  $('file').onchange = () => chooseFile($('file').value);
  $('upload').onchange = event => {
    const file = event.target.files[0];
    if (file) loadModel(URL.createObjectURL(file), `models/${file.name}`);
  };
}

function chooseFile(file) {
  const saved = state.config.models.find(model => model.file === file);
  if (saved) {
    $('rotation').value = $('rotationNumber').value = saved.rotationDegrees ?? 0;
    $('altitude').value = saved.altitudeMeters ?? 0;
    $('east').value = $('north').value = 0;
    if (saved.near) {
      state.waitingForBuilding = true;
      state.near = saved.near;
      state.map.jumpTo({center: saved.near, zoom: 18});
    }
  }
  loadModel(`/web/${file}`, file);
}

async function start() {
  const [{files, config}, style] = await Promise.all([
    fetch('/api/state').then(response => response.json()),
    fetch('https://tiles.openfreemap.org/styles/bright').then(response => response.json())
  ]);
  state.config = config;
  state.files = files;
  $('file').innerHTML = files.length
    ? files.map(file => `<option>${file}</option>`).join('') : '<option value="">(no .glb files yet)</option>';
  const center = snap.centroid(config.campusBoundary.coordinates[0]);
  state.near = center;
  state.map = new maplibregl.Map({container: 'map', style, center, zoom: 17.5, pitch: 55, maxPitch: 70});
  state.map.addControl(new maplibregl.NavigationControl());
  bindControls();
  state.map.on('load', () => {
    state.map.addSource('campus-boundary', {
      type: 'geojson',
      data: {type: 'Feature', properties: {}, geometry: config.campusBoundary}
    });
    state.map.addSource('selected', {type: 'geojson', data: {type: 'FeatureCollection', features: []}});
    state.map.addLayer({
      id: 'selected-old', type: 'fill-extrusion', source: 'selected',
      paint: {'fill-extrusion-color': '#e0603a', 'fill-extrusion-opacity': 0.55,
              'fill-extrusion-height': ['get', 'height'], 'fill-extrusion-base': ['get', 'base']}
    });
    state.map.addLayer({id: 'selected-outline', type: 'line', source: 'selected',
      paint: {'line-color': '#e0603a', 'line-width': 2}});
    state.map.addLayer(ghost);
    state.map.addLayer({
      id: 'campus-boundary-outline', type: 'line', source: 'campus-boundary',
      paint: {'line-color': '#f04438', 'line-width': 2.5, 'line-opacity': 0.95}
    });
    state.map.on('click', event => {
      if (!selectBuilding([event.lngLat.lng, event.lngLat.lat])) {
        status('No building near that point. Zoom in and click a building.', true);
      }
    });
    state.map.on('idle', () => {
      if (state.waitingForBuilding && state.near) selectBuilding(state.near);
    });
    if (files.length) chooseFile(files[0]);
    else status('No .glb files in web/models yet. Choose a local one above to try the tool, or click a building and download a template.');
  });
}

start().catch(error => status(`Could not start: ${error.message}`, true));
