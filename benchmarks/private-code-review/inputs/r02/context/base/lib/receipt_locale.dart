import 'package:flutter/widgets.dart';

Locale receiptLocale(BuildContext context, Locale? injected) {
  if (injected != null) {
    return injected;
  }
  return Localizations.localeOf(context);
}
