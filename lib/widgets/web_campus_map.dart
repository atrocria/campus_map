import 'dart:async';
import 'dart:convert';
import 'dart:math' as math;
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:http/http.dart' as http;
import 'package:latlong2/latlong.dart' as ll;
import 'package:maplibre_gl/maplibre_gl.dart' as ml;

import 'places.dart';

const _placeSource = 'campus-places';
const _placeLayer = 'campus-place-symbols';
const _locationSource = 'campus-location';
const _boundarySource = 'campus-boundary';
const _boundaryLayer = 'campus-boundary-outline';
const _buildingLayer = 'campus-buildings-3d';

String placeCategory(BubbleData place) {
  if (place.icon == Icons.food_bank) return 'food';
  if (place.icon == Icons.directions_bus) return 'transport';
  if (place.icon == Icons.menu_book_sharp || place.icon == Icons.book) {
    return 'study';
  }
  return 'place';
}

Map<String, dynamic> campusPlacesGeoJson(List<BubbleData> places) => {
  'type': 'FeatureCollection',
  'features': [
    for (var index = 0; index < places.length; index++)
      {
        'type': 'Feature',
        'id': index,
        'properties': {
          'name': places[index].meta,
          'category': placeCategory(places[index]),
        },
        'geometry': {
          'type': 'Point',
          'coordinates': [
            places[index].coords.longitude,
            places[index].coords.latitude,
          ],
        },
      },
  ],
};

class WebCampusMap extends StatefulWidget {
  const WebCampusMap({super.key, this.mapUserPos, this.locationRequest = 0});

  final ll.LatLng? mapUserPos;
  final int locationRequest;

  @override
  State<WebCampusMap> createState() => _WebCampusMapState();
}

class MapPanControls extends StatelessWidget {
  const MapPanControls({super.key, required this.onPan});

  final ValueChanged<Offset>? onPan;

  @override
  Widget build(BuildContext context) {
    Widget button(String tooltip, IconData icon, Offset direction) {
      return IconButton.filledTonal(
        tooltip: tooltip,
        onPressed: onPan == null ? null : () => onPan!(direction),
        icon: Icon(icon),
      );
    }

    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        button('Pan up', Icons.keyboard_arrow_up, const Offset(0, -100)),
        Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            button(
              'Pan left',
              Icons.keyboard_arrow_left,
              const Offset(-100, 0),
            ),
            button('Pan down', Icons.keyboard_arrow_down, const Offset(0, 100)),
            button(
              'Pan right',
              Icons.keyboard_arrow_right,
              const Offset(100, 0),
            ),
          ],
        ),
      ],
    );
  }
}

class _WebCampusMapState extends State<WebCampusMap> {
  static const _center = ml.LatLng(3.2165, 101.7294);
  static const _southwest = ml.LatLng(3.211071, 101.723099);
  static const _northeast = ml.LatLng(3.221978, 101.737817);

  ml.MapLibreMapController? _controller;
  Timer? _loadTimer;
  BubbleData? _selected;
  Offset? _selectedScreen;
  String? _error;
  bool _ready = false;
  bool _campusOnly = false;
  String? _style;
  Map<String, dynamic>? _campusBoundary;
  bool _projecting = false;
  bool _projectionPending = false;

  @override
  void initState() {
    super.initState();
    _loadTimer = Timer(const Duration(seconds: 20), () {
      if (mounted && !_ready) {
        setState(
          () =>
              _error = 'Map could not load. Check your connection and reload.',
        );
      }
    });
    unawaited(_loadStyle());
  }

  Future<void> _loadStyle() async {
    try {
      final response = await http
          .get(Uri.parse('https://tiles.openfreemap.org/styles/bright'))
          .timeout(const Duration(seconds: 15));
      if (response.statusCode != 200) {
        throw StateError('Map style returned HTTP ${response.statusCode}.');
      }
      final style = jsonDecode(response.body);
      if (style is! Map<String, dynamic> || style['layers'] is! List) {
        throw const FormatException('The map style has an invalid format.');
      }
      final layers = style['layers'] as List;
      style['layers'] = layers.where((layer) {
        return layer is! Map || layer['source-layer'] != 'poi';
      }).toList();
      if (mounted) setState(() => _style = jsonEncode(style));
    } catch (error, stack) {
      debugPrint('Map style load failed: $error\n$stack');
      _loadTimer?.cancel();
      if (mounted) {
        setState(() => _error = 'Could not load the campus map: $error');
      }
    }
  }

  @override
  void didUpdateWidget(covariant WebCampusMap oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (_ready &&
        (widget.mapUserPos != oldWidget.mapUserPos ||
            widget.locationRequest != oldWidget.locationRequest)) {
      unawaited(_updateLocation());
    }
  }

  @override
  void dispose() {
    _loadTimer?.cancel();
    super.dispose();
  }

  Future<Uint8List> _markerImage(Color color, String letter) async {
    final recorder = ui.PictureRecorder();
    final canvas = Canvas(recorder);
    const center = Offset(18, 18);
    canvas.drawCircle(center, 16, Paint()..color = Colors.white);
    canvas.drawCircle(center, 13, Paint()..color = color);
    final text = TextPainter(
      text: TextSpan(
        text: letter,
        style: const TextStyle(
          color: Colors.white,
          fontSize: 15,
          fontWeight: FontWeight.bold,
        ),
      ),
      textDirection: TextDirection.ltr,
    )..layout();
    text.paint(canvas, Offset(18 - text.width / 2, 18 - text.height / 2));
    final image = await recorder.endRecording().toImage(36, 36);
    final bytes = await image.toByteData(format: ui.ImageByteFormat.png);
    image.dispose();
    if (bytes == null) throw StateError('Could not create map marker.');
    return bytes.buffer.asUint8List();
  }

  Future<void> _onStyleLoaded() async {
    final controller = _controller;
    if (controller == null) return;
    try {
      final config = jsonDecode(
        await rootBundle.loadString('web/campus-models.json'),
      );
      if (config is! Map<String, dynamic>) {
        throw const FormatException('Campus map settings must be an object.');
      }
      final boundary = config['campusBoundary'];
      if (boundary is! Map<String, dynamic> ||
          boundary['type'] != 'Polygon' ||
          boundary['coordinates'] is! List ||
          (boundary['coordinates'] as List).length != 1) {
        throw const FormatException(
          'Campus boundary must be one polygon ring.',
        );
      }
      final rings = boundary['coordinates'] as List;
      final ring = rings.single;
      bool validPoint(Object? value) =>
          value is List &&
          value.length >= 2 &&
          value[0] is num &&
          value[1] is num &&
          (value[0] as num).isFinite &&
          (value[1] as num).isFinite;
      if (ring is! List ||
          ring.length < 4 ||
          ring.any((point) => !validPoint(point)) ||
          (ring.first as List)[0] != (ring.last as List)[0] ||
          (ring.first as List)[1] != (ring.last as List)[1]) {
        throw const FormatException('Campus boundary ring is invalid.');
      }
      _campusBoundary = boundary;

      await controller.addFillExtrusionLayer(
        'openmaptiles',
        _buildingLayer,
        const ml.FillExtrusionLayerProperties(
          fillExtrusionColor: '#ded8d2',
          fillExtrusionOpacity: 0.9,
          fillExtrusionHeight: [
            'coalesce',
            ['get', 'render_height'],
            12,
          ],
          fillExtrusionBase: [
            'coalesce',
            ['get', 'render_min_height'],
            0,
          ],
        ),
        sourceLayer: 'building',
        minzoom: 15,
        enableInteraction: false,
      );
      await controller.addGeoJsonSource(_boundarySource, {
        'type': 'FeatureCollection',
        'features': [
          {
            'type': 'Feature',
            'properties': <String, dynamic>{},
            'geometry': boundary,
          },
        ],
      });
      await controller.addLineLayer(
        _boundarySource,
        _boundaryLayer,
        const ml.LineLayerProperties(
          lineColor: '#f04438',
          lineWidth: 2.5,
          lineOpacity: 0.95,
        ),
        enableInteraction: false,
      );
      final categories = {
        'place': (const Color(0xff536eb7), 'P'),
        'food': (const Color(0xffe0834a), 'F'),
        'transport': (const Color(0xff1a86ae), 'T'),
        'study': (const Color(0xffa45eb4), 'S'),
      };
      for (final entry in categories.entries) {
        await controller.addImage(
          entry.key,
          await _markerImage(entry.value.$1, entry.value.$2),
        );
      }
      await controller.addGeoJsonSource(
        _placeSource,
        campusPlacesGeoJson(bubblePoints),
      );
      await controller.addSymbolLayer(
        _placeSource,
        _placeLayer,
        const ml.SymbolLayerProperties(
          iconImage: ['get', 'category'],
          iconSize: 0.8,
          iconAllowOverlap: false,
          textField: ['get', 'name'],
          textFont: ['Noto Sans Regular'],
          textSize: 12,
          textColor: '#263d57',
          textHaloColor: '#ffffff',
          textHaloWidth: 1.5,
          textOffset: [0, 1.7],
          textAnchor: 'top',
          textOptional: true,
        ),
      );
      await controller.addGeoJsonSource(
        _locationSource,
        _locationGeoJson(null),
      );
      await controller.addCircleLayer(
        _locationSource,
        'campus-location-dot',
        const ml.CircleLayerProperties(
          circleRadius: 7,
          circleColor: '#147de0',
          circleStrokeColor: '#ffffff',
          circleStrokeWidth: 3,
        ),
        enableInteraction: false,
      );
      if (!mounted) return;
      _loadTimer?.cancel();
      setState(() {
        _ready = true;
        _error = null;
      });
      if (widget.mapUserPos != null) await _updateLocation();
    } catch (error, stack) {
      debugPrint('Map setup failed: $error\n$stack');
      _loadTimer?.cancel();
      if (mounted) {
        setState(() => _error = 'Could not load the campus map: $error');
      }
    }
  }

  Future<void> _toggleCampusOnly() async {
    final controller = _controller;
    final boundary = _campusBoundary;
    if (controller == null || !_ready || boundary == null) return;
    final showCampusOnly = !_campusOnly;
    try {
      await controller.setFilter(
        _buildingLayer,
        showCampusOnly ? ['within', boundary] : ['all'],
      );
      if (mounted) setState(() => _campusOnly = showCampusOnly);
    } catch (error, stack) {
      debugPrint('Could not filter campus buildings: $error\n$stack');
      if (mounted) {
        setState(() => _error = 'Could not filter campus buildings: $error');
      }
    }
  }

  Map<String, dynamic> _locationGeoJson(ll.LatLng? location) => {
    'type': 'FeatureCollection',
    'features': [
      if (location != null)
        {
          'type': 'Feature',
          'properties': <String, dynamic>{},
          'geometry': {
            'type': 'Point',
            'coordinates': [location.longitude, location.latitude],
          },
        },
    ],
  };

  Future<void> _updateLocation() async {
    final controller = _controller;
    final location = widget.mapUserPos;
    if (controller == null || !_ready) return;
    try {
      await controller.setGeoJsonSource(
        _locationSource,
        _locationGeoJson(location),
      );
      if (location == null) return;
      final withinCampus =
          location.latitude >= _southwest.latitude &&
          location.latitude <= _northeast.latitude &&
          location.longitude >= _southwest.longitude &&
          location.longitude <= _northeast.longitude;
      if (!withinCampus) {
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(
              content: Text('Your location is outside the campus map.'),
            ),
          );
        }
        return;
      }
      await controller.animateCamera(
        ml.CameraUpdate.newLatLngZoom(
          ml.LatLng(location.latitude, location.longitude),
          18,
        ),
      );
    } catch (error, stack) {
      debugPrint('Location display failed: $error\n$stack');
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Could not show location: $error')),
        );
      }
    }
  }

  void _select(BubbleData place) {
    setState(() {
      _selected = place;
      _selectedScreen = null;
    });
    unawaited(_projectSelection());
  }

  Future<void> _projectSelection() async {
    if (_projecting) {
      _projectionPending = true;
      return;
    }
    final controller = _controller;
    final selected = _selected;
    if (controller == null || selected == null) return;
    _projecting = true;
    try {
      final point = await controller.toScreenLocation(
        ml.LatLng(selected.coords.latitude, selected.coords.longitude),
      );
      if (mounted && identical(selected, _selected)) {
        setState(
          () =>
              _selectedScreen = Offset(point.x.toDouble(), point.y.toDouble()),
        );
      }
    } catch (error, stack) {
      debugPrint('Could not position place popup: $error\n$stack');
      if (mounted) {
        setState(() => _error = 'Could not position the place details.');
      }
    } finally {
      _projecting = false;
      if (_projectionPending) {
        _projectionPending = false;
        unawaited(_projectSelection());
      }
    }
  }

  Future<void> _choosePlace(BubbleData place) async {
    final controller = _controller;
    if (controller == null || !_ready) return;
    _select(place);
    try {
      await controller.animateCamera(
        ml.CameraUpdate.newLatLngZoom(
          ml.LatLng(place.coords.latitude, place.coords.longitude),
          18,
        ),
      );
      await _projectSelection();
    } catch (error, stack) {
      debugPrint('Could not move to place: $error\n$stack');
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Could not move to place: $error')),
        );
      }
    }
  }

  void _showPlaces() {
    showModalBottomSheet<void>(
      context: context,
      showDragHandle: true,
      builder: (context) => Column(
        children: [
          Text('Campus places', style: Theme.of(context).textTheme.titleLarge),
          Expanded(
            child: ListView.builder(
              itemCount: bubblePoints.length,
              itemBuilder: (context, index) {
                final place = bubblePoints[index];
                return ListTile(
                  leading: Icon(place.icon),
                  title: Text(place.meta),
                  subtitle: Text(
                    place.description,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                  ),
                  onTap: () {
                    Navigator.pop(context);
                    unawaited(_choosePlace(place));
                  },
                );
              },
            ),
          ),
        ],
      ),
    );
  }

  Future<void> _setTilt(bool tilted) async {
    final controller = _controller;
    final camera = controller?.cameraPosition;
    if (controller == null || camera == null) return;
    try {
      await controller.animateCamera(
        ml.CameraUpdate.newCameraPosition(
          ml.CameraPosition(
            target: camera.target,
            zoom: camera.zoom,
            bearing: camera.bearing,
            tilt: tilted ? 55 : 0,
          ),
        ),
      );
    } catch (error, stack) {
      debugPrint('Could not change map tilt: $error\n$stack');
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Could not change map tilt: $error')),
        );
      }
    }
  }

  Future<void> _pan(Offset direction) async {
    final controller = _controller;
    if (controller == null || !_ready) return;
    try {
      await controller.moveCamera(
        ml.CameraUpdate.scrollBy(direction.dx, direction.dy),
      );
    } catch (error, stack) {
      debugPrint('Could not pan map: $error\n$stack');
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text('Could not pan map: $error')));
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(
      builder: (context, constraints) {
        final selected = _selected;
        final point = _selectedScreen;
        final showPopup =
            selected != null &&
            point != null &&
            point.dx >= 0 &&
            point.dx <= constraints.maxWidth &&
            point.dy >= 0 &&
            point.dy <= constraints.maxHeight;
        final popupWidth = math.min(260.0, constraints.maxWidth - 16);
        return Stack(
          children: [
            if (_style != null)
              ml.MapLibreMap(
                styleString: _style!,
                initialCameraPosition: const ml.CameraPosition(
                  target: _center,
                  zoom: 16.8,
                  tilt: 50,
                  bearing: -12,
                ),
                cameraTargetBounds: ml.CameraTargetBounds(
                  ml.LatLngBounds(southwest: _southwest, northeast: _northeast),
                ),
                minMaxZoomPreference: const ml.MinMaxZoomPreference(15.5, 20),
                trackCameraPosition: true,
                onMapCreated: (controller) {
                  _controller = controller;
                  controller.onFeatureTapped.add((
                    point,
                    coordinates,
                    id,
                    layer,
                    annotation,
                  ) {
                    final index = int.tryParse(id);
                    if (layer == _placeLayer &&
                        index != null &&
                        index >= 0 &&
                        index < bubblePoints.length) {
                      _select(bubblePoints[index]);
                    }
                  });
                },
                onStyleLoadedCallback: () => unawaited(_onStyleLoaded()),
                onCameraMove: (_) {
                  if (_selected != null) unawaited(_projectSelection());
                },
                onMapClick: (_, __) => setState(() {
                  _selected = null;
                  _selectedScreen = null;
                }),
              ),
            if (_style == null && _error == null)
              const Center(child: CircularProgressIndicator()),
            Positioned(
              top: 12,
              left: 12,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  FilledButton.tonalIcon(
                    onPressed: _ready ? _showPlaces : null,
                    icon: const Icon(Icons.list),
                    label: const Text('Places'),
                  ),
                  const SizedBox(height: 8),
                  FilledButton.tonal(
                    onPressed: _ready ? () => _setTilt(true) : null,
                    child: const Text('3D'),
                  ),
                  const SizedBox(height: 4),
                  FilledButton.tonal(
                    onPressed: _ready ? () => _setTilt(false) : null,
                    child: const Text('2D'),
                  ),
                  const SizedBox(height: 8),
                  FilledButton.tonalIcon(
                    onPressed: _ready ? _toggleCampusOnly : null,
                    icon: Icon(
                      _campusOnly ? Icons.filter_alt_off : Icons.filter_alt,
                    ),
                    label: Text(
                      _campusOnly ? 'Show all buildings' : 'Campus only',
                    ),
                  ),
                ],
              ),
            ),
            Positioned(
              bottom: 44,
              left: 12,
              child: MapPanControls(
                onPan: _ready
                    ? (direction) => unawaited(_pan(direction))
                    : null,
              ),
            ),
            if (showPopup)
              Positioned(
                left: (point.dx - popupWidth / 2).clamp(
                  8.0,
                  constraints.maxWidth - popupWidth - 8,
                ),
                top: (point.dy - 155).clamp(
                  8.0,
                  math.max(8.0, constraints.maxHeight - 155),
                ),
                width: popupWidth,
                child: Card(
                  elevation: 4,
                  child: Padding(
                    padding: const EdgeInsets.all(12),
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            Expanded(
                              child: Text(
                                selected.meta,
                                style: Theme.of(context).textTheme.titleSmall,
                              ),
                            ),
                            IconButton(
                              onPressed: () => setState(() {
                                _selected = null;
                                _selectedScreen = null;
                              }),
                              tooltip: 'Close place details',
                              icon: const Icon(Icons.close),
                            ),
                          ],
                        ),
                        ConstrainedBox(
                          constraints: const BoxConstraints(maxHeight: 75),
                          child: SingleChildScrollView(
                            child: Text(selected.description),
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            if (_error != null)
              Positioned(
                left: 12,
                right: 12,
                bottom: 12,
                child: Material(
                  color: Theme.of(context).colorScheme.errorContainer,
                  borderRadius: BorderRadius.circular(8),
                  child: Padding(
                    padding: const EdgeInsets.all(12),
                    child: Text(_error!),
                  ),
                ),
              ),
          ],
        );
      },
    );
  }
}
