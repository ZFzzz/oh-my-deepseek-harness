import java.util.ArrayList;
import java.util.List;

final class Headers {
    static List<String> copy(ArrayList<String> values) {
        var result = new ArrayList<String>();
        result.addAll(values);
        return result;
    }
}
