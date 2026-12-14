void focus(void Function(String, Map<String, int>) send, int id) {
  send('view.focus', {'id': id});
}
