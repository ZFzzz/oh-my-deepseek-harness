import 'package:flutter/foundation.dart';

class CartState {
  final items = ValueNotifier<List<String>>(<String>[]);

  void append(String sku) {
    items.value = [...items.value, sku];
  }
}
