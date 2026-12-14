import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:geolocator/geolocator.dart';
import 'package:latlong2/latlong.dart';
import 'chat.dart';
import '../widgets/map.dart';
import '../widgets/web_campus_map.dart';

class MyHomePage extends StatefulWidget {
  const MyHomePage({super.key, required this.title});

  final String title;

  @override
  State<MyHomePage> createState() => _MyHomePageState();
}

class _MyHomePageState extends State<MyHomePage> {
  final mapController = MapController();
  LatLng? _userLatLng;
  int _locationRequest = 0;
  final List<String> _messages = [];
  int _currentTab = 0;

  @override
  void dispose() {
    mapController.dispose();
    super.dispose();
  }

  Future<void> _goToUser() async {
    if (kIsWeb) {
      try {
        final position = await Geolocator.getCurrentPosition();
        if (!mounted) return;
        setState(() {
          _userLatLng = LatLng(position.latitude, position.longitude);
          _locationRequest++;
        });
      } on Exception catch (error) {
        if (!mounted) return;
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Unable to get location: $error')),
        );
      }
      return;
    }

    bool serviceEnabled = await Geolocator.isLocationServiceEnabled();
    if (!serviceEnabled) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Location services are disabled.')),
      );
      return;
    }

    LocationPermission permission = await Geolocator.checkPermission();
    if (permission == LocationPermission.denied) {
      permission = await Geolocator.requestPermission();
      if (permission == LocationPermission.denied) return;
    }

    if (permission == LocationPermission.deniedForever) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Location permission permanently denied.'),
        ),
      );
      return;
    }

    Position position = await Geolocator.getCurrentPosition();
    if (!mounted) return;
    setState(() {
      _userLatLng = LatLng(position.latitude, position.longitude);
    });
    if (_currentTab == 0) mapController.move(_userLatLng!, 18.0);
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text(widget.title), toolbarHeight: 50),
      body: _currentTab == 0
          ? kIsWeb
                ? WebCampusMap(
                    mapUserPos: _userLatLng,
                    locationRequest: _locationRequest,
                  )
                : MapView(controller: mapController, mapUserPos: _userLatLng)
          : ChatPage(
              messages: _messages,
              onSend: (message) => setState(() => _messages.add(message)),
            ),

      floatingActionButton: _currentTab != 0
          ? null
          : Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                FloatingActionButton(
                  onPressed: _goToUser,
                  tooltip: 'track location',
                  child: const Icon(Icons.my_location),
                ),
                const SizedBox(height: 10),
              ],
            ),
      bottomNavigationBar: BottomNavigationBar(
        currentIndex: _currentTab,
        onTap: (index) => setState(() => _currentTab = index),
        items: const [
          BottomNavigationBarItem(icon: Icon(Icons.map), label: 'HomeMap'),
          BottomNavigationBarItem(icon: Icon(Icons.chat_bubble), label: 'Chat'),
        ],
      ),
    );
  }
}
