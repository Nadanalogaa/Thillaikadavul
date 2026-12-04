import 'package:flutter/material.dart';

import '../../../config/theme/app_colors.dart';
import '../../../config/theme/app_text_styles.dart';
import '../../../core/network/api_client.dart';
import '../../../core/utils/date_display.dart';
import '../../../data/models/makeup_model.dart' show makeupDayLabel;
import '../../../data/models/student_makeup_model.dart';
import '../../../di/injection_container.dart';
import 'makeups_screen.dart';

/// Teacher marks one class: everyone starts present, tap the few who are not.
/// A class the academy called off shows as cancelled (a make-up is owed). A
/// make-up class (status 'makeup') is marked like any class; saving its
/// attendance closes the make-up. It is never offered "Class off".
class MarkAttendanceScreen extends StatefulWidget {
  final int batchId;
  final String batchName;
  final String date; // YYYY-MM-DD

  /// "5:30 PM – 6:30 PM" when known (a make-up can differ from the batch's
  /// usual timing, which is all the roster returns).
  final String? timing;

  const MarkAttendanceScreen({
    super.key,
    required this.batchId,
    required this.batchName,
    required this.date,
    this.timing,
  });

  @override
  State<MarkAttendanceScreen> createState() => _MarkAttendanceScreenState();
}

class _MarkAttendanceScreenState extends State<MarkAttendanceScreen> {
  bool _loading = true;
  bool _saving = false;
  String? _error;
  String _sessionStatus = 'not_marked';
  String? _cancelReason;
  String? _batchTiming;
  bool _markedBefore = false;
  final _noteController = TextEditingController();
  final List<_Row> _rows = [];

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _noteController.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() { _loading = true; _error = null; });
    try {
      final r = await sl<ApiClient>().getAttendanceRoster(widget.batchId, widget.date);
      final code = r.statusCode ?? 0;
      if (code < 200 || code >= 300) {
        setState(() { _error = _message(r.data, 'Could not load the class.'); _loading = false; });
        return;
      }
      final data = r.data as Map<String, dynamic>;
      final batch = (data['batch'] as Map?) ?? {};
      _rows
        ..clear()
        ..addAll(((data['students'] as List?) ?? []).map((s) => _Row(
              id: int.tryParse('${s['id']}') ?? 0,
              name: '${s['name'] ?? 'Student'}',
              status: '${s['status'] ?? 'present'}',
              onLeave: s['on_leave'] == true,
              // A student from another batch joining as a make-up (guest).
              makeup: s['makeup'] == true,
              // "Batch X · 2026-12-01" -> "Batch X · Tue, 1 Dec".
              makeupFor: '${s['makeup_for'] ?? ''}'.trim().replaceAllMapped(
                  RegExp(r'\d{4}-\d{2}-\d{2}'),
                  (m) => makeupDayLabel(m[0])),
            )));
      _noteController.text = '${data['class_note'] ?? ''}';
      setState(() {
        _sessionStatus = '${data['session_status'] ?? 'not_marked'}';
        _cancelReason = data['cancel_reason'] as String?;
        _markedBefore = data['marked_at'] != null;
        _batchTiming = widget.timing?.isNotEmpty == true ? widget.timing : [
          formatDisplayTime('${batch['start_time'] ?? ''}'),
          formatDisplayTime('${batch['end_time'] ?? ''}'),
        ].where((s) => s.isNotEmpty).join(' – ');
        _loading = false;
      });
    } catch (_) {
      setState(() { _error = 'Connection error. Please try again.'; _loading = false; });
    }
  }

  String _message(dynamic data, String fallback) =>
      data is Map && data['message'] is String ? data['message'] as String : fallback;

  Future<void> _save() async {
    setState(() => _saving = true);
    final messenger = ScaffoldMessenger.of(context);
    final navigator = Navigator.of(context);
    try {
      final r = await sl<ApiClient>().markAttendance(
        widget.batchId,
        widget.date,
        _rows.map((row) => {'student_id': row.id, 'status': row.status}).toList(),
        classNote: _noteController.text.trim(),
      );
      final code = r.statusCode ?? 0;
      if (code >= 200 && code < 300) {
        final notified = (r.data is Map ? r.data['notified'] : 0) ?? 0;
        messenger.showSnackBar(SnackBar(
          content: Text(notified == 0
              ? 'Attendance saved.'
              : 'Attendance saved. $notified parent${notified == 1 ? '' : 's'} notified.'),
        ));
        navigator.pop(true);
        return;
      }
      messenger.showSnackBar(SnackBar(
        content: Text(_message(r.data, 'Could not save attendance.')),
        backgroundColor: AppColors.error,
      ));
    } catch (_) {
      messenger.showSnackBar(const SnackBar(
        content: Text('Connection error. Attendance was not saved.'),
        backgroundColor: AppColors.error,
      ));
    }
    if (mounted) setState(() => _saving = false);
  }

  int get _absentCount => _rows.where((r) => r.status == 'absent').length;
  int get _excusedCount => _rows.where((r) => r.status == 'excused').length;

  @override
  Widget build(BuildContext context) {
    final cancelled = _sessionStatus == 'cancelled';
    return Scaffold(
      appBar: AppBar(
        title: const Text('Mark attendance'),
      ),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : _error != null
              ? _Centered(text: _error!, onRetry: _load)
              : Column(
                  children: [
                    _header(cancelled),
                    if (cancelled)
                      Expanded(
                        child: _Centered(
                          text: 'Class off'
                              '${_cancelReason?.isNotEmpty == true ? ' — ${_cancelReason!}' : ''}'
                              '\nNo attendance is taken for it; a make-up class is owed.',
                          actionLabel: 'Make-up classes',
                          onAction: () => Navigator.of(context).pushReplacement(
                              MaterialPageRoute(
                                  builder: (_) => const MakeupsScreen())),
                        ),
                      )
                    else if (_rows.isEmpty)
                      const Expanded(child: _Centered(text: 'No students in this batch yet.'))
                    else
                      Expanded(
                        child: ListView.separated(
                          padding: const EdgeInsets.fromLTRB(16, 8, 16, 100),
                          itemCount: _rows.length + 1,
                          separatorBuilder: (_, __) => const SizedBox(height: 8),
                          itemBuilder: (context, i) =>
                              i == 0 ? _classNoteCard() : _studentCard(_rows[i - 1]),
                        ),
                      ),
                  ],
                ),
      bottomNavigationBar: (_loading || cancelled || _rows.isEmpty)
          ? null
          : SafeArea(
              child: Padding(
                padding: const EdgeInsets.all(16),
                child: FilledButton.icon(
                  onPressed: _saving ? null : _save,
                  icon: _saving
                      ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2))
                      : const Icon(Icons.check),
                  label: Text(_saving ? 'Saving…' : 'Save attendance'),
                  style: FilledButton.styleFrom(
                    minimumSize: const Size.fromHeight(48),
                    backgroundColor: AppColors.primary,
                  ),
                ),
              ),
            ),
    );
  }

  Widget _header(bool cancelled) => Container(
        width: double.infinity,
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 12),
        color: AppColors.primary.withValues(alpha: 0.06),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Flexible(
                    child: Text(widget.batchName,
                        style: AppTextStyles.labelLarge)),
                if (_sessionStatus == 'makeup') ...[
                  const SizedBox(width: 8),
                  Container(
                    padding:
                        const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                    decoration: BoxDecoration(
                      color: const Color(0xFF4F46E5).withValues(alpha: 0.12),
                      borderRadius: BorderRadius.circular(12),
                    ),
                    child: const Text('Make-up',
                        style: TextStyle(
                            fontSize: 11,
                            fontWeight: FontWeight.w700,
                            color: Color(0xFF4F46E5))),
                  ),
                ],
              ],
            ),
            const SizedBox(height: 2),
            Text(
              [formatDisplayDate(widget.date), if (_batchTiming?.isNotEmpty == true) _batchTiming!]
                  .join(' · '),
              style: AppTextStyles.caption,
            ),
            if (!cancelled && _rows.isNotEmpty) ...[
              const SizedBox(height: 6),
              Text(
                [
                  _absentCount == 0
                      ? (_excusedCount == 0
                          ? 'All ${_rows.length} present'
                          : '${_rows.length - _excusedCount} present')
                      : '$_absentCount of ${_rows.length} absent',
                  if (_excusedCount > 0) '$_excusedCount on leave',
                ].join(' · '),
                style: AppTextStyles.caption.copyWith(
                  color: _absentCount == 0 ? AppColors.success : AppColors.error,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ],
            if (_sessionStatus == 'held' ||
                (_sessionStatus == 'makeup' && _markedBefore)) ...[
              const SizedBox(height: 4),
              const Text('Already marked — saving again updates it.', style: AppTextStyles.caption),
            ] else if (_sessionStatus == 'makeup') ...[
              const SizedBox(height: 4),
              const Text('Make-up class. Saving attendance marks the make-up as done.',
                  style: AppTextStyles.caption),
            ],
          ],
        ),
      );

  /// What was taught today. Parents are told about it through the app, so it
  /// is worth a line even when everyone is present.
  Widget _classNoteCard() => Card(
        margin: const EdgeInsets.only(bottom: 4),
        child: Padding(
          padding: const EdgeInsets.fromLTRB(12, 10, 12, 12),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Row(
                children: [
                  Icon(Icons.menu_book_outlined, size: 18, color: AppColors.primary),
                  SizedBox(width: 6),
                  Text("Today's class", style: AppTextStyles.labelLarge),
                ],
              ),
              const SizedBox(height: 6),
              TextField(
                controller: _noteController,
                minLines: 2,
                maxLines: 4,
                maxLength: 1000,
                textCapitalization: TextCapitalization.sentences,
                decoration: const InputDecoration(
                  hintText: 'What did you teach today? e.g. Adavu practice — tatta adavu 1 to 5',
                  border: OutlineInputBorder(),
                  isDense: true,
                  counterText: '',
                ),
              ),
              const SizedBox(height: 4),
              const Text('Parents see this in the app.', style: AppTextStyles.caption),
            ],
          ),
        ),
      );

  Widget _studentCard(_Row row) {
    final color = switch (row.status) {
      'absent' => AppColors.error,
      'late' => Colors.orange,
      'excused' => AppColors.textSecondary,
      _ => AppColors.success,
    };
    return Card(
      margin: EdgeInsets.zero,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(12, 8, 8, 8),
        child: Row(
          children: [
            CircleAvatar(
              backgroundColor: row.makeup
                  ? studentMakeupColor.withValues(alpha: 0.15)
                  : color.withValues(alpha: 0.15),
              child: row.makeup
                  ? const Icon(studentMakeupIcon,
                      color: studentMakeupColor, size: 20)
                  : Text(row.name.isNotEmpty ? row.name[0].toUpperCase() : '?',
                      style:
                          TextStyle(color: color, fontWeight: FontWeight.bold)),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(row.name, style: AppTextStyles.bodyMedium),
                  if (row.makeup) ...[
                    Padding(
                      padding: const EdgeInsets.only(top: 3),
                      child: Container(
                        padding: const EdgeInsets.symmetric(
                            horizontal: 7, vertical: 2),
                        decoration: BoxDecoration(
                          color: studentMakeupColor.withValues(alpha: 0.12),
                          borderRadius: BorderRadius.circular(10),
                        ),
                        child: const Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Icon(studentMakeupIcon,
                                size: 12, color: studentMakeupColor),
                            SizedBox(width: 3),
                            Text('Make-up',
                                style: TextStyle(
                                    fontSize: 10,
                                    fontWeight: FontWeight.w700,
                                    color: studentMakeupColor)),
                          ],
                        ),
                      ),
                    ),
                    if (row.makeupFor.isNotEmpty)
                      Padding(
                        padding: const EdgeInsets.only(top: 2),
                        child: Text('for ${row.makeupFor}',
                            style: AppTextStyles.caption.copyWith(fontSize: 11)),
                      ),
                  ],
                  if (row.onLeave)
                    Padding(
                      padding: const EdgeInsets.only(top: 3),
                      child: Container(
                        padding: const EdgeInsets.symmetric(
                            horizontal: 7, vertical: 2),
                        decoration: BoxDecoration(
                          color: const Color(0xFFB45309).withValues(alpha: 0.12),
                          borderRadius: BorderRadius.circular(10),
                        ),
                        child: Text(
                            row.status == 'excused'
                                ? 'On leave · excused'
                                : 'On leave',
                            style: const TextStyle(
                                fontSize: 10,
                                fontWeight: FontWeight.w700,
                                color: Color(0xFFB45309))),
                      ),
                    ),
                ],
              ),
            ),
            // A student on approved leave starts as excused (none of P/L/A
            // selected); tapping one of them overrides it.
            SegmentedButton<String>(
              style: const ButtonStyle(visualDensity: VisualDensity.compact),
              segments: const [
                ButtonSegment(value: 'present', label: Text('P'), tooltip: 'Present'),
                ButtonSegment(value: 'late', label: Text('L'), tooltip: 'Late'),
                ButtonSegment(value: 'absent', label: Text('A'), tooltip: 'Absent'),
              ],
              selected: row.status == 'excused' ? const {} : {row.status},
              emptySelectionAllowed: true,
              showSelectedIcon: false,
              onSelectionChanged: (sel) {
                if (sel.isEmpty) return;
                setState(() => row.status = sel.first);
              },
            ),
          ],
        ),
      ),
    );
  }
}

class _Row {
  final int id;
  final String name;
  String status;

  /// Approved leave covers this day: the server starts them as 'excused'.
  final bool onLeave;

  /// A guest from another batch attending as a make-up; [makeupFor] says
  /// which missed class ("Batch X · 2026-12-01"), empty when not known.
  final bool makeup;
  final String makeupFor;
  _Row(
      {required this.id,
      required this.name,
      required this.status,
      this.onLeave = false,
      this.makeup = false,
      this.makeupFor = ''});
}

class _Centered extends StatelessWidget {
  final String text;
  final VoidCallback? onRetry;
  final String? actionLabel;
  final VoidCallback? onAction;
  const _Centered(
      {required this.text, this.onRetry, this.actionLabel, this.onAction});

  @override
  Widget build(BuildContext context) => Center(
        child: Padding(
          padding: const EdgeInsets.all(32),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(text, textAlign: TextAlign.center, style: AppTextStyles.bodyMedium),
              if (onRetry != null) ...[
                const SizedBox(height: 12),
                OutlinedButton(onPressed: onRetry, child: const Text('Try again')),
              ],
              if (onAction != null) ...[
                const SizedBox(height: 12),
                FilledButton.icon(
                  onPressed: onAction,
                  icon: const Icon(Icons.event_repeat_rounded, size: 18),
                  label: Text(actionLabel ?? 'Open'),
                ),
              ],
            ],
          ),
        ),
      );
}
