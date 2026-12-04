import 'package:flutter/material.dart';

/// "Date of joining" for a student: tap to pick. A mid-month joiner is billed
/// from this day; a future date means no bill until then.
class JoinDateField extends StatelessWidget {
  final DateTime? value;
  final ValueChanged<DateTime?> onChanged;

  const JoinDateField({super.key, required this.value, required this.onChanged});

  /// The server's date (`2026-12-01` or an ISO timestamp) as a local date.
  static DateTime? parse(String? v) {
    if (v == null || v.isEmpty) return null;
    final d = DateTime.tryParse(v);
    if (d == null) return null;
    final l = v.length <= 10 ? d : d.toLocal();
    return DateTime(l.year, l.month, l.day);
  }

  /// yyyy-mm-dd for the server.
  static String? format(DateTime? d) => d == null
      ? null
      : '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';

  static const _months = [
    'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'
  ];

  @override
  Widget build(BuildContext context) {
    return InkWell(
      borderRadius: BorderRadius.circular(8),
      onTap: () async {
        final now = DateTime.now();
        final picked = await showDatePicker(
          context: context,
          initialDate: value ?? now,
          firstDate: DateTime(2000),
          lastDate: DateTime(now.year + 1, 12, 31),
          helpText: 'Date of joining',
        );
        if (picked != null) onChanged(picked);
      },
      child: InputDecorator(
        decoration: const InputDecoration(
          labelText: 'Date of joining',
          prefixIcon: Icon(Icons.event),
          helperText: 'A mid-month joiner is billed from this day.',
          suffixIcon: Icon(Icons.edit_calendar_outlined),
        ),
        child: Text(value == null
            ? 'Not set'
            : '${value!.day} ${_months[value!.month - 1]} ${value!.year}'),
      ),
    );
  }
}
