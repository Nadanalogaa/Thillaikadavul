import 'package:flutter/material.dart';

import '../../../config/theme/app_colors.dart';
import '../../../config/theme/app_text_styles.dart';
import '../../../core/network/api_client.dart';
import '../../../core/utils/date_display.dart';
import '../../../data/models/student_makeup_model.dart';
import '../../../di/injection_container.dart';
import '../admin/insights/dashboard_widgets.dart';
import '../holidays/holidays_screen.dart' show holidayColor, holidayIcon;
import 'mark_attendance_screen.dart';

/// Admin: every class on one day — who came, who was absent, which classes
/// are still not marked — across all batches (GET /api/attendance/day).
class AttendanceDayScreen extends StatefulWidget {
  const AttendanceDayScreen({super.key});

  @override
  State<AttendanceDayScreen> createState() => _AttendanceDayScreenState();
}

const _statuses = ['present', 'absent', 'late', 'excused'];

(String, Color) _statusStyle(String s) => switch (s) {
      'present' => ('Present', AppColors.success),
      'absent' => ('Absent', AppColors.error),
      'late' => ('Late', Colors.orange),
      'excused' => ('Excused', AppColors.textSecondary),
      _ => ('Make-up', studentMakeupColor),
    };

class _Name {
  final int id;
  final String name;
  final bool makeup;
  const _Name(this.id, this.name, this.makeup);
}

class _DayClass {
  final int batchId;
  final String batchName;
  final String? courseName;
  final String? teacherName;
  final String? mode;
  final String? startTime;
  final String? endTime;
  final bool isMakeupClass;
  final int students;
  final int makeupGuests;
  final String state;
  final String? cancelReason;
  final Map<String, int> counts;
  final Map<String, List<_Name>> names;

  const _DayClass({
    required this.batchId,
    required this.batchName,
    this.courseName,
    this.teacherName,
    this.mode,
    this.startTime,
    this.endTime,
    this.isMakeupClass = false,
    this.students = 0,
    this.makeupGuests = 0,
    this.state = 'not_marked',
    this.cancelReason,
    this.counts = const {},
    this.names = const {},
  });

  static int _i(dynamic v) => v is num ? v.toInt() : int.tryParse('$v') ?? 0;
  static String? _s(dynamic v) {
    final s = v?.toString().trim();
    return s == null || s.isEmpty ? null : s;
  }

  factory _DayClass.fromJson(Map<String, dynamic> j) {
    final c = j['counts'] is Map ? Map<String, dynamic>.from(j['counts']) : {};
    final n = j['names'] is Map ? Map<String, dynamic>.from(j['names']) : {};
    return _DayClass(
      batchId: _i(j['batch_id']),
      batchName: _s(j['batch_name']) ?? 'Batch',
      courseName: _s(j['course_name']),
      teacherName: _s(j['teacher_name']),
      mode: _s(j['mode']),
      startTime: _s(j['start_time']),
      endTime: _s(j['end_time']),
      isMakeupClass: j['is_makeup_class'] == true,
      students: _i(j['students']),
      makeupGuests: _i(j['makeup_guests']),
      state: _s(j['state']) ?? 'not_marked',
      cancelReason: _s(j['cancel_reason']),
      counts: {for (final s in _statuses) s: _i(c[s])},
      names: {
        for (final s in _statuses)
          s: [
            if (n[s] is List)
              for (final x in (n[s] as List).whereType<Map>())
                _Name(_i(x['id']), _s(x['name']) ?? 'Student',
                    x['makeup'] == true),
          ],
      },
    );
  }

  String get timing => [formatDisplayTime(startTime), formatDisplayTime(endTime)]
      .where((s) => s.isNotEmpty)
      .join(' – ');

  /// Names for a status, or every make-up guest for 'makeup'.
  List<_Name> namesFor(String status) => status == 'makeup'
      ? [for (final s in _statuses) ...?names[s]?.where((x) => x.makeup)]
      : names[status] ?? const [];
}

class _AttendanceDayScreenState extends State<AttendanceDayScreen> {
  DateTime _date = DateTime.now();
  String? _mode; // null = all, 'offline', 'online'
  bool _loading = true;
  String? _error;
  String? _holiday;
  Map<String, int> _totals = const {};
  List<_DayClass> _classes = const [];

  static String _two(int n) => n.toString().padLeft(2, '0');
  String get _iso => '${_date.year}-${_two(_date.month)}-${_two(_date.day)}';

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final r = await sl<ApiClient>().getAttendanceDay(_iso, mode: _mode);
      final code = r.statusCode ?? 0;
      if (!mounted) return;
      if (code < 200 || code >= 300 || r.data is! Map) {
        setState(() {
          _error = r.data is Map && r.data['message'] is String
              ? r.data['message'] as String
              : 'Could not load attendance for this day.';
          _loading = false;
        });
        return;
      }
      final data = Map<String, dynamic>.from(r.data as Map);
      final t = data['totals'] is Map ? Map<String, dynamic>.from(data['totals']) : {};
      final h = data['holiday']?.toString().trim();
      setState(() {
        _holiday = h == null || h.isEmpty ? null : h;
        _totals = {
          for (final e in t.entries)
            '${e.key}': e.value is num ? (e.value as num).toInt() : 0
        };
        _classes = [
          if (data['classes'] is List)
            for (final c in (data['classes'] as List).whereType<Map>())
              _DayClass.fromJson(Map<String, dynamic>.from(c)),
        ];
        _loading = false;
      });
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _error = 'Connection error. Please try again.';
        _loading = false;
      });
    }
  }

  void _shift(int days) {
    setState(() => _date = _date.add(Duration(days: days)));
    _load();
  }

  Future<void> _pickDate() async {
    final now = DateTime.now();
    final picked = await showDatePicker(
      context: context,
      initialDate: _date,
      firstDate: DateTime(now.year - 2),
      lastDate: now.add(const Duration(days: 365)),
    );
    if (picked != null && mounted) {
      setState(() => _date = picked);
      _load();
    }
  }

  void _showNames(String status, List<_DayClass> classes) {
    final (shortLabel, color) = _statusStyle(status);
    final label = status == 'makeup' ? 'Make-up guests' : shortLabel;
    final groups = [
      for (final c in classes)
        if (c.namesFor(status).isNotEmpty ||
            (status == 'makeup' && c.makeupGuests > 0))
          (c, c.namesFor(status)),
    ];
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (sheet) => DraggableScrollableSheet(
        expand: false,
        initialChildSize: 0.6,
        maxChildSize: 0.92,
        builder: (_, scroll) => ListView(
          controller: scroll,
          padding: const EdgeInsets.fromLTRB(20, 0, 20, 24),
          children: [
            Text(
                classes.length == 1
                    ? '$label · ${classes.first.batchName}'
                    : '$label · ${formatDisplayDate(_iso)}',
                style: AppTextStyles.h4.copyWith(color: color)),
            const SizedBox(height: 8),
            if (groups.isEmpty)
              const Padding(
                padding: EdgeInsets.symmetric(vertical: 24),
                child: Text('Nobody.',
                    textAlign: TextAlign.center, style: AppTextStyles.caption),
              ),
            for (final (c, names) in groups) ...[
              if (classes.length > 1)
                Padding(
                  padding: const EdgeInsets.only(top: 10, bottom: 4),
                  child: Text(
                    '${c.batchName}${c.timing.isEmpty ? '' : ' · ${c.timing}'}',
                    style: AppTextStyles.labelLarge,
                  ),
                ),
              // Guests are only named once the class is marked.
              if (names.isEmpty && status == 'makeup')
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 4),
                  child: Row(
                    children: [
                      const Icon(studentMakeupIcon,
                          size: 18, color: studentMakeupColor),
                      const SizedBox(width: 10),
                      Expanded(
                        child: Text(
                          '${c.makeupGuests} make-up ${c.makeupGuests == 1 ? 'guest' : 'guests'} expected · names show once attendance is marked',
                          style: AppTextStyles.bodySmall
                              .copyWith(color: AppColors.textSecondary),
                        ),
                      ),
                    ],
                  ),
                ),
              for (final n in names)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 4),
                  child: Row(
                    children: [
                      Icon(n.makeup ? studentMakeupIcon : Icons.person_outline,
                          size: 18,
                          color: n.makeup ? studentMakeupColor : color),
                      const SizedBox(width: 10),
                      Expanded(
                          child: Text(n.name, style: AppTextStyles.bodyMedium)),
                      if (n.makeup) _chip('Make-up', studentMakeupColor),
                    ],
                  ),
                ),
            ],
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final isToday = DateUtils.isSameDay(_date, DateTime.now());
    return Scaffold(
      backgroundColor: AppColors.background,
      appBar: AppBar(title: const Text('Attendance by day')),
      body: Column(
        children: [
          Container(
            color: AppColors.primary.withValues(alpha: 0.06),
            padding: const EdgeInsets.fromLTRB(4, 6, 4, 6),
            child: Row(
              children: [
                IconButton(
                  tooltip: 'Previous day',
                  icon: const Icon(Icons.chevron_left),
                  onPressed: () => _shift(-1),
                ),
                Expanded(
                  child: InkWell(
                    onTap: _pickDate,
                    borderRadius: BorderRadius.circular(8),
                    child: Padding(
                      padding: const EdgeInsets.symmetric(vertical: 8),
                      child: Row(
                        mainAxisAlignment: MainAxisAlignment.center,
                        children: [
                          const Icon(Icons.calendar_today_outlined,
                              size: 16, color: AppColors.primary),
                          const SizedBox(width: 6),
                          Flexible(
                            child: Text(
                              '${formatDisplayDate(_iso)}${isToday ? ' · Today' : ''}',
                              style: AppTextStyles.labelLarge,
                              overflow: TextOverflow.ellipsis,
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
                IconButton(
                  tooltip: 'Next day',
                  icon: const Icon(Icons.chevron_right),
                  onPressed: () => _shift(1),
                ),
              ],
            ),
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 10, 16, 0),
            child: Row(
              children: [
                for (final (value, label) in const [
                  (null, 'All'),
                  ('offline', 'Offline'),
                  ('online', 'Online'),
                ]) ...[
                  ChoiceChip(
                    label: Text(label),
                    selected: _mode == value,
                    onSelected: (_) {
                      if (_mode == value) return;
                      setState(() => _mode = value);
                      _load();
                    },
                  ),
                  const SizedBox(width: 8),
                ],
                const Spacer(),
                if (!isToday)
                  TextButton(
                    onPressed: () {
                      setState(() => _date = DateTime.now());
                      _load();
                    },
                    child: const Text('Today'),
                  ),
              ],
            ),
          ),
          Expanded(child: _body()),
        ],
      ),
    );
  }

  Widget _body() {
    if (_loading && _classes.isEmpty && _holiday == null) {
      return const Center(child: CircularProgressIndicator());
    }
    if (_error != null) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(32),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(_error!,
                  textAlign: TextAlign.center, style: AppTextStyles.bodyMedium),
              const SizedBox(height: 12),
              OutlinedButton(onPressed: _load, child: const Text('Try again')),
            ],
          ),
        ),
      );
    }
    int t(String k) => _totals[k] ?? 0;
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 32),
        children: [
          if (_loading) const LinearProgressIndicator(minHeight: 2),
          if (_holiday != null)
            DashPanel(
              border: holidayColor.withValues(alpha: 0.3),
              child: Row(
                children: [
                  const Icon(holidayIcon, color: holidayColor),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Text('Holiday: $_holiday — no classes',
                        style: AppTextStyles.labelLarge
                            .copyWith(color: holidayColor)),
                  ),
                ],
              ),
            ),
          if (_holiday == null || _classes.isNotEmpty) ...[
            if (_holiday != null) const SizedBox(height: 12),
            Text(
              [
                '${t('classes')} ${t('classes') == 1 ? 'class' : 'classes'}',
                '${t('marked')} marked',
                if (t('not_marked') > 0) '${t('not_marked')} not marked',
                if (t('cancelled') > 0) '${t('cancelled')} off',
              ].join(' · '),
              style: AppTextStyles.bodySmall
                  .copyWith(color: AppColors.textSecondary),
            ),
            const SizedBox(height: 10),
            GridView.count(
              crossAxisCount: 3,
              shrinkWrap: true,
              physics: const NeverScrollableScrollPhysics(),
              mainAxisSpacing: 8,
              crossAxisSpacing: 8,
              childAspectRatio: 1.9,
              children: [
                for (final s in [..._statuses, 'makeup'])
                  _totalTile(s, t(s)),
              ],
            ),
            const SizedBox(height: 16),
            if (_classes.isEmpty)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 24),
                child: Text('No classes on this day.',
                    textAlign: TextAlign.center,
                    style: AppTextStyles.bodyMedium
                        .copyWith(color: AppColors.textSecondary)),
              )
            else
              for (final c in _classes)
                Padding(
                  padding: const EdgeInsets.only(bottom: 10),
                  child: _classCard(c),
                ),
          ],
        ],
      ),
    );
  }

  Widget _totalTile(String status, int n) {
    final (label, color) = _statusStyle(status);
    return Material(
      color: color.withValues(alpha: 0.08),
      borderRadius: BorderRadius.circular(14),
      child: InkWell(
        borderRadius: BorderRadius.circular(14),
        onTap: () => _showNames(status, _classes),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
          child: Column(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              Row(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  if (status == 'makeup') ...[
                    const Icon(studentMakeupIcon,
                        size: 18, color: studentMakeupColor),
                    const SizedBox(width: 4),
                  ],
                  Text('$n',
                      style: AppTextStyles.h4
                          .copyWith(color: color, fontWeight: FontWeight.w800)),
                ],
              ),
              Text(label,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: AppTextStyles.caption
                      .copyWith(color: color, fontWeight: FontWeight.w600)),
            ],
          ),
        ),
      ),
    );
  }

  Widget _classCard(_DayClass c) {
    final (stateLabel, stateColor) = switch (c.state) {
      'marked' => ('Marked', AppColors.success),
      'cancelled' => ('Class off', AppColors.error),
      _ => ('Not marked', Colors.orange),
    };
    final meta = [
      if (c.timing.isNotEmpty) c.timing,
      if (c.courseName != null) c.courseName!,
      if (c.teacherName != null) c.teacherName!,
      if (c.mode != null) c.mode!,
    ].join(' · ');
    return DashPanel(
      padding: const EdgeInsets.fromLTRB(14, 12, 12, 12),
      onTap: c.state == 'cancelled' ? null : () => _openMark(c),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(
                child: Text(c.batchName,
                    style: AppTextStyles.labelLarge
                        .copyWith(fontWeight: FontWeight.w700)),
              ),
              if (c.isMakeupClass) ...[
                _chip('Make-up class', const Color(0xFF4F46E5)),
                const SizedBox(width: 6),
              ],
              _chip(stateLabel, stateColor),
            ],
          ),
          if (meta.isNotEmpty) ...[
            const SizedBox(height: 2),
            Text(meta,
                style: AppTextStyles.caption
                    .copyWith(color: AppColors.textSecondary)),
          ],
          const SizedBox(height: 2),
          Text(
            [
              '${c.students} ${c.students == 1 ? 'student' : 'students'}',
              if (c.makeupGuests > 0)
                '+${c.makeupGuests} make-up ${c.makeupGuests == 1 ? 'guest' : 'guests'}',
            ].join(' '),
            style: AppTextStyles.caption.copyWith(color: AppColors.textSecondary),
          ),
          if (c.state == 'cancelled' && c.cancelReason != null) ...[
            const SizedBox(height: 4),
            Text(c.cancelReason!,
                style: AppTextStyles.caption.copyWith(color: AppColors.error)),
          ],
          if (c.state == 'marked') ...[
            const SizedBox(height: 8),
            Wrap(
              spacing: 6,
              runSpacing: 6,
              children: [
                for (final s in _statuses)
                  if ((c.counts[s] ?? 0) > 0 || s == 'present' || s == 'absent')
                    _countChip(c, s),
                if (c.namesFor('makeup').isNotEmpty) _countChip(c, 'makeup'),
              ],
            ),
          ],
        ],
      ),
    );
  }

  Widget _countChip(_DayClass c, String s) {
    final (label, color) = _statusStyle(s);
    final n = s == 'makeup' ? c.namesFor('makeup').length : (c.counts[s] ?? 0);
    return ActionChip(
      visualDensity: VisualDensity.compact,
      avatar: s == 'makeup'
          ? const Icon(studentMakeupIcon, size: 16, color: studentMakeupColor)
          : null,
      label: Text('$label $n'),
      labelStyle: TextStyle(
          color: color, fontWeight: FontWeight.w700, fontSize: 12),
      backgroundColor: color.withValues(alpha: 0.08),
      side: BorderSide(color: color.withValues(alpha: 0.25)),
      onPressed: () => _showNames(s, [c]),
    );
  }

  Future<void> _openMark(_DayClass c) async {
    final changed = await Navigator.of(context).push<bool>(MaterialPageRoute(
      builder: (_) => MarkAttendanceScreen(
        batchId: c.batchId,
        batchName: c.batchName,
        date: _iso,
        timing: c.timing,
      ),
    ));
    if (changed == true && mounted) _load();
  }
}

Widget _chip(String label, Color color) => Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.12),
        borderRadius: BorderRadius.circular(12),
      ),
      child: Text(label,
          style: TextStyle(
              fontSize: 11, fontWeight: FontWeight.w700, color: color)),
    );
