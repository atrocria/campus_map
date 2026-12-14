// ===============================
// map.dart (optimized for low-end)
// ===============================
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart' as fmap;
import 'package:flutter_map_location_marker/flutter_map_location_marker.dart';
import 'package:latlong2/latlong.dart' as ll;
import 'package:url_launcher/url_launcher.dart';
import 'package:http/http.dart' as http;

import 'bubble.dart';
import 'places.dart';
export 'places.dart';

// ---------- Data ----------
// Reuse a single HTTP client, and fail fast under poor connectivity.
final http.Client _http = http.Client();

Future<(double, List<ll.LatLng>)> getOsrmDistance(ll.LatLng start, ll.LatLng end) async {
  final url = Uri.parse(
    'https://routing.openstreetmap.de/routed-foot/route/v1/foot/'
        '${start.longitude},${start.latitude};${end.longitude},${end.latitude}'
        '?overview=full&geometries=geojson',
  );

  final response = await _http.get(url).timeout(const Duration(seconds: 6));
  if (response.statusCode != 200) throw Exception('OSRM failed: ${response.statusCode}');

  final data = jsonDecode(response.body);
  if (data['routes'].isEmpty) throw Exception('No route found');

  final distance = (data['routes'][0]['distance'] as num).toDouble();
  final List coords = data['routes'][0]['geometry']['coordinates'];
  final routeCoords = coords.map<ll.LatLng>((c) => ll.LatLng(c[1], c[0])).toList();
  return (distance, routeCoords);
}

// --- Simple route decimator to reduce polyline points & painting cost ---
List<ll.LatLng> simplifyRoute(List<ll.LatLng> input, {double toleranceMeters = 3, int maxPoints = 220}) {
  if (input.isEmpty) return const [];
  final dist = const ll.Distance();

  final kept = <ll.LatLng>[];
  var last = input.first;
  kept.add(last);

  for (var i = 1; i < input.length - 1; i++) {
    final pt = input[i];
    if (dist(last, pt) >= toleranceMeters) {
      kept.add(pt);
      last = pt;
    }
  }
  kept.add(input.last);

  // If still too many points, downsample uniformly.
  if (kept.length > maxPoints) {
    final step = kept.length / maxPoints;
    final downsized = <ll.LatLng>[];
    for (double i = 0; i < kept.length; i += step) {
      downsized.add(kept[i.floor()]);
    }
    return downsized;
  }
  return kept;
}

// ---------- Sample points (your original list) ----------
// ---------- Map ----------
class MapView extends StatefulWidget {
  final fmap.MapController? controller;
  final ll.LatLng? mapUserPos;
  const MapView({super.key, this.controller, this.mapUserPos});

  @override
  State<MapView> createState() => _MapViewState();
}

class _MapViewState extends State<MapView> {
  final zoomedIn = ValueNotifier<bool>(true);

  late final Map<BubbleData, ValueNotifier<bool>> _hiNs;
  late final Map<BubbleData, ValueNotifier<bool>> _selected;
  late final List<fmap.Marker> _cachedMarkers;
  BubbleData? _openBubble;

  final campusBounds = fmap.LatLngBounds(
    ll.LatLng(3.211071019854526, 101.7230995276704),
    ll.LatLng(3.2219782726142223, 101.7378172058497),
  );

  List<ll.LatLng> _routeCoords = const [];

  DateTime? _cooldownUntil;
  bool get _isOnCooldown => _cooldownUntil != null && DateTime.now().isBefore(_cooldownUntil!);

  @override
  void initState() {
    super.initState();

    _hiNs = { for (final b in bubblePoints) b : ValueNotifier<bool>(false) };
    _selected = { for (final b in bubblePoints) b : ValueNotifier<bool>(false) };

    // cache markers once; bubbles listen to notifiers for changes
    _cachedMarkers = List.generate(bubblePoints.length, (i) {
      final b = bubblePoints[i];

      // Only apartments become letters, others keep their original icon.
      final Widget leadingWidget = (b.icon == Icons.apartment)
          ? Text(
        (b.meta.isNotEmpty ? b.meta[0] : '?').toUpperCase(),
        textAlign: TextAlign.center,
        // style optional; DefaultTextStyle in bubble gives a base style
      )
          : Icon(b.icon, size: 22, color: Colors.black87);

      return fmap.Marker(
        point: b.coords,
        width: 120,
        height: 120,
        alignment: Alignment.center,
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onDoubleTap: () => _traceTo(b),
          child: FloatingBubble(
            key: ValueKey(b),
            icon: leadingWidget,
            zoomedInNotifier: zoomedIn,
            highlightNotifier: _hiNs[b]!,
            selectedNotifier: _selected[b]!,
            onToggle: () => _toggleBubble(b),
            meta: b.meta,
            description: b.description,
          ),
        ),
      );
    });
  }

  void _toggleBubble(BubbleData bubble) {
    final previous = _openBubble;
    if (previous != null) _selected[previous]!.value = false;
    _openBubble = identical(previous, bubble) ? null : bubble;
    if (_openBubble != null) _selected[bubble]!.value = true;
  }

  @override
  void dispose() {
    for (final entry in _hiNs.entries) {
      entry.value.dispose();
    }
    for (final n in _selected.values) {
      n.dispose();
    }
    zoomedIn.dispose();
    super.dispose();
  }

  Future<void> _traceTo(BubbleData bubble) async {
    if (_isOnCooldown) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Hold on — routing is cooling down.')),
      );
      return;
    }

    try {
      // turn off all highlights
      for (final e in _hiNs.entries) {
        e.value.value = false;
      }
      // highlight selected
      _hiNs[bubble]!.value = true;

      final userPos = widget.mapUserPos ?? ll.LatLng(3.214973, 101.728433); // use user pos, if null, use main gate
      final (dist, route) = await getOsrmDistance(userPos, bubble.coords);
      if (!mounted) return;

      setState(() {
        _routeCoords = simplifyRoute(route, toleranceMeters: 4.0, maxPoints: 200);
        _cooldownUntil = DateTime.now().add(const Duration(seconds: 15));
      });

      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Distance: ${dist.toStringAsFixed(0)} m')),
      );
    } catch (e) {
      if (!mounted) return;
      _hiNs[bubble]!.value = false;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Routing failed: $e')),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    return fmap.FlutterMap(
      mapController: widget.controller,
      options: fmap.MapOptions(
        initialCenter: const ll.LatLng(3.214973, 101.728433),
        interactionOptions: const fmap.InteractionOptions(),
        initialZoom: 18,
        minZoom: 17,
        maxZoom: 20,
        cameraConstraint: fmap.CameraConstraint.contain(bounds: campusBounds),
        onPositionChanged: (pos, _) {
          zoomedIn.value = pos.zoom >= 18;
        },
      ),
      children: [
        fmap.TileLayer(
          urlTemplate: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
          userAgentPackageName: 'com.example.testflutter',
        ),
        if (!kIsWeb) const CurrentLocationLayer(),
        if (kIsWeb && widget.mapUserPos != null)
          fmap.MarkerLayer(
            markers: [
              fmap.Marker(
                point: widget.mapUserPos!,
                child: const Icon(Icons.my_location, color: Colors.blue),
              ),
            ],
          ),
        if (_routeCoords.isNotEmpty)
          fmap.PolylineLayer(
            polylines: [
              fmap.Polyline(
                points: _routeCoords,
                strokeWidth: 3,
                color: Colors.blueAccent,
              )
            ],
          ),
        fmap.RichAttributionWidget(
          attributions: [
            fmap.TextSourceAttribution(
              'OpenStreetMap contributors',
              onTap: () async {
                final uri = Uri.parse('https://openstreetmap.org/copyright');
                if (await canLaunchUrl(uri)) {
                  await launchUrl(uri);
                }
              },
            ),
          ],
        ),
        fmap.MarkerLayer(markers: _cachedMarkers), // ← cached markers
      ],
    );
  }
}
