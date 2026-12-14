import java.util.Comparator;
import java.util.List;

record Dispatch(int priority) {
    static void sort(List<Dispatch> rows) {
        rows.sort((a, b) -> Integer.compare(b.priority(), a.priority()));
    }
}
