import 'package:flutter/material.dart';

class TitleField extends StatefulWidget {
  const TitleField({super.key});
  @override
  State<TitleField> createState() => _TitleFieldState();
}

class _TitleFieldState extends State<TitleField> {
  final controller = TextEditingController();
  @override
  void dispose() {
    controller.dispose();
    super.dispose();
  }
  @override
  Widget build(BuildContext context) => TextField(controller: controller);
}
