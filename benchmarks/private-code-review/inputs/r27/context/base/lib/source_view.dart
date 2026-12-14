import 'package:flutter/widgets.dart';

class SourceView extends StatefulWidget {
  final ChangeNotifier source;
  const SourceView(this.source, {super.key});
  @override
  State<SourceView> createState() => _SourceViewState();
}
class _SourceViewState extends State<SourceView> {
  void refresh() => setState(() {});
  @override
  void initState() {
    super.initState();
    widget.source.addListener(refresh);
  }
  @override
  void didUpdateWidget(SourceView oldWidget) {
    super.didUpdateWidget(oldWidget);
    oldWidget.source.removeListener(refresh);
    widget.source.addListener(refresh);
  }
  @override
  void dispose() {
    widget.source.removeListener(refresh);
    super.dispose();
  }
  @override
  Widget build(BuildContext context) => const SizedBox.shrink();
}
