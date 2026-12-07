import 'package:flutter/material.dart' show Color, IconData, Icons;

/// A single student's make-up: after missing a class, the student joins
/// another batch's class on a later day (any course; the admin arranges it).
/// Not to be confused with a batch make-up (MakeupRow), which gives a whole
/// cancelled class back.
///
/// Shown everywhere with the same icon and colour so a guest stands out.
const IconData studentMakeupIcon = Icons.swap_horiz_rounded;
const Color studentMakeupColor = Color(0xFF7C3AED);

int? _int(dynamic v) =>
    v == null ? null : (v is num ? v.toInt() : int.tryParse('$v'));

String? _str(dynamic v) {
  final s = v?.toString().trim();
  return (s == null || s.isEmpty) ? null : s;
}

String? _ymd(dynamic v) {
  final s = _str(v);
  return s == null ? null : (s.length > 10 ? s.substring(0, 10) : s);
}

String? _hhmm(dynamic v) {
  final s = _str(v);
  return s == null ? null : (s.length > 5 ? s.substring(0, 5) : s);
}

bool _bool(dynamic v) => v == true || v == 1 || v == 'true';

List<Map<String, dynamic>> _maps(dynamic v) => v is List
    ? v.whereType<Map>().map((m) => Map<String, dynamic>.from(m)).toList()
    : const [];

/// GET /api/student-makeups (and `student_makeups` in a student's record).
class StudentMakeup {
  final int id;
  final int? studentId;
  final String studentName;
  final String status; // scheduled | attended | absent
  final String? note;
  final String? createdByName;
  final int? missedSessionId;
  final String? missedDate;
  final String? missedBatch;
  final int? batchId;
  final String batchName;
  final String? courseName;
  final String? teacherName;
  final String? makeupDate;
  final String? startTime;
  final String? endTime;

  const StudentMakeup({
    required this.id,
    this.studentId,
    this.studentName = '',
    this.status = 'scheduled',
    this.note,
    this.createdByName,
    this.missedSessionId,
    this.missedDate,
    this.missedBatch,
    this.batchId,
    this.batchName = '',
    this.courseName,
    this.teacherName,
    this.makeupDate,
    this.startTime,
    this.endTime,
  });

  bool get isScheduled => status == 'scheduled';

  factory StudentMakeup.fromJson(Map<String, dynamic> j) => StudentMakeup(
        id: _int(j['id']) ?? 0,
        studentId: _int(j['student_id']),
        studentName: _str(j['student_name']) ?? '',
        status: _str(j['status']) ?? 'scheduled',
        note: _str(j['note']),
        createdByName: _str(j['created_by_name']),
        missedSessionId: _int(j['missed_session_id']),
        missedDate: _ymd(j['missed_date']),
        missedBatch: _str(j['missed_batch']),
        batchId: _int(j['batch_id']),
        batchName: _str(j['batch_name']) ?? 'Batch',
        courseName: _str(j['course_name']),
        teacherName: _str(j['teacher_name']),
        makeupDate: _ymd(j['makeup_date']),
        startTime: _hhmm(j['start_time']),
        endTime: _hhmm(j['end_time']),
      );

  static List<StudentMakeup> listFrom(dynamic v) =>
      _maps(v).map(StudentMakeup.fromJson).toList();

  String get statusLabel => switch (status) {
        'attended' => 'Attended',
        'absent' => 'Missed',
        'cancelled' => 'Cancelled',
        _ => 'Scheduled',
      };
}

/// GET /api/student-makeups/absences: an absence that has no make-up yet.
class MakeupAbsence {
  final int studentId;
  final String studentName;
  final String? userId;
  final String? phone;
  final int? sessionId;
  final String date;
  final int? batchId;
  final String batchName;
  final String? courseName;
  final int? courseId;

  const MakeupAbsence({
    required this.studentId,
    this.studentName = '',
    this.userId,
    this.phone,
    this.sessionId,
    this.date = '',
    this.batchId,
    this.batchName = '',
    this.courseName,
    this.courseId,
  });

  factory MakeupAbsence.fromJson(Map<String, dynamic> j) => MakeupAbsence(
        studentId: _int(j['student_id']) ?? 0,
        studentName: _str(j['student_name']) ?? 'Student',
        userId: _str(j['user_id']),
        phone: _str(j['phone']),
        sessionId: _int(j['session_id']),
        date: _ymd(j['date']) ?? '',
        batchId: _int(j['batch_id']),
        batchName: _str(j['batch_name']) ?? 'Batch',
        courseName: _str(j['course_name']),
        courseId: _int(j['course_id']),
      );

  static List<MakeupAbsence> listFrom(dynamic v) =>
      _maps(v).map(MakeupAbsence.fromJson).toList();
}

/// GET /api/student-makeups/options: a class the student could join.
class MakeupOption {
  final int batchId;
  final String batchName;
  final int? courseId;
  final String? courseName;
  final int? teacherId;
  final String? teacherName;
  final String? mode;
  final String date;
  final String? day;
  final String? startTime;
  final String? endTime;
  final int students;
  final int makeupGuests;
  final bool sameCourse;
  final bool sameTeacher;

  const MakeupOption({
    required this.batchId,
    this.batchName = '',
    this.courseId,
    this.courseName,
    this.teacherId,
    this.teacherName,
    this.mode,
    this.date = '',
    this.day,
    this.startTime,
    this.endTime,
    this.students = 0,
    this.makeupGuests = 0,
    this.sameCourse = false,
    this.sameTeacher = false,
  });

  /// Identifies one class (batch + day), like the website's optKey.
  String get key => '$batchId|$date';

  factory MakeupOption.fromJson(Map<String, dynamic> j) => MakeupOption(
        batchId: _int(j['batch_id']) ?? 0,
        batchName: _str(j['batch_name']) ?? 'Batch',
        courseId: _int(j['course_id']),
        courseName: _str(j['course_name']),
        teacherId: _int(j['teacher_id']),
        teacherName: _str(j['teacher_name']),
        mode: _str(j['mode']),
        date: _ymd(j['date']) ?? '',
        day: _str(j['day']),
        startTime: _hhmm(j['start_time']),
        endTime: _hhmm(j['end_time']),
        students: _int(j['students']) ?? 0,
        makeupGuests: _int(j['makeup_guests']) ?? 0,
        sameCourse: _bool(j['same_course']),
        sameTeacher: _bool(j['same_teacher']),
      );

  static List<MakeupOption> listFrom(dynamic v) =>
      _maps(v).map(MakeupOption.fromJson).toList();
}

/// One missed class still to be made up (inside [MakeupOwed]).
class MakeupMissed {
  final int sessionId;
  final String date;
  final int? batchId;
  final String batchName;
  final int? courseId;
  final String? courseName;
  final int? teacherId;
  final String? teacherName;

  const MakeupMissed({
    required this.sessionId,
    this.date = '',
    this.batchId,
    this.batchName = '',
    this.courseId,
    this.courseName,
    this.teacherId,
    this.teacherName,
  });

  factory MakeupMissed.fromJson(Map<String, dynamic> j) => MakeupMissed(
        sessionId: _int(j['session_id']) ?? 0,
        date: _ymd(j['date']) ?? '',
        batchId: _int(j['batch_id']),
        batchName: _str(j['batch_name']) ?? 'Batch',
        courseId: _int(j['course_id']),
        courseName: _str(j['course_name']),
        teacherId: _int(j['teacher_id']),
        teacherName: _str(j['teacher_name']),
      );
}

/// GET /api/student-makeups/owed: one student with every missed class that
/// has no make-up yet (most missed first).
class MakeupOwed {
  final int studentId;
  final String studentName;
  final String? userId;
  final String? phone;
  final List<MakeupMissed> missed;
  final List<String> courses;
  final List<String> batches;
  final int missedCount;
  final int arrangedCount;

  const MakeupOwed({
    required this.studentId,
    this.studentName = '',
    this.userId,
    this.phone,
    this.missed = const [],
    this.courses = const [],
    this.batches = const [],
    this.missedCount = 0,
    this.arrangedCount = 0,
  });

  static List<String> _strings(dynamic v) => v is List
      ? v.map(_str).whereType<String>().toList()
      : const [];

  factory MakeupOwed.fromJson(Map<String, dynamic> j) {
    final missed = _maps(j['missed']).map(MakeupMissed.fromJson).toList();
    return MakeupOwed(
      studentId: _int(j['student_id']) ?? 0,
      studentName: _str(j['student_name']) ?? 'Student',
      userId: _str(j['user_id']),
      phone: _str(j['phone']),
      missed: missed,
      courses: _strings(j['courses']),
      batches: _strings(j['batches']),
      missedCount: _int(j['missed_count']) ?? missed.length,
      arrangedCount: _int(j['arranged_count']) ?? 0,
    );
  }

  static List<MakeupOwed> listFrom(dynamic v) =>
      _maps(v).map(MakeupOwed.fromJson).toList();

  /// Their oldest missed class (the one a group make-up covers).
  MakeupMissed? get oldest {
    if (missed.isEmpty) return null;
    return ([...missed]..sort((a, b) => a.date.compareTo(b.date))).first;
  }
}

/// Auto-pick (mirrors the website): for each missed class, oldest first, the
/// nearest class of the same course not already picked; the same teacher is
/// preferred on equal dates. Returns session id -> option key.
Map<int, String> autoPickMakeups(
    List<MakeupMissed> missed, List<MakeupOption> options) {
  int b(bool v) => v ? 1 : 0;
  final pool = [...options]..sort((a, c) {
      var r = b(c.sameCourse) - b(a.sameCourse);
      if (r != 0) return r;
      r = a.date.compareTo(c.date);
      if (r != 0) return r;
      r = b(c.sameTeacher) - b(a.sameTeacher);
      if (r != 0) return r;
      return (a.startTime ?? '').compareTo(c.startTime ?? '');
    });
  final used = <String>{};
  final out = <int, String>{};
  final ordered = [...missed]..sort((a, c) => a.date.compareTo(c.date));
  for (final m in ordered) {
    MakeupOption? pick;
    for (final o in pool) {
      if (!used.contains(o.key) &&
          (m.courseId == null || o.courseId == m.courseId)) {
        pick = o;
        break;
      }
    }
    if (pick == null) {
      for (final o in pool) {
        if (!used.contains(o.key)) {
          pick = o;
          break;
        }
      }
    }
    if (pick != null) {
      used.add(pick.key);
      out[m.sessionId] = pick.key;
    }
  }
  return out;
}
