import java.util.concurrent.Executor;
import java.util.function.Consumer;

record ReportTask(Executor executor, Consumer<String> publish) {
    void complete(String report) {
        publish.accept(report);
    }
}
