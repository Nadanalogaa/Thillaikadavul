import 'package:flutter/material.dart';

import '../../config/theme/app_colors.dart';
import 'confirm_dialog.dart';

/// The app's one way to tell people what happened:
///
///   AppMessage.success(context, 'Saved successfully');
///   AppMessage.error(context, 'Could not save. Please try again.');
///   if (!await AppMessage.confirm(context, title: 'Delete batch?',
///       message: '…', confirmLabel: 'Delete', danger: true)) return;
class AppMessage {
  AppMessage._();

  static void success(BuildContext context, String message) =>
      _show(context, message, Icons.check_circle_rounded, AppColors.success);

  static void error(BuildContext context, String message) => _show(
      context, message, Icons.error_rounded, AppColors.error,
      seconds: 5);

  static void warning(BuildContext context, String message) => _show(
      context, message, Icons.warning_amber_rounded, AppColors.warning,
      seconds: 5);

  static void info(BuildContext context, String message) =>
      _show(context, message, Icons.info_rounded, const Color(0xFF818CF8));

  static void _show(
      BuildContext context, String message, IconData icon, Color color,
      {int seconds = 3}) {
    if (!context.mounted || message.trim().isEmpty) return;
    final messenger = ScaffoldMessenger.maybeOf(context);
    if (messenger == null) return;
    messenger
      ..hideCurrentSnackBar()
      ..showSnackBar(SnackBar(
        duration: Duration(seconds: seconds),
        content: Row(children: [
          Icon(icon, color: color, size: 22),
          const SizedBox(width: 10),
          Expanded(child: Text(message)),
        ]),
      ));
  }

  /// Asks first; true only when they tap the confirm button.
  static Future<bool> confirm(
    BuildContext context, {
    required String title,
    required String message,
    String confirmLabel = 'Confirm',
    bool danger = false,
  }) async {
    final ok = await ConfirmDialog.show(context,
        title: title,
        message: message,
        confirmLabel: confirmLabel,
        confirmColor: danger ? AppColors.error : null);
    return ok == true;
  }
}
