abstract interface class Picker {
  Future<String?> pick();
}

Future<String?> chooseReceipt(Picker picker) async {
  final path = await picker.pick();
  return path;
}
