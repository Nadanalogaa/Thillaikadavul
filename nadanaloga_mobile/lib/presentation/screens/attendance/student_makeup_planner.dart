import 'package:flutter/material.dart';

import '../../../config/theme/app_colors.dart';
import '../../../config/theme/app_text_styles.dart';
import '../../../core/network/api_client.dart';
import '../../../data/models/makeup_model.dart';
import '../../../data/models/student_makeup_model.dart';
import '../../../di/injection_container.dart';

// Student make-ups planned per student (mirrors the website's
// StudentMakeupPlanner): plan all of one student's missed classes in one go,
// or arrange several students together into one class.

String _msg(dynamic data, String fallback) =>
    data is Map && data['message'] is String && '${data['message']}'.isNotEmpty
        ? data['message'] as String
        : fallback;

bool _ok(int? code) => (code ?? 0) ~/ 100 == 2;

/// "6:00–7:00 PM" style timing of an option.
String makeupOptionTime(MakeupOption o) {
  final a = makeupClock(o.startTime), b = makeupClock(o.endTime);
  if (a.isEmpty) return '';
  return b.isEmpty ? a : '$a–$b';
}

/// "Sat, 12 Dec · 6:00 PM–7:00 PM".
String makeupOptionWhen(MakeupOption o) {
  final t = makeupOptionTime(o);
  return '${makeupDayLabel(o.date)}${t.isEmpty ? '' : ' · $t'}';
}

/// "Batch name (teacher)".
String makeupOptionWho(MakeupOption o) =>
    '${o.batchName}${o.teacherName == null ? '' : ' (${o.teacherName})'}';

/// The " Not arranged: …" tail of a bulk result.
String _failedTail(dynamic data) {
  final f = data is Map && data['failed'] is List ? data['failed'] as List : const [];
  final msgs = f
      .whereType<Map>()
      .map((m) => '${m['message'] ?? ''}'.trim())
      .where((s) => s.isNotEmpty)
      .join(' ');
  return msgs.isEmpty ? '' : ' Not arranged: $msgs';
}

int _arrangedOf(dynamic data) =>
    data is Map && data['arranged'] is num ? (data['arranged'] as num).toInt() : 0;

/// [booked]: "batchId|date" keys of classes these students already join as
/// a make-up — the server still lists those, so they are left out here.
Future<List<MakeupOption>> _loadOptions(
    List<int> ids, MakeupMissed? first, Set<String> booked) async {
  final r = await sl<ApiClient>().getStudentMakeupOptionsFor(ids,
      courseId: first?.courseId, teacherId: first?.teacherId);
  if (!_ok(r.statusCode) || r.data is! List) {
    throw _msg(r.data, 'Could not load classes.');
  }
  return MakeupOption.listFrom(r.data)
      .where((o) => !booked.contains(o.key))
      .toList();
}

Widget _tag(String text, Color color) => Container(
      padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.12),
        borderRadius: BorderRadius.circular(10),
      ),
      child: Text(text,
          style: TextStyle(
              fontSize: 11, fontWeight: FontWeight.w700, color: color)),
    );

Widget _groupLabel(String text, Color color) => Padding(
      padding: const EdgeInsets.fromLTRB(4, 14, 4, 6),
      child: Text(text.toUpperCase(),
          style: AppTextStyles.caption.copyWith(
              color: color, fontWeight: FontWeight.w800, letterSpacing: 0.6)),
    );

/// One selectable class row (used by the picker and the group sheet).
class _OptionTile extends StatelessWidget {
  final MakeupOption option;
  final bool selected;
  final bool showCourse;
  final String? disabledReason;
  final VoidCallback? onTap;

  const _OptionTile({
    required this.option,
    required this.selected,
    required this.showCourse,
    this.disabledReason,
    this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final o = option;
    final disabled = disabledReason != null;
    final details = [
      makeupOptionWho(o),
      if (showCourse && o.courseName != null) o.courseName!,
      if (o.mode != null) o.mode!,
      '${o.students + o.makeupGuests} in class',
    ].join(' · ');
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Opacity(
        opacity: disabled ? 0.5 : 1,
        child: Material(
          color: selected
              ? AppColors.primary.withValues(alpha: 0.08)
              : Colors.white,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(12),
            side: BorderSide(
                color: selected
                    ? AppColors.primary
                    : AppColors.textHint.withValues(alpha: 0.3)),
          ),
          child: InkWell(
            borderRadius: BorderRadius.circular(12),
            onTap: disabled ? null : onTap,
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 60),
              child: Padding(
                padding: const EdgeInsets.fromLTRB(10, 10, 12, 10),
                child: Row(
                  children: [
                    Icon(
                        selected
                            ? Icons.radio_button_checked
                            : Icons.radio_button_unchecked,
                        color: selected ? AppColors.primary : AppColors.textHint),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(makeupOptionWhen(o),
                              style: AppTextStyles.bodyMedium
                                  .copyWith(fontWeight: FontWeight.w700)),
                          const SizedBox(height: 2),
                          Text(details,
                              style: AppTextStyles.caption
                                  .copyWith(color: AppColors.textSecondary)),
                          if (o.sameTeacher)
                            Padding(
                              padding: const EdgeInsets.only(top: 4),
                              child: _tag('Same teacher', AppColors.success),
                            ),
                          if (disabled)
                            Text(disabledReason!,
                                style: AppTextStyles.caption.copyWith(
                                    color: AppColors.textSecondary,
                                    fontStyle: FontStyle.italic)),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

// ------------------------------------------------------------ plan page ---

/// Full-screen: plan one student's missed classes. Pops a summary message
/// once something was arranged.
class StudentMakeupPlanPage extends StatefulWidget {
  final MakeupOwed owed;

  /// "batchId|date" of classes the student already joins as a make-up.
  final Set<String> booked;
  const StudentMakeupPlanPage(
      {super.key, required this.owed, this.booked = const {}});

  @override
  State<StudentMakeupPlanPage> createState() => _StudentMakeupPlanPageState();
}

class _StudentMakeupPlanPageState extends State<StudentMakeupPlanPage> {
  List<MakeupOption>? _options;
  String? _loadError;
  late final Set<int> _on = {for (final m in widget.owed.missed) m.sessionId};
  Map<int, String> _choice = {};
  final _note = TextEditingController();
  bool _saving = false;
  String? _error;

  MakeupOwed get _owed => widget.owed;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _note.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() {
      _options = null;
      _loadError = null;
    });
    try {
      final o = await _loadOptions(
          [_owed.studentId],
          _owed.missed.isEmpty ? null : _owed.missed.first,
          widget.booked);
      if (!mounted) return;
      setState(() {
        _options = o;
        _choice = autoPickMakeups(_owed.missed, o); // runs once on open
      });
    } catch (e) {
      if (mounted) {
        setState(() =>
            _loadError = e is String ? e : 'Connection error. Please try again.');
      }
    }
  }

  void _autoPick() {
    final o = _options;
    if (o == null) return;
    setState(() {
      _choice = autoPickMakeups(
          _owed.missed.where((m) => _on.contains(m.sessionId)).toList(), o);
      _error = null;
    });
  }

  Map<String, MakeupOption> get _byKey =>
      {for (final o in _options ?? const <MakeupOption>[]) o.key: o};

  List<MakeupMissed> get _chosen => _owed.missed
      .where((m) =>
          _on.contains(m.sessionId) && _byKey.containsKey(_choice[m.sessionId]))
      .toList();

  Future<void> _pick(MakeupMissed m) async {
    final options = _options;
    if (options == null) return;
    // Classes already picked for another missed class can't be picked twice.
    final taken = <String, String>{};
    for (final other in _owed.missed) {
      final k = _choice[other.sessionId];
      if (other.sessionId != m.sessionId && k != null && _on.contains(other.sessionId)) {
        taken[k] = 'Picked for ${makeupDayLabel(other.date)}';
      }
    }
    final picked = await showModalBottomSheet<String>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (_) => _ClassPickerSheet(
        title: 'Make up ${makeupDayLabel(m.date)}',
        subtitle: m.batchName,
        courseName: m.courseName,
        options: options,
        selected: _choice[m.sessionId],
        taken: taken,
      ),
    );
    if (picked == null || !mounted) return;
    setState(() {
      if (picked.isEmpty) {
        _choice.remove(m.sessionId);
      } else {
        _choice[m.sessionId] = picked;
      }
      _error = null;
    });
  }

  Future<void> _save() async {
    final chosen = _chosen;
    if (chosen.isEmpty) {
      setState(() => _error = 'Pick a class for at least one missed class.');
      return;
    }
    setState(() {
      _saving = true;
      _error = null;
    });
    final byKey = _byKey;
    final items = [
      for (final m in chosen)
        {
          'student_id': _owed.studentId,
          'student_name': _owed.studentName,
          'missed_session_id': m.sessionId,
          'batch_id': byKey[_choice[m.sessionId]]!.batchId,
          'date': byKey[_choice[m.sessionId]]!.date,
        }
    ];
    try {
      final r = await sl<ApiClient>()
          .arrangeStudentMakeupsBulk(items, note: _note.text);
      if (!mounted) return;
      if (!_ok(r.statusCode)) {
        setState(() {
          _error = _msg(r.data, 'Could not arrange the make-ups.');
          _saving = false;
        });
        return;
      }
      final n = _arrangedOf(r.data);
      final tail = _failedTail(r.data);
      if (n == 0) {
        setState(() {
          _error = tail.isEmpty ? 'Nothing was arranged.' : tail.trim();
          _saving = false;
        });
        return;
      }
      Navigator.pop(
          context,
          '${_owed.studentName}: $n make-up${n == 1 ? '' : 's'} arranged. '
          'The family gets one message with all the dates.$tail');
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _error = 'Connection error. Please try again.';
        _saving = false;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final options = _options;
    final chosen = _chosen.length;
    final total = _owed.missed.length;
    return Scaffold(
      backgroundColor: AppColors.background,
      appBar: AppBar(
        title: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text('Plan make-ups'),
            Text(_owed.studentName,
                style: const TextStyle(fontSize: 13, color: Colors.white70)),
          ],
        ),
      ),
      body: options == null
          ? Center(
              child: _loadError == null
                  ? const Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        CircularProgressIndicator(),
                        SizedBox(height: 12),
                        Text('Finding classes…'),
                      ],
                    )
                  : Padding(
                      padding: const EdgeInsets.all(24),
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Text(_loadError!,
                              textAlign: TextAlign.center,
                              style: AppTextStyles.bodyMedium),
                          const SizedBox(height: 12),
                          OutlinedButton(
                              onPressed: _load, child: const Text('Try again')),
                        ],
                      ),
                    ),
            )
          : ListView(
              padding: const EdgeInsets.fromLTRB(16, 12, 16, 24),
              children: [
                Row(
                  children: [
                    Expanded(
                      child: Text(
                        '${_owed.missedCount} missed · classes shown skip holidays, cancelled days, full batches and their own class times.',
                        style: AppTextStyles.caption
                            .copyWith(color: AppColors.textSecondary),
                      ),
                    ),
                    const SizedBox(width: 10),
                    OutlinedButton.icon(
                      onPressed: options.isEmpty ? null : _autoPick,
                      icon: const Icon(Icons.auto_awesome_rounded, size: 18),
                      label: const Text('Auto-pick'),
                      style: OutlinedButton.styleFrom(
                        foregroundColor: studentMakeupColor,
                        side: BorderSide(
                            color: studentMakeupColor.withValues(alpha: 0.5)),
                        minimumSize: const Size(0, 44),
                      ),
                    ),
                  ],
                ),
                if (options.isEmpty)
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 20),
                    child: Text(
                        'No class suits ${_owed.studentName} in the next 4 weeks.',
                        style: AppTextStyles.bodyMedium
                            .copyWith(color: AppColors.textSecondary)),
                  ),
                const SizedBox(height: 12),
                for (final m in _owed.missed) _missedRow(m),
                const SizedBox(height: 6),
                TextField(
                  controller: _note,
                  maxLength: 300,
                  textCapitalization: TextCapitalization.sentences,
                  decoration: InputDecoration(
                    labelText: 'Note for the family (optional)',
                    filled: true,
                    fillColor: Colors.white,
                    border: OutlineInputBorder(
                        borderRadius: BorderRadius.circular(12)),
                  ),
                ),
                if (_error != null)
                  Container(
                    margin: const EdgeInsets.only(top: 4),
                    padding: const EdgeInsets.all(10),
                    decoration: BoxDecoration(
                      color: AppColors.error.withValues(alpha: 0.08),
                      borderRadius: BorderRadius.circular(10),
                    ),
                    child: Text(_error!,
                        style: AppTextStyles.bodySmall
                            .copyWith(color: AppColors.error)),
                  ),
              ],
            ),
      bottomNavigationBar: SafeArea(
        top: false,
        child: Container(
          padding: const EdgeInsets.fromLTRB(16, 10, 16, 10),
          decoration: BoxDecoration(
            color: Colors.white,
            boxShadow: [
              BoxShadow(
                  color: Colors.black.withValues(alpha: 0.06),
                  blurRadius: 8,
                  offset: const Offset(0, -2)),
            ],
          ),
          child: Row(
            children: [
              Expanded(
                child: Text('$chosen of $total will be arranged',
                    style: AppTextStyles.bodySmall
                        .copyWith(color: AppColors.textSecondary)),
              ),
              FilledButton(
                onPressed: _saving || chosen == 0 ? null : _save,
                style: FilledButton.styleFrom(
                  backgroundColor: AppColors.primary,
                  minimumSize: const Size(140, 48),
                ),
                child: Text(_saving ? 'Arranging…' : 'Arrange $chosen'),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _missedRow(MakeupMissed m) {
    final on = _on.contains(m.sessionId);
    final o = _byKey[_choice[m.sessionId]];
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: Material(
        color: Colors.white,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(14),
          side: BorderSide(color: AppColors.textHint.withValues(alpha: 0.25)),
        ),
        child: Padding(
          padding: const EdgeInsets.fromLTRB(4, 6, 12, 12),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              InkWell(
                borderRadius: BorderRadius.circular(10),
                onTap: () => setState(() {
                  on ? _on.remove(m.sessionId) : _on.add(m.sessionId);
                }),
                child: Row(
                  children: [
                    Checkbox(
                      value: on,
                      onChanged: (v) => setState(() {
                        v == true ? _on.add(m.sessionId) : _on.remove(m.sessionId);
                      }),
                    ),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text.rich(TextSpan(children: [
                            const TextSpan(text: 'Missed '),
                            TextSpan(
                                text: makeupDayLabel(m.date),
                                style:
                                    const TextStyle(fontWeight: FontWeight.w800)),
                          ]), style: AppTextStyles.bodyMedium),
                          Text(m.batchName,
                              style: AppTextStyles.caption
                                  .copyWith(color: AppColors.textSecondary)),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
              Padding(
                padding: const EdgeInsets.only(left: 12, top: 4),
                child: Opacity(
                  opacity: on ? 1 : 0.45,
                  child: InkWell(
                    borderRadius: BorderRadius.circular(12),
                    onTap: on ? () => _pick(m) : null,
                    child: Container(
                      constraints: const BoxConstraints(minHeight: 52),
                      padding: const EdgeInsets.fromLTRB(12, 8, 8, 8),
                      decoration: BoxDecoration(
                        color: o != null
                            ? studentMakeupColor.withValues(alpha: 0.06)
                            : AppColors.background,
                        borderRadius: BorderRadius.circular(12),
                        border: Border.all(
                            color: o != null
                                ? studentMakeupColor.withValues(alpha: 0.4)
                                : AppColors.textHint.withValues(alpha: 0.4)),
                      ),
                      child: Row(
                        children: [
                          Icon(o != null ? studentMakeupIcon : Icons.add_rounded,
                              size: 20,
                              color: o != null
                                  ? studentMakeupColor
                                  : AppColors.textSecondary),
                          const SizedBox(width: 10),
                          Expanded(
                            child: o == null
                                ? Text('Choose a class',
                                    style: AppTextStyles.bodyMedium.copyWith(
                                        color: AppColors.textSecondary))
                                : Column(
                                    crossAxisAlignment: CrossAxisAlignment.start,
                                    children: [
                                      Text(makeupOptionWhen(o),
                                          style: AppTextStyles.bodyMedium
                                              .copyWith(
                                                  fontWeight: FontWeight.w700)),
                                      Text(
                                          [
                                            makeupOptionWho(o),
                                            if (!o.sameCourse &&
                                                o.courseName != null)
                                              o.courseName!,
                                          ].join(' · '),
                                          style: AppTextStyles.caption.copyWith(
                                              color: AppColors.textSecondary)),
                                      if (o.sameTeacher)
                                        Padding(
                                          padding: const EdgeInsets.only(top: 4),
                                          child: _tag('Same teacher',
                                              AppColors.success),
                                        ),
                                    ],
                                  ),
                          ),
                          const Icon(Icons.expand_more_rounded,
                              color: AppColors.textSecondary),
                        ],
                      ),
                    ),
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// Bottom sheet listing classes, same course first. Pops the option key, or
/// '' to clear the pick.
class _ClassPickerSheet extends StatelessWidget {
  final String title;
  final String? subtitle;
  final String? courseName;
  final List<MakeupOption> options;
  final String? selected;
  final Map<String, String> taken;

  const _ClassPickerSheet({
    required this.title,
    this.subtitle,
    this.courseName,
    required this.options,
    this.selected,
    this.taken = const {},
  });

  @override
  Widget build(BuildContext context) {
    final same = options.where((o) => o.sameCourse).toList();
    final other = options.where((o) => !o.sameCourse).toList();
    Widget tile(MakeupOption o, bool showCourse) => _OptionTile(
          option: o,
          selected: o.key == selected,
          showCourse: showCourse,
          disabledReason: o.key == selected ? null : taken[o.key],
          onTap: () => Navigator.pop(context, o.key),
        );
    return DraggableScrollableSheet(
      expand: false,
      initialChildSize: 0.85,
      maxChildSize: 0.95,
      builder: (context, scroll) => Column(
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(20, 0, 12, 4),
            child: Row(
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(title, style: AppTextStyles.h4),
                      if (subtitle != null)
                        Text(subtitle!,
                            style: AppTextStyles.caption
                                .copyWith(color: AppColors.textSecondary)),
                    ],
                  ),
                ),
                if (selected != null)
                  TextButton(
                    onPressed: () => Navigator.pop(context, ''),
                    child: const Text('No class'),
                  ),
              ],
            ),
          ),
          Expanded(
            child: options.isEmpty
                ? Center(
                    child: Text('No classes in the next 4 weeks.',
                        style: AppTextStyles.bodyMedium
                            .copyWith(color: AppColors.textSecondary)),
                  )
                : ListView(
                    controller: scroll,
                    padding: const EdgeInsets.fromLTRB(16, 0, 16, 24),
                    children: [
                      if (same.isNotEmpty) ...[
                        _groupLabel(
                            'Same course${courseName == null ? '' : ' ($courseName)'}',
                            AppColors.success),
                        for (final o in same) tile(o, false),
                      ],
                      if (other.isNotEmpty) ...[
                        _groupLabel(same.isEmpty ? 'Classes' : 'Other courses',
                            AppColors.textSecondary),
                        for (final o in other) tile(o, true),
                      ],
                    ],
                  ),
          ),
        ],
      ),
    );
  }
}

// ------------------------------------------------------ arrange together ---

/// Bottom sheet: one class for several students; each makes up their OLDEST
/// missed class. Pops a summary message.
class ArrangeTogetherSheet extends StatefulWidget {
  final List<MakeupOwed> students;

  /// "batchId|date" of classes any of them already joins as a make-up.
  final Set<String> booked;
  const ArrangeTogetherSheet(
      {super.key, required this.students, this.booked = const {}});

  @override
  State<ArrangeTogetherSheet> createState() => _ArrangeTogetherSheetState();
}

class _ArrangeTogetherSheetState extends State<ArrangeTogetherSheet> {
  List<MakeupOption>? _options;
  String? _loadError;
  String? _pick;
  bool _saving = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _options = null;
      _loadError = null;
    });
    try {
      final s = widget.students;
      final o = await _loadOptions([for (final x in s) x.studentId],
          s.first.missed.isEmpty ? null : s.first.missed.first, widget.booked);
      if (!mounted) return;
      MakeupOption? best;
      for (final x in o) {
        if (x.sameCourse) {
          best = x;
          break;
        }
      }
      best ??= o.isEmpty ? null : o.first;
      setState(() {
        _options = o;
        _pick = best?.key;
      });
    } catch (e) {
      if (mounted) {
        setState(() =>
            _loadError = e is String ? e : 'Connection error. Please try again.');
      }
    }
  }

  Future<void> _save() async {
    MakeupOption? o;
    for (final x in _options ?? const <MakeupOption>[]) {
      if (x.key == _pick) o = x;
    }
    if (o == null) {
      setState(() => _error = 'Choose the class.');
      return;
    }
    setState(() {
      _saving = true;
      _error = null;
    });
    final items = [
      for (final s in widget.students)
        {
          'student_id': s.studentId,
          'student_name': s.studentName,
          if (s.oldest != null) 'missed_session_id': s.oldest!.sessionId,
          'batch_id': o.batchId,
          'date': o.date,
        }
    ];
    try {
      final r = await sl<ApiClient>().arrangeStudentMakeupsBulk(items);
      if (!mounted) return;
      if (!_ok(r.statusCode)) {
        setState(() {
          _error = _msg(r.data, 'Could not arrange the make-ups.');
          _saving = false;
        });
        return;
      }
      final n = _arrangedOf(r.data);
      final tail = _failedTail(r.data);
      if (n == 0) {
        setState(() {
          _error = tail.isEmpty ? 'Nothing was arranged.' : tail.trim();
          _saving = false;
        });
        return;
      }
      Navigator.pop(
          context,
          '$n student${n == 1 ? '' : 's'} arranged into ${o.batchName} on '
          '${makeupDayLabel(o.date)}.$tail');
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _error = 'Connection error. Please try again.';
        _saving = false;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final options = _options;
    final students = widget.students;
    final same = (options ?? const <MakeupOption>[]).where((o) => o.sameCourse).toList();
    final other = (options ?? const <MakeupOption>[]).where((o) => !o.sameCourse).toList();
    Widget tile(MakeupOption o, bool showCourse) => _OptionTile(
          option: o,
          selected: o.key == _pick,
          showCourse: showCourse,
          onTap: () => setState(() {
            _pick = o.key;
            _error = null;
          }),
        );
    return DraggableScrollableSheet(
      expand: false,
      initialChildSize: 0.85,
      maxChildSize: 0.95,
      builder: (context, scroll) => Column(
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(20, 0, 20, 4),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text('Arrange together · ${students.length} students',
                    style: AppTextStyles.h4),
                const SizedBox(height: 2),
                Text(
                  '${students.map((s) => s.studentName).join(', ')}. Each makes up their oldest missed class. Only classes that suit everyone are shown.',
                  style: AppTextStyles.caption
                      .copyWith(color: AppColors.textSecondary),
                ),
              ],
            ),
          ),
          Expanded(
            child: options == null
                ? Center(
                    child: _loadError == null
                        ? const CircularProgressIndicator()
                        : Padding(
                            padding: const EdgeInsets.all(24),
                            child: Column(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                Text(_loadError!,
                                    textAlign: TextAlign.center,
                                    style: AppTextStyles.bodyMedium),
                                const SizedBox(height: 12),
                                OutlinedButton(
                                    onPressed: _load,
                                    child: const Text('Try again')),
                              ],
                            ),
                          ),
                  )
                : options.isEmpty
                    ? Padding(
                        padding: const EdgeInsets.all(24),
                        child: Center(
                          child: Text(
                              'No class suits all of them in the next 4 weeks. Plan them one by one instead.',
                              textAlign: TextAlign.center,
                              style: AppTextStyles.bodyMedium
                                  .copyWith(color: AppColors.textSecondary)),
                        ),
                      )
                    : ListView(
                        controller: scroll,
                        padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
                        children: [
                          if (same.isNotEmpty) ...[
                            _groupLabel('Same course', AppColors.success),
                            for (final o in same) tile(o, false),
                          ],
                          if (other.isNotEmpty) ...[
                            _groupLabel(same.isEmpty ? 'Classes' : 'Other courses',
                                AppColors.textSecondary),
                            for (final o in other) tile(o, true),
                          ],
                        ],
                      ),
          ),
          SafeArea(
            top: false,
            child: Padding(
              padding: const EdgeInsets.fromLTRB(16, 8, 16, 12),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  if (_error != null) ...[
                    Text(_error!,
                        style: AppTextStyles.bodySmall
                            .copyWith(color: AppColors.error)),
                    const SizedBox(height: 6),
                  ],
                  FilledButton.icon(
                    onPressed: _saving || _pick == null ? null : _save,
                    icon: const Icon(Icons.groups_rounded),
                    style: FilledButton.styleFrom(
                        minimumSize: const Size.fromHeight(50),
                        backgroundColor: AppColors.primary),
                    label: Text(_saving
                        ? 'Arranging…'
                        : 'Arrange ${students.length}'),
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}
