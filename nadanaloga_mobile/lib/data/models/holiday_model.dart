/// A school-wide day off (GET /api/holidays, and `holidays` in the family
/// home summary). No classes are held that day.
class Holiday {
  final int? id;
  final String date; // YYYY-MM-DD
  final String name;
  final String? note;

  const Holiday({this.id, required this.date, this.name = '', this.note});

  factory Holiday.fromJson(Map<String, dynamic> j) {
    final rawId = j['id'];
    final d = (j['date'] ?? '').toString().trim();
    final note = (j['note'] ?? '').toString().trim();
    return Holiday(
      id: rawId == null
          ? null
          : (rawId is num ? rawId.toInt() : int.tryParse('$rawId')),
      date: d.length > 10 ? d.substring(0, 10) : d,
      name: (j['name'] ?? '').toString().trim(),
      note: note.isEmpty ? null : note,
    );
  }

  static List<Holiday> listFrom(dynamic v) => v is List
      ? v
          .whereType<Map>()
          .map((m) => Holiday.fromJson(Map<String, dynamic>.from(m)))
          .where((h) => h.date.isNotEmpty)
          .toList()
      : const [];

  DateTime? get day =>
      date.length < 10 ? null : DateTime.tryParse(date.substring(0, 10));

  /// Whether the date is before today (local).
  bool get isPast {
    final d = day;
    if (d == null) return false;
    final n = DateTime.now();
    return d.isBefore(DateTime(n.year, n.month, n.day));
  }
}
