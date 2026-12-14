import java.util.Map;
record Badge(String text) {
    Map<String, String> encode() {
        return Map.of("badge", text);
    }
}
