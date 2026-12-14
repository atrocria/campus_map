# Interactive MApp

Flutter campus map for mobile and web.

## Run on the web

Install Flutter 3.35.6, then run `flutter pub get` and
`npm run app` (same as `flutter run -d chrome --web-port 8080`) to open
the app at <http://localhost:8080>. The browser asks for location permission when you
select the location button; the map also works without location access.

## Deploy to GitHub Pages

In the repository's **Settings > Pages**, set the source to **GitHub Actions**.
Push these files to the `main` branch or run the **Deploy Flutter web to GitHub
Pages** workflow manually from the Actions tab. The workflow builds and deploys
the site at `https://mstar55.github.io/MApp/`. Pages availability depends on
the repository's visibility and GitHub plan.

The workflow builds for a project site under `/<repository-name>/`. A custom
domain or GitHub user site requires a different `--base-href`. Location access
requires HTTPS (or localhost) and the user's browser permission.

## Campus map

The web map uses MapLibre and the free, no-account OpenFreeMap public service.
It needs an internet connection and the public service has no availability
guarantee. Map data is from OpenStreetMap contributors and OpenMapTiles;
attribution is displayed on the map. Buildings are extruded only where map
footprints exist, and missing heights are illustrated with an estimate.

On a phone, drag the map with one finger and pinch to zoom. On a computer,
click and drag to pan, and use the mouse wheel to zoom. The arrow buttons
also pan in any direction by touch or mouse, including in Chrome's mobile
device emulation. Use the 2D and 3D buttons to change the map's tilt.
Select a marker for its details, or use **Places** to reach locations hidden by
marker collisions. Only one place is open at a time. The location button centers
on your position when it is within the campus bounds. Walking routes are not
available on the web map. Android keeps the existing map and routing.
Android builds require JDK 21 and Android SDK Platform and Build-Tools 36
because of the MapLibre dependency.

### Adding a Blender building (web)

The campus outline in `web/campus-models.json` is approximate and can be
adjusted. The surrounding online map is shaded. Buildings without a custom
model keep their ordinary map extrusions. The outline appears on both maps;
the app's **Campus only** button hides surrounding building extrusions while
leaving the rest of the map visible.

1. In Blender, model one building with **1 Blender unit = 1 metre**, with the
   ground-level origin at the middle of the building. Point Blender's +Y axis
   north and +X east. Export as **glTF 2.0 > glTF Binary (.glb)** with **+Y Up**
   enabled; keep textures embedded. Use modest polygon counts and texture sizes.
   Tip: the fit tool (below) downloads an editable `.obj` reference with shared
   vertices, so it does not need a Merge by Distance cleanup in Blender.
2. Save the `.glb` in `web/models/`.
3. Place it with the **fit tool**, which finds the old building for you:

   ```
   npm run fit        # http://localhost:5174, saves into web/campus-models.json
   npm run app        # http://localhost:8080, the real app
   ```

   In the tool, pick your model and click the building it replaces. A
   translucent ghost of your model appears over the highlighted old building,
   with a table of length, width, height, footprint overlap and direction
   differences. Use **Auto-align**, the rotation slider and the shift boxes to
   fit it. Separate opacity sliders control the original building and the
   model preview; they do not change the saved model. Then **Save** and reload
   the app to see the model.
4. Or write the entry by hand. Only a rough point inside the old building is
   needed; the app finds that building and centres your model on it:

   ```json
   { "file": "models/library.glb", "near": [101.72785, 3.21733],
     "rotationDegrees": 0, "offsetMeters": [0, 0] }
   ```

   Coordinates are `[longitude, latitude]`; `rotationDegrees` is clockwise and
   `altitudeMeters` raises the model. The tool saves a fully resolved entry
   (`origin` and `footprint` as well), which also works when the building's
   tiles have not loaded yet. If a model fails to load or no building is found,
   the original building remains.
5. Commit the `.glb` and JSON changes for GitHub Pages; file paths are
   relative to the deployed site. The first model requires a network
   connection to load the pinned Three.js renderer.

The fit tool is a local helper (`tools/model-fit/`, Node only, no install); it
is not part of the deployed site.
This affects the web map only. The local MapLibre web plugin under
`third_party/` exposes the map to this renderer; its license is included there.

The Chat tab is a local-only, single-user scratchpad. Messages are held in memory
for the current app session, are not sent to anyone, and disappear when the app
closes or the page is reloaded. Switching to chat temporarily unloads the map;
the map resets when you return.
