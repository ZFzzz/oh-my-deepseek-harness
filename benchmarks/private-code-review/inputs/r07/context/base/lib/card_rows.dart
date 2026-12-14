import 'package:flutter/widgets.dart';

typedef CardEntry = ({int id, String title});
List<Widget> rows(List<CardEntry> cards, Widget Function(Key, String) build) {
  return [for (final c in cards) build(ValueKey(c.id), c.title)];
}
