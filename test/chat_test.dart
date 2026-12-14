import 'package:campus_map/pages/chat.dart';
import 'package:campus_map/pages/home.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  testWidgets('sends trimmed local messages and ignores blank input', (
    tester,
  ) async {
    final messages = <String>[];
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: StatefulBuilder(
            builder: (context, setState) => ChatPage(
              messages: messages,
              onSend: (message) => setState(() => messages.add(message)),
            ),
          ),
        ),
      ),
    );

    await tester.enterText(find.byType(TextField), '   ');
    await tester.tap(find.byTooltip('Send'));
    await tester.pump();
    expect(messages, isEmpty);

    await tester.enterText(find.byType(TextField), '  Hello  ');
    await tester.tap(find.byTooltip('Send'));
    await tester.pump();
    expect(messages, ['Hello']);
    expect(find.text('Hello'), findsOneWidget);
    expect(
      tester.widget<TextField>(find.byType(TextField)).controller!.text,
      '',
    );
  });

  testWidgets('chat survives switching away from the tab', (tester) async {
    await tester.pumpWidget(const MaterialApp(home: MyHomePage(title: 'Map')));
    await tester.pump();
    await tester.tap(find.text('Chat'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));
    await tester.enterText(find.byType(TextField), 'Hello');
    await tester.tap(find.byTooltip('Send'));
    await tester.pump();
    await tester.tap(find.text('HomeMap'));
    await tester.pump();
    expect(tester.takeException(), isNull);
    await tester.tap(find.text('Chat'));
    await tester.pump();
    expect(find.text('Hello'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
