// bubble.dart
import 'package:flutter/material.dart';

class FloatingBubble extends StatefulWidget {
  final Widget icon;
  final ValueNotifier<bool> zoomedInNotifier;
  final ValueNotifier<bool> highlightNotifier;
  final ValueNotifier<bool> selectedNotifier;
  final VoidCallback onToggle;
  final String meta;
  final String description;

  const FloatingBubble({
    super.key,
    required this.icon,
    required this.zoomedInNotifier,
    required this.highlightNotifier,
    required this.selectedNotifier,
    required this.onToggle,
    required this.meta,
    required this.description,
  });

  @override
  State<FloatingBubble> createState() => _FloatingBubbleState();
}

class _FloatingBubbleState extends State<FloatingBubble> {
  DateTime? _cooldownUntil;
  bool get _tipCooldown =>
      _cooldownUntil != null && DateTime.now().isBefore(_cooldownUntil!);

  @override
  Widget build(BuildContext context) {
    return AnimatedBuilder(
      animation: Listenable.merge([
        widget.zoomedInNotifier,
        widget.highlightNotifier,
        widget.selectedNotifier,
      ]),
      builder: (context, _) {
        final highlight = widget.highlightNotifier.value;
        final isSelected = widget.selectedNotifier.value;

        final double baseSize = widget.zoomedInNotifier.value && highlight
            ? 120
            : 90;
        final double openSize = 180;

        final double closedScale = (baseSize / openSize).clamp(0.2, 1.0);
        final double targetScale = isSelected ? 1.0 : closedScale;

        return RepaintBoundary(
          child: Center(
            child: TweenAnimationBuilder<double>(
              duration: const Duration(milliseconds: 220),
              curve: Curves.easeOutCubic,
              tween: Tween<double>(end: targetScale),
              builder: (context, scale, _) {
                return SizedBox(
                  // Fixed maximum hitbox so closing is easy when open
                  width: openSize,
                  height: openSize,
                  child: Align(
                    alignment: Alignment.bottomLeft,
                    child: GestureDetector(
                      behavior: HitTestBehavior.opaque,
                      onTap: () {
                        if (!isSelected && !_tipCooldown) {
                          ScaffoldMessenger.of(context).showSnackBar(
                            const SnackBar(
                              content: Text(
                                'Double tap a bubble to trace a safe path',
                              ),
                              duration: Duration(seconds: 3),
                            ),
                          );
                          _cooldownUntil = DateTime.now().add(
                            const Duration(seconds: 15),
                          );
                        }
                        widget.onToggle();
                      },
                      child: Tooltip(
                        message: widget.meta,
                        child: Transform.scale(
                          scale: scale,
                          alignment: Alignment.bottomLeft,
                          child: Container(
                            width: openSize,
                            height: openSize,
                            padding: isSelected
                                ? const EdgeInsets.all(12)
                                : EdgeInsets.zero,
                            decoration: BoxDecoration(
                              color: isSelected
                                  ? Colors.white
                                  : Colors.blue[100],
                              borderRadius: BorderRadius.circular(
                                isSelected ? 18 : 80,
                              ),
                              boxShadow: highlight
                                  ? [
                                      BoxShadow(
                                        color: Colors.amberAccent.shade100,
                                        blurRadius: 3,
                                        spreadRadius: 10,
                                      ),
                                    ]
                                  : const [
                                      BoxShadow(
                                        color: Colors.black26,
                                        blurRadius: 6,
                                        spreadRadius: 2,
                                      ),
                                    ],
                            ),
                            child: AnimatedSwitcher(
                              duration: const Duration(milliseconds: 180),
                              switchInCurve: Curves.easeOutCubic,
                              switchOutCurve: Curves.easeInCubic,
                              layoutBuilder: (currentChild, previousChildren) {
                                return Stack(
                                  fit: StackFit.expand,
                                  children: <Widget>[
                                    ...previousChildren,
                                    if (currentChild != null) currentChild,
                                  ],
                                );
                              },
                              child: isSelected
                                  ? _BubbleTextContent(
                                      key: const ValueKey('open'),
                                      title: widget.meta,
                                      description: widget.description,
                                    )
                                  : _BubbleIconContent(
                                      key: const ValueKey('closed'),
                                      child: widget.icon,
                                    ),
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
                );
              },
            ),
          ),
        );
      },
    );
  }
}

class _BubbleIconContent extends StatelessWidget {
  final Widget child;
  const _BubbleIconContent({super.key, required this.child});

  @override
  Widget build(BuildContext context) {
    return IconTheme(
      data: const IconThemeData(color: Colors.black87, size: 20),
      child: DefaultTextStyle(
        style: const TextStyle(
          color: Colors.black87,
          fontSize: 20,
          fontWeight: FontWeight.w700,
        ),
        child: Center(child: child),
      ),
    );
  }
}

class _BubbleTextContent extends StatelessWidget {
  final String title;
  final String description;

  const _BubbleTextContent({
    super.key,
    required this.title,
    required this.description,
  });

  @override
  Widget build(BuildContext context) {
    return Material(
      color: Colors.transparent,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          // Title
          Text(
            title,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: const TextStyle(
              color: Colors.black87,
              fontSize: 14,
              fontWeight: FontWeight.w700,
            ),
          ),
          const SizedBox(height: 6),
          // Scrollable description
          Expanded(
            child: SingleChildScrollView(
              physics: const BouncingScrollPhysics(),
              child: Text(
                description,
                style: const TextStyle(
                  color: Colors.black87,
                  fontSize: 12.5,
                  height: 1.25,
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}
