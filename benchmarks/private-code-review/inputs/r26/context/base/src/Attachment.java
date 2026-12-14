import java.io.IOException;
import java.io.InputStream;

final class Attachment {
    static byte[] receive(InputStream source) throws IOException {
        return source.readAllBytes();
    }
}
