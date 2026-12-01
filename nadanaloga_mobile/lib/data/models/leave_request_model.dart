import 'package:flutter/material.dart';

import '../../config/theme/app_colors.dart';

/// A leave request, from GET /api/leave-requests. A family asks for a child
/// (kind 'student'), a teacher for herself (kind 'teacher'). The admin decides
/// any request; a teacher decides her own students'. The requester may cancel
/// while it is pending or approved.
class LeaveRequest {
  final int id;
  final String kind; // student | teacher
  final int userId;
  final String personName;
  final String? personRole;
  final String? personPhoto;
  final int? requestedBy;
  final String? requestedByName;
  final String? batchNames;
  final String fromDate; // YYYY-MM-DD
  final String toDate; // YYYY-MM-DD
  final int days;
  final String reason;
  final String status; // pending | approved | rejected | cancelled
  final String? decidedByName;
  final String? decidedAt;
  final String? decisionNote;

  /// Asked by me, or for me.
  final bool mine;

  /// The server says I may approve or decline it right now.
  final bool canDecide;

  const LeaveRequest({
    required this.id,
    this.kind = 'student',
    this.userId = 0,
    this.personName = '',
    this.personRole,
    this.personPhoto,
    this.requestedBy,
    this.requestedByName,
    this.batchNames,
    this.fromDate = '',
    this.toDate = '',
    this.days = 1,
    this.reason = '',
    this.status = 'pending',
    this.decidedByName,
    this.decidedAt,
    this.decisionNote,
    this.mine = false,
    this.canDecide = false,
  });

  bool get isStudent => kind == 'student';
  bool get isTeacher => kind == 'teacher';
  bool get isPending => status == 'pending';
  bool get isApproved => status == 'approved';
  bool get isRejected => status == 'rejected';
  bool get isCancelled => status == 'cancelled';

  /// The requester may withdraw it until it is declined or over.
  bool get canCancel => mine && (isPending || isApproved);

  /// The requester is someone other than the person on leave (a parent).
  bool get askedByOther =>
      requestedByName != null &&
      requestedBy != null &&
      requestedBy != userId &&
      requestedByName != personName;

  factory LeaveRequest.fromJson(Map<String, dynamic> j) {
    int? intOrNull(dynamic v) =>
        v == null ? null : (v is num ? v.toInt() : int.tryParse('$v'));
    String? str(dynamic v) {
      final s = v?.toString().trim();
      return (s == null || s.isEmpty) ? null : s;
    }

    final from = (str(j['from_date']) ?? '').length >= 10
        ? str(j['from_date'])!.substring(0, 10)
        : (str(j['from_date']) ?? '');
    final to = (str(j['to_date']) ?? '').length >= 10
        ? str(j['to_date'])!.substring(0, 10)
        : (str(j['to_date']) ?? from);
    final status = str(j['status']) ?? 'pending';
    return LeaveRequest(
      id: intOrNull(j['id']) ?? 0,
      kind: str(j['kind']) == 'teacher' ? 'teacher' : 'student',
      userId: intOrNull(j['user_id']) ?? 0,
      personName: str(j['person_name']) ?? 'Student',
      personRole: str(j['person_role']),
      personPhoto: str(j['person_photo']),
      requestedBy: intOrNull(j['requested_by']),
      requestedByName: str(j['requested_by_name']),
      batchNames: str(j['batch_names']),
      fromDate: from,
      toDate: to,
      days: intOrNull(j['days']) ?? leaveDays(from, to),
      reason: str(j['reason']) ?? '',
      status: const {'pending', 'approved', 'rejected', 'cancelled'}
              .contains(status)
          ? status
          : 'pending',
      decidedByName: str(j['decided_by_name']),
      decidedAt: str(j['decided_at']),
      decisionNote: str(j['decision_note']),
      mine: j['mine'] == true,
      canDecide: j['can_decide'] == true,
    );
  }

  static List<LeaveRequest> listFrom(dynamic v) => v is List
      ? v
          .whereType<Map>()
          .map((m) => LeaveRequest.fromJson(Map<String, dynamic>.from(m)))
          .toList()
      : const [];

  /// "Tue, 8 Dec", or "Wed, 2 Dec – Fri, 4 Dec · 3 days".
  String get when => leaveWhen(fromDate, toDate, days);
}

/// Label and colour for a status chip: Waiting (amber), Approved (green),
/// Declined (red), Cancelled (grey) — as on the website.
(String, Color) leaveStatusLabel(String status) => switch (status) {
      'approved' => ('Approved', const Color(0xFF15803D)),
      'rejected' => ('Declined', AppColors.error),
      'cancelled' => ('Cancelled', AppColors.textSecondary),
      _ => ('Waiting', const Color(0xFFB45309)),
    };

const _lvWeekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const _lvMonths = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

DateTime? _lvDate(String? ymd) => (ymd == null || ymd.length < 10)
    ? null
    : DateTime.tryParse(ymd.substring(0, 10));

/// "Tue, 8 Dec" from "2026-12-08".
String leaveDayLabel(String? ymd) {
  final d = _lvDate(ymd);
  if (d == null) return ymd ?? '';
  return '${_lvWeekdays[d.weekday - 1]}, ${d.day} ${_lvMonths[d.month - 1]}';
}

/// Days covered, both ends included; 1 when the dates do not parse.
int leaveDays(String from, String to) {
  final a = _lvDate(from), b = _lvDate(to);
  if (a == null || b == null) return 1;
  return b.difference(a).inDays + 1;
}

/// "Tue, 8 Dec" for one day, else "Wed, 2 Dec – Fri, 4 Dec · 3 days".
String leaveWhen(String from, String to, [int? days]) {
  if (to.isEmpty || to == from) return leaveDayLabel(from);
  final n = days ?? leaveDays(from, to);
  return '${leaveDayLabel(from)} – ${leaveDayLabel(to)} · $n ${n == 1 ? 'day' : 'days'}';
}

/// "YYYY-MM-DD" for a local date.
String leaveIso(DateTime d) =>
    '${d.year}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';
