import 'package:flutter/material.dart';

import '../../../config/theme/app_colors.dart';
import '../../../config/theme/app_text_styles.dart';
import '../../../core/network/api_client.dart';
import '../../../core/utils/date_display.dart';
import '../../../data/models/makeup_model.dart';
import '../../../data/models/student_makeup_model.dart';
import '../../../di/injection_container.dart';
import '../../widgets/app_message.dart';
import '../admin/insights/dashboard_widgets.dart';
import 'makeups_screen.dart';
import 'student_makeup_planner.dart';

/// Admin: compensation for missed classes, in two tabs.
///
/// * Student make-ups — a student who was absent joins another batch's class
///   on a later day. Planned per student: one card per student with all
///   their missed classes; several can be arranged together into one class.
/// * Batch make-ups — a whole class the academy called off is owed back;
///   "Batch off now" cancels a class and can fix its make-up straight away.
class CompensationScreen extends StatefulWidget {
  final int initialTab;
  const CompensationScreen({super.key, this.initialTab = 0});

  @override
  State<CompensationScreen> createState() => _CompensationScreenState();
}

String _message(dynamic data, String fallback) =>
    data is Map && data['message'] is String && '${data['message']}'.isNotEmpty
        ? data['message'] as String
        : fallback;

String _two(int n) => n.toString().padLeft(2, '0');
String _isoOf(DateTime d) => '${d.year}-${_two(d.month)}-${_two(d.day)}';
String? _hhmmOf(TimeOfDay? t) =>
    t == null ? null : '${_two(t.hour)}:${_two(t.minute)}';

String _timing(String? a, String? b) => [makeupClock(a), makeupClock(b)]
    .where((s) => s.isNotEmpty)
    .join('–');

class _CompensationScreenState extends State<CompensationScreen>
    with SingleTickerProviderStateMixin {
  late final TabController _tabs;
  final _batchRefresh = ValueNotifier<int>(0);
  final _selected = ValueNotifier<int>(0); // students ticked on tab 1
  final _studentKey = GlobalKey<_StudentMakeupsTabState>();

  @override
  void initState() {
    super.initState();
    _tabs = TabController(
        length: 2, vsync: this, initialIndex: widget.initialTab.clamp(0, 1));
    _tabs.addListener(() {
      if (!_tabs.indexIsChanging) setState(() {});
    });
  }

  @override
  void dispose() {
    _tabs.dispose();
    _batchRefresh.dispose();
    _selected.dispose();
    super.dispose();
  }

  Future<void> _batchOff() async {
    final msg = await showModalBottomSheet<String>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (_) => const _BatchOffSheet(),
    );
    if (msg == null || !mounted) return;
    msg.contains('was not scheduled')
        ? AppMessage.warning(context, msg)
        : AppMessage.success(context, msg);
    _batchRefresh.value++;
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppColors.background,
      appBar: AppBar(
        title: const Text('Compensation'),
        bottom: TabBar(
          controller: _tabs,
          indicatorColor: Colors.white,
          labelColor: Colors.white,
          unselectedLabelColor: Colors.white70,
          tabs: const [
            Tab(text: 'Student make-ups'),
            Tab(text: 'Batch make-ups'),
          ],
        ),
      ),
      floatingActionButton: _tabs.index == 0
          ? FloatingActionButton.extended(
              heroTag: 'comp-student',
              onPressed: () => _studentKey.currentState?.arrangeForAnyone(),
              backgroundColor: AppColors.primary,
              foregroundColor: Colors.white,
              icon: const Icon(Icons.person_search_rounded),
              label: const Text('Any student'),
            )
          : FloatingActionButton.extended(
              heroTag: 'comp-batch',
              onPressed: _batchOff,
              backgroundColor: AppColors.error,
              foregroundColor: Colors.white,
              icon: const Icon(Icons.event_busy_rounded),
              label: const Text('Batch off now'),
            ),
      bottomNavigationBar: ValueListenableBuilder<int>(
        valueListenable: _selected,
        builder: (context, n, _) => _tabs.index != 0 || n < 2
            ? const SizedBox.shrink()
            : SafeArea(
                top: false,
                child: Container(
                  padding: const EdgeInsets.fromLTRB(16, 10, 16, 10),
                  decoration: BoxDecoration(
                    color: Colors.white,
                    boxShadow: [
                      BoxShadow(
                          color: Colors.black.withValues(alpha: 0.08),
                          blurRadius: 8,
                          offset: const Offset(0, -2)),
                    ],
                  ),
                  child: Row(
                    children: [
                      TextButton(
                        onPressed: () =>
                            _studentKey.currentState?.clearSelection(),
                        style: TextButton.styleFrom(
                            minimumSize: const Size(0, 48)),
                        child: const Text('Clear'),
                      ),
                      const SizedBox(width: 8),
                      Expanded(
                        child: FilledButton.icon(
                          onPressed: () =>
                              _studentKey.currentState?.arrangeTogether(),
                          icon: const Icon(Icons.groups_rounded),
                          label: Text('Arrange together ($n)'),
                          style: FilledButton.styleFrom(
                            backgroundColor: AppColors.primary,
                            minimumSize: const Size.fromHeight(48),
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
      ),
      body: TabBarView(
        controller: _tabs,
        children: [
          _StudentMakeupsTab(key: _studentKey, selection: _selected),
          MakeupsScreen(embedded: true, refresh: _batchRefresh),
        ],
      ),
    );
  }
}

// ------------------------------------------------------ student make-ups ---

/// Students who owe make-ups, one card each with all their missed classes
/// (planned per student, like the website), then the arranged ones by date.
class _StudentMakeupsTab extends StatefulWidget {
  final ValueNotifier<int> selection;
  const _StudentMakeupsTab({super.key, required this.selection});

  @override
  State<_StudentMakeupsTab> createState() => _StudentMakeupsTabState();
}

class _StudentMakeupsTabState extends State<_StudentMakeupsTab>
    with AutomaticKeepAliveClientMixin {
  List<MakeupOwed>? _owed;
  List<StudentMakeup>? _arranged;
  String? _error;
  bool _loading = true;
  int? _busy;
  final _q = TextEditingController();
  String _course = '';
  final Set<int> _picked = {};

  @override
  bool get wantKeepAlive => true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _q.dispose();
    super.dispose();
  }

  void _setPicked(void Function() change) {
    setState(change);
    widget.selection.value = _picked.length;
  }

  void clearSelection() => _setPicked(_picked.clear);

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final api = sl<ApiClient>();
      final results =
          await Future.wait([api.getStudentMakeupsOwed(), api.getStudentMakeups()]);
      if (!mounted) return;
      final a = results[0], b = results[1];
      final okA = (a.statusCode ?? 0) ~/ 100 == 2 && a.data is List;
      final okB = (b.statusCode ?? 0) ~/ 100 == 2 && b.data is List;
      if (!okA && !okB) {
        setState(() {
          _error = (a.statusCode == 404)
              ? 'Student make-ups need the latest server update.'
              : _message(a.data, 'Could not load student make-ups.');
          _loading = false;
        });
        return;
      }
      final owed = okA ? MakeupOwed.listFrom(a.data) : const <MakeupOwed>[];
      final ids = {for (final o in owed) o.studentId};
      setState(() {
        _owed = owed;
        _arranged = okB ? StudentMakeup.listFrom(b.data) : const [];
        _picked.removeWhere((id) => !ids.contains(id));
        if (_course.isNotEmpty && !owed.any((o) => o.courses.contains(_course))) {
          _course = '';
        }
        _loading = false;
      });
      widget.selection.value = _picked.length;
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _error = 'Connection error. Please try again.';
        _loading = false;
      });
    }
  }

  void _snack(String text, {bool error = false}) {
    if (error) {
      AppMessage.error(context, text);
    } else if (text.contains('Not arranged:')) {
      AppMessage.warning(context, text);
    } else {
      AppMessage.success(context, text);
    }
  }

  /// "batchId|date" of classes these students already join as a make-up.
  Set<String> _bookedFor(Set<int> ids) => {
        for (final m in _arranged ?? const <StudentMakeup>[])
          if (m.isScheduled && ids.contains(m.studentId) && m.batchId != null)
            '${m.batchId}|${m.makeupDate}'
      };

  Future<void> _plan(MakeupOwed o) async {
    final msg = await Navigator.of(context).push<String>(MaterialPageRoute(
        builder: (_) => StudentMakeupPlanPage(
            owed: o, booked: _bookedFor({o.studentId}))));
    if (msg == null || !mounted) return;
    _snack(msg);
    _setPicked(_picked.clear);
    _load();
  }

  /// Several ticked students into one class (bottom bar action).
  Future<void> arrangeTogether() async {
    final group =
        (_owed ?? const <MakeupOwed>[]).where((o) => _picked.contains(o.studentId)).toList();
    if (group.length < 2) return;
    final msg = await showModalBottomSheet<String>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (_) => ArrangeTogetherSheet(
          students: group,
          booked: _bookedFor({for (final g in group) g.studentId})),
    );
    if (msg == null || !mounted) return;
    _snack(msg);
    _setPicked(_picked.clear);
    _load();
  }

  Future<void> _arrange({
    required int studentId,
    required String studentName,
    int? courseId,
    int? missedSessionId,
    String? missedDate,
    String? subtitle,
  }) async {
    final ok = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (_) => _ArrangeSheet(
        studentId: studentId,
        studentName: studentName,
        courseId: courseId,
        missedSessionId: missedSessionId,
        missedDate: missedDate,
        subtitle: subtitle,
      ),
    );
    if (ok == true && mounted) {
      _snack('Make-up arranged. The family and the teacher have been told.');
      _load();
    }
  }

  /// Search any student and arrange a make-up (not tied to an absence).
  Future<void> arrangeForAnyone() async {
    final picked = await showModalBottomSheet<_PickedStudent>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (_) => const _StudentSearchSheet(),
    );
    if (picked == null || !mounted) return;
    await _arrange(
      studentId: picked.id,
      studentName: picked.name,
      courseId: picked.courseId,
      subtitle: picked.batchName,
    );
  }

  Future<void> _cancel(StudentMakeup m) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (d) => AlertDialog(
        title: const Text('Cancel make-up?'),
        content: Text(
            'Cancel ${m.studentName}\'s make-up in "${m.batchName}" on ${makeupDayLabel(m.makeupDate)}? The missed class goes back to the list.'),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(d, false),
              child: const Text('Keep')),
          FilledButton(
            onPressed: () => Navigator.pop(d, true),
            style: FilledButton.styleFrom(backgroundColor: AppColors.error),
            child: const Text('Cancel make-up'),
          ),
        ],
      ),
    );
    if (ok != true || !mounted) return;
    setState(() => _busy = m.id);
    try {
      final r = await sl<ApiClient>().cancelStudentMakeup(m.id);
      if (!mounted) return;
      if ((r.statusCode ?? 0) ~/ 100 == 2) {
        _snack('Make-up cancelled.');
        await _load();
      } else {
        _snack(_message(r.data, 'Could not cancel the make-up.'), error: true);
      }
    } catch (_) {
      if (mounted) _snack('Connection error. Please try again.', error: true);
    }
    if (mounted) setState(() => _busy = null);
  }

  List<MakeupOwed> get _filtered {
    final n = _q.text.trim().toLowerCase();
    return (_owed ?? const <MakeupOwed>[]).where((o) {
      if (_course.isNotEmpty && !o.courses.contains(_course)) return false;
      if (n.isEmpty) return true;
      return '${o.studentName} ${o.userId ?? ''} ${o.phone ?? ''} ${o.batches.join(' ')}'
          .toLowerCase()
          .contains(n);
    }).toList();
  }

  @override
  Widget build(BuildContext context) {
    super.build(context);
    final owed = _owed;
    final arranged = _arranged;
    final courses = {for (final o in owed ?? const <MakeupOwed>[]) ...o.courses}
        .toList()
      ..sort();
    final list = _filtered;
    final byDate = <String, List<StudentMakeup>>{};
    for (final m in arranged ?? const <StudentMakeup>[]) {
      byDate.putIfAbsent(m.makeupDate ?? '', () => []).add(m);
    }
    final dates = byDate.keys.toList()..sort();
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 110),
        children: [
          if (_loading && owed != null)
            const Padding(
              padding: EdgeInsets.only(bottom: 8),
              child: LinearProgressIndicator(minHeight: 2),
            ),
          if (owed == null && _loading)
            const Padding(
              padding: EdgeInsets.all(40),
              child: Center(child: CircularProgressIndicator()),
            )
          else if (_error != null && owed == null)
            DashPanel(
              border: AppColors.error.withValues(alpha: 0.3),
              child: Row(
                children: [
                  const Icon(Icons.cloud_off_outlined, color: AppColors.error),
                  const SizedBox(width: 10),
                  Expanded(child: Text(_error!, style: AppTextStyles.bodySmall)),
                  TextButton(onPressed: _load, child: const Text('Retry')),
                ],
              ),
            )
          else ...[
            _heading('Students who need make-ups', owed?.length ?? 0),
            const SizedBox(height: 4),
            Text(
                'One card per student with all their missed classes. Plan them in one go, or tick several and arrange them together.',
                style: AppTextStyles.caption
                    .copyWith(color: AppColors.textSecondary)),
            const SizedBox(height: 10),
            if ((owed ?? const []).isNotEmpty) ...[
              TextField(
                controller: _q,
                onChanged: (_) => setState(() {}),
                decoration: InputDecoration(
                  hintText: 'Search name, ID, phone or batch',
                  prefixIcon: const Icon(Icons.search),
                  suffixIcon: _q.text.isEmpty
                      ? null
                      : IconButton(
                          icon: const Icon(Icons.close),
                          onPressed: () => setState(_q.clear)),
                  filled: true,
                  fillColor: Colors.white,
                  isDense: true,
                  border: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(12)),
                ),
              ),
              if (courses.length > 1) ...[
                const SizedBox(height: 8),
                SizedBox(
                  height: 40,
                  child: ListView(
                    scrollDirection: Axis.horizontal,
                    children: [
                      _courseChip('All courses', ''),
                      for (final c in courses) _courseChip(c, c),
                    ],
                  ),
                ),
              ],
              const SizedBox(height: 10),
            ],
            if ((owed ?? const []).isEmpty)
              _empty(Icons.task_alt_rounded, 'No missed classes waiting for a make-up.')
            else if (list.isEmpty)
              _empty(Icons.search_off_rounded, 'Nobody matches.')
            else
              for (final o in list) _owedCard(o),
            const SizedBox(height: 18),
            _heading('Arranged — coming up', arranged?.length ?? 0),
            const SizedBox(height: 8),
            if (dates.isEmpty)
              _empty(studentMakeupIcon, 'No make-ups arranged.')
            else
              for (final d in dates) ...[
                Padding(
                  padding: const EdgeInsets.fromLTRB(4, 6, 4, 6),
                  child: Text(
                      '${makeupDayLabel(d)} · ${byDate[d]!.length}'.toUpperCase(),
                      style: AppTextStyles.caption.copyWith(
                          color: AppColors.textSecondary,
                          fontWeight: FontWeight.w800,
                          letterSpacing: 0.5)),
                ),
                DashPanel(
                  border: studentMakeupColor.withValues(alpha: 0.25),
                  padding: EdgeInsets.zero,
                  child: Column(
                    children: [
                      for (var i = 0; i < byDate[d]!.length; i++) ...[
                        if (i > 0)
                          Divider(
                              height: 1,
                              color: AppColors.textHint.withValues(alpha: 0.2)),
                        _arrangedRow(byDate[d]![i]),
                      ],
                    ],
                  ),
                ),
                const SizedBox(height: 8),
              ],
          ],
        ],
      ),
    );
  }

  Widget _courseChip(String label, String value) => Padding(
        padding: const EdgeInsets.only(right: 6),
        child: ChoiceChip(
          label: Text(label),
          selected: _course == value,
          onSelected: (_) => setState(() => _course = value),
          selectedColor: AppColors.primary.withValues(alpha: 0.15),
        ),
      );

  Widget _heading(String text, int n) => Row(
        children: [
          Expanded(child: Text(text, style: AppTextStyles.labelLarge)),
          if (n > 0)
            Text('$n',
                style: AppTextStyles.caption.copyWith(
                    color: AppColors.textSecondary,
                    fontWeight: FontWeight.w700)),
        ],
      );

  Widget _empty(IconData icon, String text) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 14),
        child: Row(
          children: [
            Icon(icon, size: 20, color: AppColors.textHint),
            const SizedBox(width: 8),
            Expanded(
                child: Text(text,
                    style: AppTextStyles.bodySmall
                        .copyWith(color: AppColors.textSecondary))),
          ],
        ),
      );

  Widget _chip(String text, Color color) => Container(
        padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
        decoration: BoxDecoration(
          color: color.withValues(alpha: 0.1),
          borderRadius: BorderRadius.circular(6),
        ),
        child: Text(text,
            style: TextStyle(
                fontSize: 11, fontWeight: FontWeight.w600, color: color)),
      );

  Widget _owedCard(MakeupOwed o) {
    final picked = _picked.contains(o.studentId);
    void toggle() => _setPicked(
        () => picked ? _picked.remove(o.studentId) : _picked.add(o.studentId));
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: DashPanel(
        border: picked ? AppColors.primary : null,
        padding: const EdgeInsets.fromLTRB(4, 8, 12, 12),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            InkWell(
              onTap: toggle,
              borderRadius: BorderRadius.circular(10),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Checkbox(value: picked, onChanged: (_) => toggle()),
                  Expanded(
                    child: Padding(
                      padding: const EdgeInsets.only(top: 6),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(o.studentName,
                              style: AppTextStyles.labelLarge
                                  .copyWith(fontWeight: FontWeight.w700)),
                          if (o.userId != null || o.phone != null)
                            Text(
                                [o.userId, o.phone]
                                    .whereType<String>()
                                    .join(' · '),
                                style: AppTextStyles.caption
                                    .copyWith(color: AppColors.textSecondary)),
                          Text(
                              [o.courses.join(', '), o.batches.join(', ')]
                                  .where((s) => s.isNotEmpty)
                                  .join(' · '),
                              style: AppTextStyles.caption
                                  .copyWith(color: AppColors.textSecondary)),
                        ],
                      ),
                    ),
                  ),
                  const SizedBox(width: 8),
                  Padding(
                    padding: const EdgeInsets.only(top: 6),
                    child: Container(
                      padding:
                          const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                      decoration: BoxDecoration(
                        color: AppColors.error.withValues(alpha: 0.12),
                        borderRadius: BorderRadius.circular(20),
                      ),
                      child: Text('${o.missedCount} missed',
                          style: const TextStyle(
                              fontSize: 13,
                              fontWeight: FontWeight.w800,
                              color: AppColors.error)),
                    ),
                  ),
                ],
              ),
            ),
            Padding(
              padding: const EdgeInsets.only(left: 12, top: 6),
              child: Wrap(
                spacing: 6,
                runSpacing: 6,
                children: [
                  for (final m in o.missed)
                    _chip(makeupDayLabel(m.date), AppColors.error),
                  if (o.arrangedCount > 0)
                    _chip('${o.arrangedCount} already arranged',
                        studentMakeupColor),
                ],
              ),
            ),
            Padding(
              padding: const EdgeInsets.only(left: 12, top: 10),
              child: FilledButton.icon(
                onPressed: () => _plan(o),
                icon: const Icon(Icons.event_repeat_rounded, size: 20),
                label: const Text('Plan make-ups'),
                style: FilledButton.styleFrom(
                  backgroundColor: AppColors.primary,
                  minimumSize: const Size.fromHeight(46),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _arrangedRow(StudentMakeup m) {
    final busy = _busy == m.id;
    final t = _timing(m.startTime, m.endTime);
    return Padding(
      padding: const EdgeInsets.fromLTRB(14, 10, 6, 10),
      child: Row(
        children: [
          const Icon(studentMakeupIcon, color: studentMakeupColor),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  '${m.studentName} → ${m.batchName}${t.isEmpty ? '' : ' · $t'}',
                  style: AppTextStyles.bodyMedium
                      .copyWith(fontWeight: FontWeight.w700),
                ),
                Text(
                  [
                    m.missedDate != null
                        ? 'For ${makeupDayLabel(m.missedDate)}${m.missedBatch == null ? '' : ' · ${m.missedBatch}'}'
                        : 'Not tied to a missed class',
                    if (m.teacherName != null) m.teacherName!,
                  ].join(' · '),
                  style: AppTextStyles.caption
                      .copyWith(color: AppColors.textSecondary),
                ),
                if (m.note != null)
                  Text(m.note!,
                      style: AppTextStyles.caption
                          .copyWith(color: AppColors.textSecondary)),
              ],
            ),
          ),
          if (m.isScheduled)
            busy
                ? const Padding(
                    padding: EdgeInsets.all(12),
                    child: SizedBox(
                        width: 18,
                        height: 18,
                        child: CircularProgressIndicator(strokeWidth: 2)),
                  )
                : TextButton(
                    onPressed: () => _cancel(m),
                    style: TextButton.styleFrom(
                        foregroundColor: AppColors.error,
                        minimumSize: const Size(0, 44)),
                    child: const Text('Cancel'),
                  )
          else
            Padding(
              padding: const EdgeInsets.all(8),
              child: Text(m.statusLabel, style: AppTextStyles.caption),
            ),
        ],
      ),
    );
  }
}

// --------------------------------------------------------- arrange sheet ---

class _ArrangeSheet extends StatefulWidget {
  final int studentId;
  final String studentName;
  final int? courseId;
  final int? missedSessionId;
  final String? missedDate;
  final String? subtitle;

  const _ArrangeSheet({
    required this.studentId,
    required this.studentName,
    this.courseId,
    this.missedSessionId,
    this.missedDate,
    this.subtitle,
  });

  @override
  State<_ArrangeSheet> createState() => _ArrangeSheetState();
}

class _ArrangeSheetState extends State<_ArrangeSheet> {
  List<MakeupOption>? _options;
  String? _loadError;
  MakeupOption? _picked;
  final _note = TextEditingController();
  bool _saving = false;
  String? _error;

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
      final r = await sl<ApiClient>().getStudentMakeupOptions(widget.studentId,
          courseId: widget.courseId);
      if (!mounted) return;
      if ((r.statusCode ?? 0) ~/ 100 != 2 || r.data is! List) {
        setState(() =>
            _loadError = _message(r.data, 'Could not load classes to join.'));
        return;
      }
      setState(() => _options = MakeupOption.listFrom(r.data));
    } catch (_) {
      if (mounted) {
        setState(() => _loadError = 'Connection error. Please try again.');
      }
    }
  }

  Future<void> _save() async {
    final p = _picked;
    if (p == null) {
      setState(() => _error = 'Pick a class for the make-up.');
      return;
    }
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      final r = await sl<ApiClient>().createStudentMakeup(
        studentId: widget.studentId,
        batchId: p.batchId,
        date: p.date,
        missedSessionId: widget.missedSessionId,
        missedDate: widget.missedSessionId == null ? widget.missedDate : null,
        note: _note.text,
      );
      if (!mounted) return;
      if ((r.statusCode ?? 0) ~/ 100 == 2) {
        Navigator.pop(context, true);
        return;
      }
      setState(() {
        _error = _message(r.data, 'Could not arrange the make-up.');
        _saving = false;
      });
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
    // Same course first (the server sorts that way), then by date.
    final same = (options ?? const <MakeupOption>[]).where((o) => o.sameCourse);
    final other = (options ?? const <MakeupOption>[]).where((o) => !o.sameCourse);
    return DraggableScrollableSheet(
      expand: false,
      initialChildSize: 0.85,
      maxChildSize: 0.95,
      builder: (context, scroll) => Padding(
        padding:
            EdgeInsets.only(bottom: MediaQuery.of(context).viewInsets.bottom),
        child: Column(
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 0, 20, 8),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text('Arrange make-up · ${widget.studentName}',
                      style: AppTextStyles.h4),
                  if (widget.subtitle != null && widget.subtitle!.isNotEmpty)
                    Text(widget.subtitle!,
                        style: AppTextStyles.caption
                            .copyWith(color: AppColors.textSecondary)),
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
                      ? Center(
                          child: Text('No classes to join in the next 2 weeks.',
                              style: AppTextStyles.bodyMedium
                                  .copyWith(color: AppColors.textSecondary)),
                        )
                      : ListView(
                          controller: scroll,
                          padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
                          children: [
                            if (same.isNotEmpty) ...[
                              _groupLabel('Same course', AppColors.success),
                              ..._byDate(same.toList()),
                            ],
                            if (other.isNotEmpty) ...[
                              _groupLabel(
                                  same.isEmpty ? 'Classes' : 'Other courses',
                                  AppColors.textSecondary),
                              ..._byDate(other.toList()),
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
                    TextField(
                      controller: _note,
                      textCapitalization: TextCapitalization.sentences,
                      decoration: InputDecoration(
                        labelText: 'Note (optional)',
                        isDense: true,
                        border: OutlineInputBorder(
                            borderRadius: BorderRadius.circular(12)),
                      ),
                    ),
                    if (_error != null) ...[
                      const SizedBox(height: 6),
                      Text(_error!,
                          style: AppTextStyles.bodySmall
                              .copyWith(color: AppColors.error)),
                    ],
                    const SizedBox(height: 8),
                    FilledButton(
                      onPressed: _saving || options == null ? null : _save,
                      style: FilledButton.styleFrom(
                          minimumSize: const Size.fromHeight(46),
                          backgroundColor: AppColors.primary),
                      child: Text(_saving
                          ? 'Arranging…'
                          : _picked == null
                              ? 'Pick a class'
                              : 'Arrange for ${makeupDayLabel(_picked!.date)}'),
                    ),
                  ],
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _groupLabel(String text, Color color) => Padding(
        padding: const EdgeInsets.fromLTRB(4, 10, 4, 2),
        child: Text(text.toUpperCase(),
            style: AppTextStyles.caption.copyWith(
                color: color, fontWeight: FontWeight.w800, letterSpacing: 0.6)),
      );

  List<Widget> _byDate(List<MakeupOption> list) {
    final byDate = <String, List<MakeupOption>>{};
    for (final o in list) {
      byDate.putIfAbsent(o.date, () => []).add(o);
    }
    final dates = byDate.keys.toList()..sort();
    return [
      for (final d in dates) ...[
        Padding(
          padding: const EdgeInsets.fromLTRB(4, 8, 4, 4),
          child: Text(makeupDayLabel(d),
              style: AppTextStyles.labelLarge
                  .copyWith(fontWeight: FontWeight.w700)),
        ),
        for (final o in byDate[d]!) _optionTile(o),
      ],
    ];
  }

  Widget _optionTile(MakeupOption o) {
    final selected = identical(_picked, o);
    final t = _timing(o.startTime, o.endTime);
    return Padding(
      padding: const EdgeInsets.only(bottom: 6),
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
          onTap: () => setState(() {
            _picked = o;
            _error = null;
          }),
          child: Padding(
            padding: const EdgeInsets.fromLTRB(8, 8, 12, 8),
            child: Row(
              children: [
                Icon(
                    selected
                        ? Icons.radio_button_checked
                        : Icons.radio_button_unchecked,
                    color: selected ? AppColors.primary : AppColors.textHint),
                const SizedBox(width: 8),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(o.batchName,
                          style: AppTextStyles.bodyMedium
                              .copyWith(fontWeight: FontWeight.w600)),
                      Text(
                        [
                          if (t.isNotEmpty) t,
                          if (o.courseName != null) o.courseName!,
                          if (o.teacherName != null) o.teacherName!,
                          if (o.mode != null) o.mode!,
                          '${o.students} students',
                        ].join(' · '),
                        style: AppTextStyles.caption
                            .copyWith(color: AppColors.textSecondary),
                      ),
                    ],
                  ),
                ),
                if (o.sameCourse)
                  Container(
                    padding:
                        const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                    decoration: BoxDecoration(
                      color: AppColors.success.withValues(alpha: 0.12),
                      borderRadius: BorderRadius.circular(10),
                    ),
                    child: const Text('Same course',
                        style: TextStyle(
                            fontSize: 10,
                            fontWeight: FontWeight.w700,
                            color: AppColors.success)),
                  ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

// -------------------------------------------------------- student search ---

class _PickedStudent {
  final int id;
  final String name;
  final int? courseId;
  final String? batchName;
  const _PickedStudent(this.id, this.name, this.courseId, this.batchName);
}

class _StudentSearchSheet extends StatefulWidget {
  const _StudentSearchSheet();

  @override
  State<_StudentSearchSheet> createState() => _StudentSearchSheetState();
}

class _StudentSearchSheetState extends State<_StudentSearchSheet> {
  final _q = TextEditingController();
  List<Map<String, dynamic>> _results = const [];
  List<Map<String, dynamic>> _batches = const [];
  bool _searching = false;
  String? _error;
  int _seq = 0;

  @override
  void initState() {
    super.initState();
    _loadBatches();
  }

  @override
  void dispose() {
    _q.dispose();
    super.dispose();
  }

  Future<void> _loadBatches() async {
    try {
      final r = await sl<ApiClient>().getBatches();
      if (r.data is List && mounted) {
        _batches = [
          for (final b in (r.data as List).whereType<Map>())
            Map<String, dynamic>.from(b)
        ];
      }
    } catch (_) {/* course just isn't preselected */}
  }

  Future<void> _search(String q) async {
    final seq = ++_seq;
    if (q.trim().length < 2) {
      setState(() {
        _results = const [];
        _error = null;
      });
      return;
    }
    setState(() => _searching = true);
    try {
      final r = await sl<ApiClient>().getUsers(role: 'Student', search: q.trim());
      if (!mounted || seq != _seq) return;
      setState(() {
        _results = r.data is List
            ? [
                for (final u in (r.data as List).whereType<Map>())
                  Map<String, dynamic>.from(u)
              ]
            : const [];
        _error = null;
        _searching = false;
      });
    } catch (_) {
      if (!mounted || seq != _seq) return;
      setState(() {
        _error = 'Could not search students.';
        _searching = false;
      });
    }
  }

  /// The student's (first) batch tells which course to list first.
  Map<String, dynamic>? _batchOf(int id) {
    for (final b in _batches) {
      final ids = b['student_ids'];
      if (ids is List && ids.map((x) => '$x').contains('$id')) return b;
    }
    return null;
  }

  @override
  Widget build(BuildContext context) {
    return DraggableScrollableSheet(
      expand: false,
      initialChildSize: 0.8,
      maxChildSize: 0.95,
      builder: (context, scroll) => Padding(
        padding:
            EdgeInsets.only(bottom: MediaQuery.of(context).viewInsets.bottom),
        child: Column(
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 0, 20, 8),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  const Text('Arrange a make-up for…', style: AppTextStyles.h4),
                  const SizedBox(height: 10),
                  TextField(
                    controller: _q,
                    autofocus: true,
                    onChanged: _search,
                    decoration: InputDecoration(
                      hintText: 'Search by name, phone or ID',
                      prefixIcon: const Icon(Icons.search),
                      suffixIcon: _searching
                          ? const Padding(
                              padding: EdgeInsets.all(14),
                              child: SizedBox(
                                  width: 16,
                                  height: 16,
                                  child: CircularProgressIndicator(
                                      strokeWidth: 2)),
                            )
                          : null,
                      isDense: true,
                      border: OutlineInputBorder(
                          borderRadius: BorderRadius.circular(12)),
                    ),
                  ),
                ],
              ),
            ),
            Expanded(
              child: _error != null
                  ? Center(child: Text(_error!, style: AppTextStyles.bodyMedium))
                  : _results.isEmpty
                      ? Center(
                          child: Text(
                            _q.text.trim().length < 2
                                ? 'Type at least 2 letters.'
                                : (_searching ? '' : 'No students found.'),
                            style: AppTextStyles.bodySmall
                                .copyWith(color: AppColors.textSecondary),
                          ),
                        )
                      : ListView.builder(
                          controller: scroll,
                          itemCount: _results.length,
                          itemBuilder: (_, i) {
                            final u = _results[i];
                            final id = u['id'] is num
                                ? (u['id'] as num).toInt()
                                : int.tryParse('${u['id']}') ?? 0;
                            final name = '${u['name'] ?? 'Student'}';
                            final b = _batchOf(id);
                            return ListTile(
                              leading: CircleAvatar(
                                backgroundColor:
                                    AppColors.primary.withValues(alpha: 0.12),
                                child: Text(
                                    name.isEmpty ? '?' : name[0].toUpperCase(),
                                    style: const TextStyle(
                                        color: AppColors.primary,
                                        fontWeight: FontWeight.bold)),
                              ),
                              title: Text(name),
                              subtitle: Text([
                                if (u['user_id'] != null) '${u['user_id']}',
                                if (b != null) '${b['batch_name'] ?? ''}',
                              ].where((s) => s.isNotEmpty).join(' · ')),
                              onTap: () => Navigator.pop(
                                context,
                                _PickedStudent(
                                  id,
                                  name,
                                  b == null
                                      ? null
                                      : int.tryParse('${b['course_id']}'),
                                  b == null ? null : '${b['batch_name'] ?? ''}',
                                ),
                              ),
                            );
                          },
                        ),
            ),
          ],
        ),
      ),
    );
  }
}

// --------------------------------------------------------- batch off now ---

/// Cancel one batch's class (families are told a make-up is owed) and,
/// optionally, fix its make-up in the same step. Pops a summary message.
class _BatchOffSheet extends StatefulWidget {
  const _BatchOffSheet();

  @override
  State<_BatchOffSheet> createState() => _BatchOffSheetState();
}

class _BatchOffSheetState extends State<_BatchOffSheet> {
  List<(int, String)>? _batches;
  String? _loadError;
  int? _batchId;
  DateTime _date = DateTime.now();
  final _reason = TextEditingController();
  bool _scheduleNow = false;
  DateTime? _makeupDate;
  TimeOfDay? _start;
  TimeOfDay? _end;
  bool _saving = false;
  String? _error;

  DateTime get _today {
    final n = DateTime.now();
    return DateTime(n.year, n.month, n.day);
  }

  @override
  void initState() {
    super.initState();
    _loadBatches();
  }

  @override
  void dispose() {
    _reason.dispose();
    super.dispose();
  }

  Future<void> _loadBatches() async {
    setState(() => _loadError = null);
    try {
      final r = await sl<ApiClient>().getBatches();
      if (!mounted) return;
      final list = <(int, String)>[
        if (r.data is List)
          for (final b in (r.data as List).whereType<Map>())
            (
              b['id'] is num
                  ? (b['id'] as num).toInt()
                  : int.tryParse('${b['id']}') ?? 0,
              '${b['batch_name'] ?? 'Batch'}'
            ),
      ]..sort((a, b) => a.$2.toLowerCase().compareTo(b.$2.toLowerCase()));
      setState(() => _batches = list);
    } catch (_) {
      if (mounted) setState(() => _loadError = 'Could not load batches.');
    }
  }

  Future<void> _pickDate({required bool makeup}) async {
    final picked = await showDatePicker(
      context: context,
      initialDate: makeup ? (_makeupDate ?? _date.add(const Duration(days: 1))) : _date,
      firstDate: makeup ? _today : _today.subtract(const Duration(days: 30)),
      lastDate: _today.add(const Duration(days: 365)),
      helpText: makeup ? 'Make-up date' : 'Day off',
    );
    if (picked == null) return;
    setState(() {
      if (makeup) {
        _makeupDate = picked;
      } else {
        _date = picked;
      }
      _error = null;
    });
  }

  Future<void> _pickTime(bool start) async {
    final picked = await showTimePicker(
      context: context,
      initialTime: (start ? _start : _end) ??
          (start
              ? const TimeOfDay(hour: 17, minute: 0)
              : TimeOfDay(
                  hour: ((_start?.hour ?? 17) + 1) % 24,
                  minute: _start?.minute ?? 0)),
      helpText: start ? 'Starts' : 'Ends',
    );
    if (picked == null) return;
    setState(() {
      if (start) {
        _start = picked;
      } else {
        _end = picked;
      }
      _error = null;
    });
  }

  Future<void> _save() async {
    if (_batchId == null) {
      setState(() => _error = 'Choose the batch.');
      return;
    }
    if (_reason.text.trim().isEmpty) {
      setState(() => _error = 'Give a reason — families see it.');
      return;
    }
    if (_scheduleNow) {
      if (_makeupDate == null) {
        setState(() => _error = 'Pick the make-up date, or switch it off.');
        return;
      }
      if ((_start == null) != (_end == null)) {
        setState(() => _error =
            'Set both make-up times, or leave both empty for the usual timing.');
        return;
      }
      if (_start != null &&
          _end!.hour * 60 + _end!.minute <= _start!.hour * 60 + _start!.minute) {
        setState(() => _error = 'The end time must be after the start time.');
        return;
      }
    }
    final batchName = (_batches ?? const <(int, String)>[])
        .where((b) => b.$1 == _batchId)
        .map((b) => b.$2)
        .firstOrNull;
    final go = await AppMessage.confirm(context,
        title: 'Call the class off?',
        message: 'Call off ${batchName == null ? 'this class' : '"$batchName"'} on '
            '${makeupDayLabel(_isoOf(_date))}? Families will be told.',
        confirmLabel: 'Call off',
        danger: true);
    if (!go || !mounted) return;
    setState(() {
      _saving = true;
      _error = null;
    });
    final api = sl<ApiClient>();
    try {
      final r = await api.cancelClass(_batchId!, _isoOf(_date), _reason.text.trim());
      if (!mounted) return;
      if ((r.statusCode ?? 0) ~/ 100 != 2) {
        setState(() {
          _error = _message(r.data, 'Could not call the class off.');
          _saving = false;
        });
        return;
      }
      final sid = r.data is Map ? int.tryParse('${r.data['session_id']}') : null;
      if (!_scheduleNow) {
        Navigator.pop(context,
            'Class off. Families have been told a make-up is owed.');
        return;
      }
      if (sid == null) {
        Navigator.pop(context,
            'Class off. Fix the make-up date from the list below.');
        return;
      }
      final m = await api.scheduleMakeup(sid, _isoOf(_makeupDate!),
          startTime: _hhmmOf(_start), endTime: _hhmmOf(_end));
      if (!mounted) return;
      Navigator.pop(
        context,
        (m.statusCode ?? 0) ~/ 100 == 2
            ? 'Class off and make-up scheduled for ${makeupDayLabel(_isoOf(_makeupDate!))}. Families have been told.'
            : 'Class off, but the make-up was not scheduled: ${_message(m.data, 'please fix the date from the list')}.',
      );
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _error = 'Connection error. Please try again.';
        _saving = false;
      });
    }
  }

  Widget _field(String label, IconData icon, String value, VoidCallback onTap,
          {VoidCallback? onClear}) =>
      InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(12),
        child: InputDecorator(
          decoration: InputDecoration(
            labelText: label,
            prefixIcon: Icon(icon, size: 20),
            suffixIcon: onClear == null
                ? null
                : IconButton(
                    icon: const Icon(Icons.close, size: 18),
                    onPressed: onClear),
            isDense: true,
            border:
                OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
          ),
          child: Text(value,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: AppTextStyles.bodyMedium),
        ),
      );

  @override
  Widget build(BuildContext context) {
    final batches = _batches;
    String fmt(TimeOfDay t) => makeupClock('${t.hour}:${_two(t.minute)}');
    return SafeArea(
      child: Padding(
        padding: EdgeInsets.fromLTRB(
            20, 0, 20, 16 + MediaQuery.of(context).viewInsets.bottom),
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              const Text('Batch off now', style: AppTextStyles.h4),
              const SizedBox(height: 2),
              Text(
                  'Calls one class off. Families are told and a make-up is owed.',
                  style: AppTextStyles.caption
                      .copyWith(color: AppColors.textSecondary)),
              const SizedBox(height: 14),
              if (batches == null)
                _loadError == null
                    ? const Padding(
                        padding: EdgeInsets.all(12),
                        child: Center(child: CircularProgressIndicator()))
                    : Row(children: [
                        Expanded(
                            child: Text(_loadError!,
                                style: AppTextStyles.bodySmall
                                    .copyWith(color: AppColors.error))),
                        TextButton(
                            onPressed: _loadBatches,
                            child: const Text('Retry')),
                      ])
              else
                DropdownButtonFormField<int>(
                  initialValue: _batchId,
                  isExpanded: true,
                  decoration: InputDecoration(
                    labelText: 'Batch',
                    prefixIcon: const Icon(Icons.group_work_outlined, size: 20),
                    isDense: true,
                    border: OutlineInputBorder(
                        borderRadius: BorderRadius.circular(12)),
                  ),
                  items: [
                    for (final (id, name) in batches)
                      DropdownMenuItem(
                          value: id,
                          child: Text(name, overflow: TextOverflow.ellipsis)),
                  ],
                  onChanged: (v) => setState(() {
                    _batchId = v;
                    _error = null;
                  }),
                ),
              const SizedBox(height: 10),
              _field('Day off', Icons.event_busy_outlined,
                  formatDisplayDate(_isoOf(_date)), () => _pickDate(makeup: false)),
              const SizedBox(height: 10),
              TextField(
                controller: _reason,
                textCapitalization: TextCapitalization.sentences,
                decoration: InputDecoration(
                  labelText: 'Reason',
                  hintText: 'e.g. Teacher unwell',
                  isDense: true,
                  border: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(12)),
                ),
              ),
              SwitchListTile(
                contentPadding: EdgeInsets.zero,
                value: _scheduleNow,
                onChanged: (v) => setState(() => _scheduleNow = v),
                title: const Text('Schedule the make-up now'),
                subtitle: const Text('Or fix the date later from the list.',
                    style: AppTextStyles.caption),
              ),
              if (_scheduleNow) ...[
                _field(
                    'Make-up date',
                    Icons.event_repeat_outlined,
                    _makeupDate == null
                        ? 'Choose a date'
                        : formatDisplayDate(_isoOf(_makeupDate!)),
                    () => _pickDate(makeup: true)),
                const SizedBox(height: 8),
                Row(
                  children: [
                    Expanded(
                      child: _field(
                          'Starts',
                          Icons.schedule_outlined,
                          _start == null ? 'Usual time' : fmt(_start!),
                          () => _pickTime(true),
                          onClear: _start == null
                              ? null
                              : () => setState(() => _start = null)),
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: _field(
                          'Ends',
                          Icons.schedule_outlined,
                          _end == null ? 'Usual time' : fmt(_end!),
                          () => _pickTime(false),
                          onClear: _end == null
                              ? null
                              : () => setState(() => _end = null)),
                    ),
                  ],
                ),
              ],
              if (_error != null) ...[
                const SizedBox(height: 8),
                Text(_error!,
                    style:
                        AppTextStyles.bodySmall.copyWith(color: AppColors.error)),
              ],
              const SizedBox(height: 16),
              FilledButton(
                onPressed: _saving || batches == null ? null : _save,
                style: FilledButton.styleFrom(
                    minimumSize: const Size.fromHeight(46),
                    backgroundColor: AppColors.error),
                child: Text(_saving
                    ? 'Saving…'
                    : (_scheduleNow
                        ? 'Call off & schedule make-up'
                        : 'Call the class off')),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
