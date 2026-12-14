Duration waitDuration(Map<String, int> request) {
  return Duration(milliseconds: request['timeoutMs']!);
}
