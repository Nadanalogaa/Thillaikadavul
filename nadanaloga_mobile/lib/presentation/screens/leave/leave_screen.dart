import 'package:flutter/material.dart';

import '../../../config/theme/app_colors.dart';
import '../../../config/theme/app_text_styles.dart';
import '../../../core/network/api_client.dart';
import '../../../data/models/leave_request_model.dart';
import '../../../di/injection_container.dart';
import '../admin/insights/dashboard_widgets.dart';
import '../home/dashboard_parts.dart';
import '../home/home_widgets.dart';

/// Who is looking at the leave requests.
///
///   family   asks for a child's leave; sees the family's requests, cancels
///   teacher  approves her students' requests; asks for her own leave
///   admin    sees every request; Waiting / All; approves or declines
enum LeaveMode { family, teacher, admin }

/// Leave requests. The server decides what each login may see and do
/// (`can_decide`, `mine`); this screen only lays it out per [mode].
class LeaveScreen extends StatefulWidget {
  final LeaveMode mode;
  const LeaveScreen({super.key, required this.mode});

  @override
  State<LeaveScreen> createState() => _LeaveScreenState();
}

class _LeaveScreenState extends State<LeaveScreen> {
  List<LeaveRequest>? _rows;
  List<({int id, String name})> _students = const [];
  String? _error;
  bool _loading = true;
  bool _all = false; // admin: Waiting (false) or All (true)
  int? _busy;

  LeaveMode get _mode => widget.mode;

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
      final api = sl<ApiClient>();
      final status = _mode == LeaveMode.admin && !_all ? 'pending' : null;
      final results = await Future.wait([
        api.getLeaveRequests(status: status),
        if (_mode == LeaveMode.family) api.getFamily(),
      ]);
      if (!mounted) return;
      final r = results[0];
      final code = r.statusCode ?? 0;
      if (code < 200 || code >= 300 || r.data is! List) {
        setState(() {
          _error = _message(r.data, 'Could not load leave requests.');
          _loading = false;
        });
        return;
      }
      // Who the family can ask leave for (the household's students).
      var students = _students;
      if (results.length > 1 && results[1].data is List) {
        students = [
          for (final m in (results[1].data as List).whereType<Map>())
            if (m['id'] != null)
              (
                id: int.tryParse('${m['id']}') ?? 0,
                name: '${m['name'] ?? 'Student'}'
              ),
        ].where((p) => p.id > 0).toList();
      }
      setState(() {
        _rows = LeaveRequest.listFrom(r.data);
        _students = students;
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

  static String _message(dynamic data, String fallback) => data is Map &&
          data['message'] is String &&
          '${data['message']}'.isNotEmpty
      ? data['message'] as String
      : fallback;

  void _snack(String text, {bool error = false}) {
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(
      content: Text(text),
      backgroundColor: error ? AppColors.error : null,
    ));
  }

  /// Runs one action on a request; on success reloads and shows [done],
  /// otherwise the server's own message.
  Future<void> _run(LeaveRequest r, Future<dynamic> Function() call,
      String done, String fallback) async {
    setState(() => _busy = r.id);
    try {
      final res = await call();
      final code = res.statusCode ?? 0;
      if (!mounted) return;
      if (code >= 200 && code < 300) {
        _snack(done);
        await _load();
      } else {
        _snack(_message(res.data, fallback), error: true);
      }
    } catch (_) {
      if (mounted) _snack('Connection error. Please try again.', error: true);
    }
    if (mounted) setState(() => _busy = null);
  }

  Future<void> _decide(LeaveRequest r, bool approve) async {
    final note = await showLeaveDecisionDialog(context, r, approve: approve);
    if (note == null || !mounted) return;
    await _run(
      r,
      () => sl<ApiClient>()
          .decideLeaveRequest(r.id, approve ? 'approve' : 'reject', note: note),
      approve
          ? '${r.personName}\'s leave approved. ${r.isTeacher ? 'She has' : 'The family has'} been told.'
          : '${r.personName}\'s leave declined. ${r.isTeacher ? 'She has' : 'The family has'} been told.',
      'Could not save the decision.',
    );
  }

  Future<void> _cancel(LeaveRequest r) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (d) => AlertDialog(
        title: const Text('Cancel this leave request?'),
        content: Text(
            '${r.isTeacher && r.mine && _mode == LeaveMode.teacher ? 'Your' : '${r.personName}\'s'} leave ${r.when}'
            '${r.isApproved ? ' was approved; cancelling it means the class is expected as usual.' : ' will no longer be considered.'}'),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(d, false),
              child: const Text('Keep')),
          FilledButton(
            onPressed: () => Navigator.pop(d, true),
            style: FilledButton.styleFrom(backgroundColor: AppColors.error),
            child: const Text('Cancel request'),
          ),
        ],
      ),
    );
    if (ok != true || !mounted) return;
    await _run(r, () => sl<ApiClient>().cancelLeaveRequest(r.id),
        'Leave request cancelled.', 'Could not cancel the request.');
  }

  Future<void> _request() async {
    if (_mode == LeaveMode.family && _students.isEmpty) {
      _snack('No student found in your family to ask leave for.', error: true);
      return;
    }
    final sent = await showLeaveRequestSheet(
      context,
      students: _mode == LeaveMode.family ? _students : null,
    );
    if (!sent || !mounted) return;
    _snack(_mode == LeaveMode.teacher
        ? 'Leave request sent. The academy will tell you once it is decided.'
        : 'Leave request sent. You will be told once it is approved.');
    await _load();
  }

  // ------------------------------------------------------------------ UI ---

  @override
  Widget build(BuildContext context) {
    final rows = _rows;
    return Scaffold(
      backgroundColor: AppColors.background,
      appBar: AppBar(
        title: Text(_mode == LeaveMode.admin ? 'Leave requests' : 'Leave'),
        bottom: _loading && rows != null
            ? const PreferredSize(
                preferredSize: Size.fromHeight(2),
                child: LinearProgressIndicator(minHeight: 2),
              )
            : null,
      ),
      body: RefreshIndicator(
        onRefresh: _load,
        child: ListView(
          physics: const AlwaysScrollableScrollPhysics(),
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 32),
          children: [
            if (_mode == LeaveMode.admin) ...[
              Center(
                child: SegmentedButton<bool>(
                  segments: const [
                    ButtonSegment(value: false, label: Text('Waiting')),
                    ButtonSegment(value: true, label: Text('All')),
                  ],
                  selected: {_all},
                  showSelectedIcon: false,
                  onSelectionChanged: (s) {
                    setState(() => _all = s.first);
                    _load();
                  },
                ),
              ),
              const SizedBox(height: 12),
            ],
            if (rows == null && _loading)
              const Padding(
                padding: EdgeInsets.all(40),
                child: Center(child: CircularProgressIndicator()),
              )
            else if (_error != null && rows == null)
              _errorBox(_error!)
            else
              ...switch (_mode) {
                LeaveMode.family => _family(rows ?? const []),
                LeaveMode.teacher => _teacher(rows ?? const []),
                LeaveMode.admin => _admin(rows ?? const []),
              },
          ],
        ),
      ),
    );
  }

  Widget _errorBox(String text) => DashPanel(
        border: AppColors.error.withValues(alpha: 0.3),
        child: Row(
          children: [
            const Icon(Icons.cloud_off_outlined, color: AppColors.error),
            const SizedBox(width: 10),
            Expanded(child: Text(text, style: AppTextStyles.bodySmall)),
            TextButton(onPressed: _load, child: const Text('Retry')),
          ],
        ),
      );

  Widget _intro(String text) => Text(text,
      style: AppTextStyles.bodySmall.copyWith(color: AppColors.textSecondary));

  Widget _requestButton() => FilledButton.icon(
        onPressed: _request,
        icon: const Icon(Icons.event_busy_rounded, size: 20),
        label: const Text('Request leave'),
        style: FilledButton.styleFrom(
          backgroundColor: AppColors.primary,
          minimumSize: const Size.fromHeight(46),
          shape:
              RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
        ),
      );

  List<Widget> _cards(List<LeaveRequest> rows, String empty) => [
        if (rows.isEmpty)
          CalmLine(icon: Icons.event_available_rounded, text: empty)
        else
          for (final r in rows)
            Padding(
              padding: const EdgeInsets.only(bottom: 10),
              child: LeaveRequestCard(
                row: r,
                busy: _busy == r.id,
                onApprove: r.canDecide ? () => _decide(r, true) : null,
                onDecline: r.canDecide ? () => _decide(r, false) : null,
                onCancel: r.canCancel ? () => _cancel(r) : null,
              ),
            ),
      ];

  List<Widget> _family(List<LeaveRequest> rows) {
    final waiting = rows.where((r) => r.isPending).length;
    return [
      _intro(
          'Tell the academy when your child will miss classes. The teacher or the office approves it and you are told.'),
      const SizedBox(height: 12),
      _requestButton(),
      HomeSection('Your requests',
          action: waiting == 0 ? null : '$waiting waiting'),
      ..._cards(rows, 'No leave requests yet.'),
    ];
  }

  List<Widget> _teacher(List<LeaveRequest> rows) {
    final students = rows.where((r) => r.isStudent).toList();
    final own = rows.where((r) => r.isTeacher).toList();
    final waiting = students.where((r) => r.canDecide).length;
    return [
      _intro("Approve your students' leave, and ask the academy for your own."),
      HomeSection("Students' leave",
          action: waiting == 0 ? null : '$waiting waiting'),
      ..._cards(students, 'No leave requests from your students.'),
      const HomeSection('Your leave'),
      _requestButton(),
      const SizedBox(height: 10),
      ..._cards(own, 'You have not asked for leave.'),
    ];
  }

  List<Widget> _admin(List<LeaveRequest> rows) {
    final waiting = rows.where((r) => r.isPending).length;
    return [
      _intro(waiting == 0
          ? (_all
              ? 'Every request, newest first.'
              : 'Nothing waiting for approval.')
          : '$waiting waiting for approval. Approving a teacher\'s leave reminds you to arrange her classes.'),
      const SizedBox(height: 12),
      ..._cards(
          rows, _all ? 'No leave requests yet.' : 'Nothing waiting for approval.'),
    ];
  }
}

// --------------------------------------------------------------- card ----

/// One leave request: who, when, why, what was decided, and the buttons the
/// viewer may use (Approve / Decline when the server allows, Cancel when it
/// is theirs).
class LeaveRequestCard extends StatelessWidget {
  final LeaveRequest row;
  final bool busy;
  final VoidCallback? onApprove;
  final VoidCallback? onDecline;
  final VoidCallback? onCancel;

  const LeaveRequestCard({
    super.key,
    required this.row,
    this.busy = false,
    this.onApprove,
    this.onDecline,
    this.onCancel,
  });

  @override
  Widget build(BuildContext context) {
    final r = row;
    final (label, color) = leaveStatusLabel(r.status);
    final accent = r.isTeacher ? AppColors.teacherAccent : AppColors.primary;
    final meta = [
      if (r.isTeacher) 'Teacher',
      if (r.batchNames != null) r.batchNames!,
    ].join(' · ');
    final decided = r.decidedByName == null
        ? null
        : '${label == 'Waiting' ? 'Decided' : label} by ${r.decidedByName}'
            '${r.decisionNote != null ? ' — ${r.decisionNote}' : ''}';
    final hasActions =
        onApprove != null || onDecline != null || onCancel != null;

    return DashPanel(
      border: r.isPending ? color.withValues(alpha: 0.35) : null,
      padding: const EdgeInsets.fromLTRB(14, 12, 12, 10),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              InitialsAvatar(r.personName,
                  size: 40, color: accent, photoUrl: r.personPhoto),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(r.personName,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: AppTextStyles.labelLarge
                            .copyWith(fontWeight: FontWeight.w700)),
                    if (meta.isNotEmpty)
                      Text(meta,
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                          style: AppTextStyles.caption
                              .copyWith(color: AppColors.textSecondary)),
                  ],
                ),
              ),
              const SizedBox(width: 8),
              TagChip(label,
                  color: color,
                  icon: switch (r.status) {
                    'approved' => Icons.check_circle_rounded,
                    'rejected' => Icons.cancel_rounded,
                    'cancelled' => Icons.remove_circle_outline_rounded,
                    _ => Icons.hourglass_top_rounded,
                  }),
            ],
          ),
          const SizedBox(height: 10),
          Row(
            children: [
              const Icon(Icons.event_outlined,
                  size: 16, color: AppColors.textSecondary),
              const SizedBox(width: 6),
              Expanded(
                child: Text(r.when,
                    style: AppTextStyles.bodySmall.copyWith(
                        fontWeight: FontWeight.w600,
                        color: r.isCancelled || r.isRejected
                            ? AppColors.textSecondary
                            : AppColors.textPrimary)),
              ),
            ],
          ),
          if (r.reason.isNotEmpty) ...[
            const SizedBox(height: 4),
            Text(r.reason,
                style: AppTextStyles.bodySmall
                    .copyWith(color: AppColors.textSecondary)),
          ],
          if (r.askedByOther || decided != null) ...[
            const SizedBox(height: 6),
            Text(
              [
                if (r.askedByOther) 'Asked by ${r.requestedByName}',
                if (decided != null) decided,
              ].join(' · '),
              style: AppTextStyles.caption.copyWith(
                  color: r.isRejected && r.decisionNote != null
                      ? AppColors.error
                      : AppColors.textSecondary),
            ),
          ],
          if (hasActions) ...[
            const SizedBox(height: 10),
            Wrap(
              spacing: 8,
              runSpacing: 6,
              children: [
                if (onApprove != null)
                  FilledButton.icon(
                    onPressed: busy ? null : onApprove,
                    icon: busy
                        ? const SizedBox(
                            width: 16,
                            height: 16,
                            child: CircularProgressIndicator(strokeWidth: 2))
                        : const Icon(Icons.check_rounded, size: 18),
                    label: const Text('Approve'),
                    style: FilledButton.styleFrom(
                        backgroundColor: const Color(0xFF15803D),
                        minimumSize: const Size(0, 38),
                        padding: const EdgeInsets.symmetric(horizontal: 14),
                        textStyle: const TextStyle(
                            fontSize: 13, fontWeight: FontWeight.w600)),
                  ),
                if (onDecline != null)
                  OutlinedButton.icon(
                    onPressed: busy ? null : onDecline,
                    icon: const Icon(Icons.close_rounded, size: 18),
                    label: const Text('Decline'),
                    style: _outlined(AppColors.error),
                  ),
                if (onCancel != null)
                  OutlinedButton.icon(
                    onPressed: busy ? null : onCancel,
                    icon: const Icon(Icons.undo_rounded, size: 18),
                    label: const Text('Cancel request'),
                    style: _outlined(AppColors.textSecondary),
                  ),
              ],
            ),
          ],
        ],
      ),
    );
  }
}

ButtonStyle _outlined([Color? color]) => OutlinedButton.styleFrom(
      foregroundColor: color ?? AppColors.primary,
      backgroundColor: Colors.transparent,
      side: BorderSide(
          color: (color ?? AppColors.primary).withValues(alpha: 0.5)),
      minimumSize: const Size(0, 38),
      padding: const EdgeInsets.symmetric(horizontal: 14),
      textStyle: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600),
    );

// ----------------------------------------------------------- decision ----

/// Approve or decline [r] with an optional note. Returns the note ('' when
/// none) or null when dismissed.
Future<String?> showLeaveDecisionDialog(BuildContext context, LeaveRequest r,
    {required bool approve}) {
  final note = TextEditingController();
  return showDialog<String>(
    context: context,
    builder: (d) => AlertDialog(
      title: Text(approve ? 'Approve leave?' : 'Decline leave?'),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text('${r.personName} · ${r.when}',
              style: AppTextStyles.bodySmall
                  .copyWith(fontWeight: FontWeight.w600)),
          if (r.reason.isNotEmpty)
            Text(r.reason,
                style: AppTextStyles.caption
                    .copyWith(color: AppColors.textSecondary)),
          const SizedBox(height: 14),
          TextField(
            controller: note,
            autofocus: false,
            maxLength: 300,
            maxLines: 2,
            textCapitalization: TextCapitalization.sentences,
            decoration: InputDecoration(
              labelText: approve
                  ? 'Note to ${r.isTeacher ? 'the teacher' : 'the family'} (optional)'
                  : 'Reason (optional)',
              border: const OutlineInputBorder(
                  borderRadius: BorderRadius.all(Radius.circular(12))),
              isDense: true,
              counterText: '',
            ),
          ),
        ],
      ),
      actions: [
        TextButton(
            onPressed: () => Navigator.pop(d), child: const Text('Back')),
        FilledButton(
          onPressed: () => Navigator.pop(d, note.text.trim()),
          style: FilledButton.styleFrom(
              backgroundColor:
                  approve ? const Color(0xFF15803D) : AppColors.error),
          child: Text(approve ? 'Approve' : 'Decline'),
        ),
      ],
    ),
  ).whenComplete(() => Future.microtask(note.dispose));
}

// -------------------------------------------------------------- request ----

/// The "Request leave" form. With [students] (a family) it asks which child
/// when there is more than one; without (a teacher) the leave is her own.
/// Sends the request itself and returns true once the server accepted it.
Future<bool> showLeaveRequestSheet(BuildContext context,
    {List<({int id, String name})>? students}) async {
  final sent = await showModalBottomSheet<bool>(
    context: context,
    isScrollControlled: true,
    showDragHandle: true,
    builder: (_) => _RequestSheet(students: students),
  );
  return sent == true;
}

class _RequestSheet extends StatefulWidget {
  final List<({int id, String name})>? students;
  const _RequestSheet({this.students});

  @override
  State<_RequestSheet> createState() => _RequestSheetState();
}

class _RequestSheetState extends State<_RequestSheet> {
  int? _studentId;
  DateTime? _from;
  DateTime? _to;
  final _reason = TextEditingController();
  bool _busy = false;
  String? _error;

  bool get _forStudent => widget.students != null;

  DateTime get _today {
    final n = DateTime.now();
    return DateTime(n.year, n.month, n.day);
  }

  @override
  void initState() {
    super.initState();
    final s = widget.students;
    if (s != null && s.length == 1) _studentId = s.first.id;
  }

  @override
  void dispose() {
    _reason.dispose();
    super.dispose();
  }

  Future<void> _pickDate(bool first) async {
    final start = first ? _today : (_from ?? _today);
    final picked = await showDatePicker(
      context: context,
      initialDate: (first ? _from : (_to ?? _from)) ?? start,
      firstDate: start,
      lastDate: _today.add(const Duration(days: 365)),
      helpText: first ? 'First day of leave' : 'Last day of leave',
    );
    if (picked == null) return;
    setState(() {
      if (first) {
        _from = picked;
        // The last day follows the first when it would otherwise be before it.
        if (_to != null && _to!.isBefore(picked)) _to = null;
      } else {
        _to = picked;
      }
      _error = null;
    });
  }

  Future<void> _send() async {
    if (_forStudent && _studentId == null) {
      setState(() => _error = 'Choose who the leave is for.');
      return;
    }
    final from = _from;
    if (from == null) {
      setState(() => _error = 'Choose the first day of leave.');
      return;
    }
    final to = _to ?? from;
    if (to.isBefore(from)) {
      setState(() => _error = 'The last day cannot be before the first day.');
      return;
    }
    final reason = _reason.text.trim();
    if (reason.length < 3) {
      setState(() => _error = 'Please give a reason.');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final r = await sl<ApiClient>().createLeaveRequest(
        studentId: _forStudent ? _studentId : null,
        fromDate: leaveIso(from),
        toDate: leaveIso(to),
        reason: reason,
      );
      if (!mounted) return;
      final code = r.statusCode ?? 0;
      if (code >= 200 && code < 300) {
        Navigator.of(context).pop(true);
        return;
      }
      setState(() {
        _busy = false;
        _error = r.data is Map &&
                r.data['message'] is String &&
                '${r.data['message']}'.isNotEmpty
            ? r.data['message'] as String
            : 'Could not send the request. Please try again.';
      });
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _busy = false;
        _error = 'Connection error. Please try again.';
      });
    }
  }

  InputDecoration _dec(String label, {IconData? icon, String? hint}) =>
      InputDecoration(
        labelText: label,
        hintText: hint,
        prefixIcon: icon == null ? null : Icon(icon, size: 20),
        border: const OutlineInputBorder(
            borderRadius: BorderRadius.all(Radius.circular(12))),
        isDense: true,
      );

  Widget _dateField(String label, DateTime? value, VoidCallback onTap,
      {String empty = 'Choose…'}) {
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(12),
      child: InputDecorator(
        decoration: _dec(label, icon: Icons.event_outlined),
        child: Text(value == null ? empty : leaveDayLabel(leaveIso(value)),
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: AppTextStyles.bodyMedium.copyWith(
                color: value == null
                    ? AppColors.textHint
                    : AppColors.textPrimary)),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final students = widget.students ?? const [];
    final from = _from, to = _to ?? _from;
    final summary = from == null
        ? null
        : leaveWhen(leaveIso(from), leaveIso(to!));
    return SafeArea(
      child: Padding(
        padding: EdgeInsets.fromLTRB(
            20, 0, 20, 16 + MediaQuery.of(context).viewInsets.bottom),
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              const Text('Request leave', style: AppTextStyles.h4),
              const SizedBox(height: 2),
              Text(
                _forStudent
                    ? 'The teacher or the office approves it and you are told. Fees for a long leave are adjusted by the academy.'
                    : 'The academy approves it and arranges your classes.',
                style: AppTextStyles.caption
                    .copyWith(color: AppColors.textSecondary),
              ),
              const SizedBox(height: 14),
              if (students.length > 1) ...[
                DropdownButtonFormField<int>(
                  initialValue: _studentId,
                  decoration: _dec('For', icon: Icons.person_outline),
                  items: [
                    for (final s in students)
                      DropdownMenuItem(value: s.id, child: Text(s.name)),
                  ],
                  onChanged: (v) => setState(() {
                    _studentId = v;
                    _error = null;
                  }),
                ),
                const SizedBox(height: 10),
              ] else if (students.length == 1) ...[
                Text('For ${students.first.name}',
                    style: AppTextStyles.labelLarge),
                const SizedBox(height: 10),
              ],
              Row(
                children: [
                  Expanded(
                      child: _dateField(
                          'First day', _from, () => _pickDate(true))),
                  const SizedBox(width: 8),
                  Expanded(
                      child: _dateField('Last day', _to, () => _pickDate(false),
                          empty: 'Same day')),
                ],
              ),
              const SizedBox(height: 10),
              TextField(
                controller: _reason,
                decoration: _dec('Reason',
                    icon: Icons.notes_outlined,
                    hint: 'e.g. Travelling to native place'),
                maxLength: 300,
                maxLines: 2,
                textCapitalization: TextCapitalization.sentences,
                buildCounter: (_, {required currentLength, required isFocused, maxLength}) => null,
              ),
              const SizedBox(height: 6),
              Text(
                summary == null
                    ? 'One day: leave the last day empty.'
                    : 'Leave $summary',
                style: AppTextStyles.caption.copyWith(
                    color: summary == null
                        ? AppColors.textSecondary
                        : AppColors.textPrimary,
                    fontWeight:
                        summary == null ? FontWeight.w400 : FontWeight.w600),
              ),
              if (_error != null) ...[
                const SizedBox(height: 8),
                Text(_error!,
                    style: AppTextStyles.bodySmall
                        .copyWith(color: AppColors.error)),
              ],
              const SizedBox(height: 16),
              FilledButton(
                onPressed: _busy ? null : _send,
                style: FilledButton.styleFrom(
                    minimumSize: const Size.fromHeight(46),
                    backgroundColor: AppColors.primary),
                child: Text(_busy ? 'Sending…' : 'Send request'),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
