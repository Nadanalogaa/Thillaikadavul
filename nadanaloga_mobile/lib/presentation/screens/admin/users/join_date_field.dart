import 'package:flutter/material.dart';

/// "Date of joining" for a student: tap to pick. The full month is billed
/// whichever day they join; a future date means no bill until then.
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
          helperText: 'The full month is billed whichever day they join.',
          suffixIcon: Icon(Icons.edit_calendar_outlined),
        ),
        child: Text(value == null
            ? 'Not set'
            : '${value!.day} ${_months[value!.month - 1]} ${value!.year}'),
      ),
    );
  }
}

/// A student's date of birth (required): tap to pick; a future day can't be
/// chosen. Inside a [Form] it shows "Choose the date of birth" until set.
class DateOfBirthField extends FormField<DateTime> {
  DateOfBirthField({
    super.key,
    super.initialValue,
    required ValueChanged<DateTime> onChanged,
    String label = 'Date of birth *',
  }) : super(
          validator: (v) => v == null ? 'Choose the date of birth' : null,
          builder: (field) {
            final v = field.value;
            return InkWell(
              borderRadius: BorderRadius.circular(8),
              onTap: () async {
                final now = DateTime.now();
                final today = DateTime(now.year, now.month, now.day);
                final picked = await showDatePicker(
                  context: field.context,
                  initialDate: v ?? DateTime(today.year - 8, today.month, today.day),
                  firstDate: DateTime(1940),
                  lastDate: today,
                  initialDatePickerMode: v == null ? DatePickerMode.year : DatePickerMode.day,
                  helpText: 'Date of birth',
                );
                if (picked != null) {
                  field.didChange(picked);
                  onChanged(picked);
                }
              },
              child: InputDecorator(
                isEmpty: v == null,
                decoration: InputDecoration(
                  labelText: label,
                  prefixIcon: const Icon(Icons.cake_outlined),
                  suffixIcon: const Icon(Icons.edit_calendar_outlined),
                  errorText: field.errorText,
                ),
                child: Text(v == null
                    ? ''
                    : '${v.day} ${JoinDateField._months[v.month - 1]} ${v.year}'),
              ),
            );
          },
        );
}
