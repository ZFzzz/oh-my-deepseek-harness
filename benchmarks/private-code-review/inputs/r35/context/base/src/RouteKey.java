import java.nio.file.Path;

record RouteKey(String value) {
    static RouteKey of(Path directory) {
        return new RouteKey(directory.toString());
    }
}
