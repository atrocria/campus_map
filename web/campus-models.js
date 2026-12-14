(() => {
  const snap = window.CampusSnap;
  const containsPoint = snap.containsPoint;
  const layerId = 'custom-campus-models';
  const buildingLayer = 'campus-buildings-3d';

  function report(map, message, error) {
    console.error(message, error);
    if (!map.getContainer().isConnected) return;
    let notice = map.getContainer().querySelector('.campus-model-error');
    if (!notice) {
      notice = document.createElement('div');
      notice.className = 'campus-model-error';
      notice.setAttribute('role', 'alert');
      Object.assign(notice.style, {
        position: 'absolute', top: '12px', right: '48px', zIndex: '3',
        background: '#fff2ee', color: '#672010', padding: '10px',
        borderRadius: '6px', maxWidth: '300px', font: '14px sans-serif'
      });
      map.getContainer().appendChild(notice);
    }
    notice.textContent = message;
  }

  function polygon(value) {
    return value && value.type === 'Polygon' && Array.isArray(value.coordinates) &&
      value.coordinates.length === 1 && value.coordinates.every(ring =>
        Array.isArray(ring) && ring.length >= 4 && ring.every(point =>
          Array.isArray(point) && point.length >= 2 &&
          Number.isFinite(point[0]) && Number.isFinite(point[1]) &&
          Math.abs(point[0]) <= 180 && Math.abs(point[1]) <= 85) &&
        ring[0][0] === ring[ring.length - 1][0] &&
        ring[0][1] === ring[ring.length - 1][1]);
  }

  function maskOutside(map, boundary) {
    const world = [[-179, -85], [179, -85], [179, 85], [-179, 85], [-179, -85]];
    map.addSource('outside-campus', {
      type: 'geojson',
      data: {type: 'Feature', properties: {}, geometry: {
        type: 'Polygon', coordinates: [world, boundary.coordinates[0]]
      }}
    });
    const before = map.getLayer(buildingLayer) ? buildingLayer :
      (map.getLayer('campus-place-symbols') ? 'campus-place-symbols' : undefined);
    map.addLayer({
      id: 'outside-campus-shade', type: 'fill', source: 'outside-campus',
      paint: {'fill-color': '#68717c', 'fill-opacity': 0.18}
    }, before);
  }

  function validateModel(model) {
    const point = value => Array.isArray(value) && value.length === 2 && value.every(Number.isFinite);
    return model && typeof model.file === 'string' && model.file.length > 0 &&
      Number.isFinite(model.rotationDegrees ?? 0) &&
      Number.isFinite(model.altitudeMeters ?? 0) &&
      (model.offsetMeters === undefined || point(model.offsetMeters)) &&
      ((point(model.origin) && polygon(model.footprint)) ||
        (model.origin === undefined && model.footprint === undefined && point(model.near)));
  }

  function addModels(map, updateBuildings) {
    const loaded = [];
    const queue = [];
    let removed = false;
    let ready = null;
    const load = async model => {
      try {
        const {THREE, loader} = ready;
        const gltf = await loader.loadAsync(new URL(model.file, document.baseURI).href);
        if (removed) return;
        const scene = new THREE.Scene();
        snap.addModelLights(THREE, scene);
        scene.add(gltf.scene);
        loaded.push({scene, transform: snap.modelTransform(THREE, maplibregl, model),
                     footprint: model.footprint});
        updateBuildings(loaded.map(item => item.footprint));
        map.triggerRepaint();
      } catch (error) {
        report(map, `Could not load model ${model.file}; the map building remains visible.`, error);
      }
    };
    const layer = {
      id: layerId,
      type: 'custom',
      renderingMode: '3d',
      async onAdd(map, gl) {
        try {
          const THREE = await import('three');
          const {GLTFLoader} = await import('https://unpkg.com/three@0.169.0/examples/jsm/loaders/GLTFLoader.js');
          if (removed) return;
          this.renderer = new THREE.WebGLRenderer({canvas: map.getCanvas(), context: gl, antialias: true});
          this.renderer.autoClear = false;
          this.camera = new THREE.Camera();
          ready = {THREE, loader: new GLTFLoader()};
          while (queue.length && !removed) await load(queue.shift());
        } catch (error) {
          report(map, 'Could not start the 3D model renderer; map buildings remain visible.', error);
        }
      },      render(gl, matrix) {
        if (!this.renderer) return;
        this.renderer.resetState();
        for (const item of loaded) {
          this.camera.projectionMatrix.fromArray(matrix).multiply(item.transform);
          this.renderer.render(item.scene, this.camera);
        }
      },
      onRemove() {
        removed = true;
        for (const item of loaded) {
          item.scene.traverse(object => {
            object.geometry?.dispose();
            const materials = Array.isArray(object.material) ? object.material : [object.material];
            for (const material of materials) {
              if (!material) continue;
              for (const value of Object.values(material)) {
                if (value?.isTexture) value.dispose();
              }
              material.dispose();
            }
          });
        }
        this.renderer?.dispose();
      }
    };
    map.addLayer(layer, map.getLayer('campus-place-symbols') ? 'campus-place-symbols' : undefined);
    return model => {
      if (ready) load(model); else queue.push(model);
    };
  }

  window.attachCampusModels = map => {
    map.on('style.load', async () => {
      try {
        const response = await fetch(new URL('campus-models.json', document.baseURI));
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const config = await response.json();
        if (!polygon(config.campusBoundary) || !Array.isArray(config.models) ||
            !config.models.every(validateModel)) {
          throw new Error('Invalid campus boundary or model configuration.');
        }
        if (!map.getContainer().isConnected) return;
        maskOutside(map, config.campusBoundary);
        let footprints = [];
        let dirty = true;
        let enqueue = null;
        let pending = config.models.filter(model => model.near && !model.origin);
        const applyBuildings = () => {
          if (!dirty || !map.getLayer(buildingLayer)) return;
          dirty = false;
          const features = [];
          const all = [];
          for (const feature of map.querySourceFeatures('openmaptiles', {sourceLayer: 'building'})) {
            const geometry = feature.geometry;
            const polygons = geometry.type === 'MultiPolygon' ? geometry.coordinates :
              (geometry.type === 'Polygon' ? [geometry.coordinates] : []);
            for (const rings of polygons) {
              all.push(rings);
              const points = rings.flat();
              if (!points.length || footprints.some(footprint =>
                points.every(point => containsPoint(footprint.coordinates[0], point)))) continue;
              features.push({
                type: 'Feature',
                properties: {
                  height: feature.properties.render_height ?? 12,
                  base: feature.properties.render_min_height ?? 0,
                  inside: points.some(point => containsPoint(config.campusBoundary.coordinates[0], point))
                },
                geometry: {type: 'Polygon', coordinates: rings}
              });
            }
          }
          if (enqueue && pending.length) {
            pending = pending.filter(model => {
              const snapped = snap.snapModel(model, all);
              if (snapped) enqueue(snapped);
              return !snapped;
            });
          }
          if (!features.length) {
            dirty = true;
            return;
          }
          const data = {type: 'FeatureCollection', features};
          const source = map.getSource('split-campus-buildings');
          if (source) {
            source.setData(data);
          } else {
            map.addSource('split-campus-buildings', {type: 'geojson', data});
            map.addLayer({
              id: 'split-campus-buildings', type: 'fill-extrusion',
              source: 'split-campus-buildings', minzoom: 15,
              paint: {
                'fill-extrusion-color': ['case', ['get', 'inside'], '#ded8d2', '#a8abb0'],
                'fill-extrusion-opacity': 0.9,
                'fill-extrusion-height': ['get', 'height'],
                'fill-extrusion-base': ['get', 'base']
              }
            }, map.getLayer(layerId) ? layerId :
              (map.getLayer('campus-place-symbols') ? 'campus-place-symbols' : undefined));
            for (const id of [buildingLayer, 'building', 'building-top']) {
              if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', 'none');
            }
          }
        };
        map.on('sourcedata', event => {
          if (event.sourceId === 'openmaptiles' && event.sourceDataType === 'content') dirty = true;
        });
        map.on('idle', applyBuildings);
        applyBuildings();
        if (config.models.length) {
          enqueue = addModels(map, value => {
            footprints = value;
            dirty = true;
            applyBuildings();
          });
          config.models.filter(model => model.origin).forEach(enqueue);
          applyBuildings();
        }
      } catch (error) {
        report(map, 'Could not load campus model settings; map buildings remain visible.', error);
      }
    });
  };
})();
