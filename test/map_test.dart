import 'package:campus_map/widgets/map.dart';
import 'package:campus_map/widgets/bubble.dart';
import 'package:campus_map/widgets/web_campus_map.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  testWidgets('map pan controls work with touch and can be disabled', (
    tester,
  ) async {
    final moves = <Offset>[];
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(body: MapPanControls(onPan: moves.add)),
      ),
    );

    for (final direction in ['up', 'down', 'left', 'right']) {
      await tester.tap(find.byTooltip('Pan $direction'));
    }
    expect(moves, [
      const Offset(0, -100),
      const Offset(0, 100),
      const Offset(-100, 0),
      const Offset(100, 0),
    ]);

    await tester.pumpWidget(
      const MaterialApp(home: Scaffold(body: MapPanControls(onPan: null))),
    );
    expect(
      tester
          .widget<IconButton>(
            find.byWidgetPredicate(
              (widget) => widget is IconButton && widget.tooltip == 'Pan up',
            ),
          )
          .onPressed,
      isNull,
    );
  });

  test('GeoJSON preserves every place and its coordinates', () {
    final collection = campusPlacesGeoJson(bubblePoints);
    final features = collection['features'] as List;
    expect(collection['type'], 'FeatureCollection');
    expect(features.length, bubblePoints.length);
    for (var index = 0; index < bubblePoints.length; index++) {
      final feature = features[index] as Map<String, dynamic>;
      final properties = feature['properties'] as Map<String, dynamic>;
      final geometry = feature['geometry'] as Map<String, dynamic>;
      expect(feature['id'], index);
      expect(properties['name'], bubblePoints[index].meta);
      expect(properties['category'], placeCategory(bubblePoints[index]));
      expect(geometry['coordinates'], [
        bubblePoints[index].coords.longitude,
        bubblePoints[index].coords.latitude,
      ]);
    }
  });

  testWidgets('opening another bubble closes the previous bubble', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(1200, 900);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    await tester.pumpWidget(const MaterialApp(home: Scaffold(body: MapView())));
    await tester.pump(const Duration(milliseconds: 300));
    void toggle(String name) {
      tester
          .widget<FloatingBubble>(
            find.byWidgetPredicate(
              (widget) => widget is FloatingBubble && widget.meta == name,
            ),
          )
          .onToggle();
    }

    toggle('YUM YUM Cafe');
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));
    expect(
      find.text('school cafeteria nearest to the main entrance'),
      findsOneWidget,
    );

    toggle('CITC Bus Stop');
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));
    expect(
      find.text('school cafeteria nearest to the main entrance'),
      findsNothing,
    );
    expect(
      find.text('Main free bus stop, goes to pvs, hostels and lrt wangsa maju'),
      findsOneWidget,
    );

    toggle('CITC Bus Stop');
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));
    expect(
      find.text('Main free bus stop, goes to pvs, hostels and lrt wangsa maju'),
      findsNothing,
    );
  });
}
