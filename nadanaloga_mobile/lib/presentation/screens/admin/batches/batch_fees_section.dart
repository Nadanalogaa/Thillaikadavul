import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../../../../config/theme/app_colors.dart';
import '../../../../config/theme/app_text_styles.dart';
import '../../../../core/network/api_client.dart';
import '../../../../core/utils/fee_format.dart';
import '../../../../data/models/fee_roster_model.dart';
import '../../../../di/injection_container.dart';

/// Fees of one batch for a chosen month: every student of the batch with
/// their status for this batch's course only (bills of other courses are
/// left out). Tapping a student opens their admin screen.
class BatchFeesSection extends StatefulWidget {
  final int batchId;
  final int? courseId;

  /// The batch's students as GET /batches/:id returns them (id, name, ...).
  final List<Map<String, dynamic>> students;

  const BatchFeesSection({
    super.key,
    required this.batchId,
    required this.courseId,
    required this.students,
  });

  @override
  State<BatchFeesSection> createState() => _BatchFeesSectionState();
}

/// One student's line for the month.
class _Line {
  final int studentId;
  final String name;
  final String? userId;
  final String status; // FeeStatus.paid | pending | overdue | waived | noBill
  final List<FeeRosterBill> bills;
  const _Line(this.studentId, this.name, this.userId, this.status, this.bills);

  double get paid =>
      bills.where((b) => b.isPaid).fold(0.0, (s, b) => s + b.amount);
  double get due => bills
      .where(
          (b) => b.status == FeeStatus.pending || b.status == FeeStatus.overdue)
      .fold(0.0, (s, b) => s + b.amount);
}

class _BatchFeesSectionState extends State<BatchFeesSection> {
  static const _order = [
    FeeStatus.paid,
    FeeStatus.pending,
    FeeStatus.overdue,
    FeeStatus.waived,
    FeeStatus.noBill,
  ];

  final _api = sl<ApiClient>();
  late final List<String> _periods = FeeFormat.recentPeriods();
  late String _period = _periods.first;
  String? _filter;

  List<_Line>? _lines;
  bool _loading = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void didUpdateWidget(BatchFeesSection old) {
    super.didUpdateWidget(old);
    if (old.students != widget.students) _load();
  }

  static int? _idOf(dynamic v) => v is int ? v : int.tryParse('$v');

  static String _statusOf(List<FeeRosterBill> bills) {
    if (bills.isEmpty) return FeeStatus.noBill;
    if (bills.every((b) => b.isPaid || b.isWaived)) {
      return bills.any((b) => b.isPaid) ? FeeStatus.paid : FeeStatus.waived;
    }
    if (bills.any((b) => b.status == FeeStatus.overdue)) {
      return FeeStatus.overdue;
    }
    return FeeStatus.pending;
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final r =
          await _api.getFeesRoster(period: _period, batchId: widget.batchId);
      if (!mounted) return;
      final code = r.statusCode ?? 0;
      if (code < 200 || code >= 300 || r.data is! Map) {
        setState(() {
          _error = feeErrorMessage(r.data, 'Could not load the fees.');
          _loading = false;
        });
        return;
      }
      final roster =
          FeeRoster.fromJson(Map<String, dynamic>.from(r.data as Map));
      final byId = {for (final row in roster.rows) row.studentId: row};
      final course = widget.courseId;
      final lines = <_Line>[];
      for (final s in widget.students) {
        final id = _idOf(s['id']);
        if (id == null) continue;
        final row = byId[id];
        final bills = (row?.bills ?? const <FeeRosterBill>[])
            .where((b) =>
                course == null || b.courseId == null || b.courseId == course)
            .toList();
        lines.add(_Line(
          id,
          row?.name ?? (s['name'] ?? 'Student').toString(),
          row?.userId ?? (s['user_id'] as String?),
          _statusOf(bills),
          bills,
        ));
      }
      lines
          .sort((a, b) => a.name.toLowerCase().compareTo(b.name.toLowerCase()));
      setState(() {
        _lines = lines;
        _loading = false;
      });
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _error = 'Could not load the fees. Check the connection.';
        _loading = false;
      });
    }
  }

  static Color _colorOf(String status) {
    switch (status) {
      case FeeStatus.paid:
        return AppColors.success;
      case FeeStatus.pending:
        return AppColors.warning;
      case FeeStatus.overdue:
        return AppColors.error;
      case FeeStatus.waived:
        return AppColors.info;
      default:
        return AppColors.textSecondary;
    }
  }

  static String _method(String? m) {
    final v = FeeFormat.method(m);
    return v.toLowerCase() == 'upi' ? 'UPI' : v;
  }

  @override
  Widget build(BuildContext context) {
    final lines = _lines ?? const <_Line>[];
    int count(String s) => lines.where((l) => l.status == s).length;
    final collected = lines.fold(0.0, (s, l) => s + l.paid);
    final pending = lines.fold(0.0, (s, l) => s + l.due);
    final shown = _filter == null
        ? lines
        : lines.where((l) => l.status == _filter).toList();

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            Container(
              padding: const EdgeInsets.only(left: 12, right: 4),
              decoration: BoxDecoration(
                color: AppColors.primary.withValues(alpha: 0.06),
                borderRadius: BorderRadius.circular(12),
              ),
              child: DropdownButtonHideUnderline(
                child: DropdownButton<String>(
                  value: _period,
                  icon: const Icon(Icons.expand_more, color: AppColors.primary),
                  style: AppTextStyles.labelLarge.copyWith(
                      color: AppColors.primary, fontWeight: FontWeight.w600),
                  borderRadius: BorderRadius.circular(12),
                  items: [
                    for (final p in _periods)
                      DropdownMenuItem(value: p, child: Text(p)),
                  ],
                  onChanged: (v) {
                    if (v == null || v == _period) return;
                    _period = v;
                    _load();
                  },
                ),
              ),
            ),
            const Spacer(),
            if (_lines != null)
              Text('${lines.length} students', style: AppTextStyles.caption),
          ],
        ),
        const SizedBox(height: 10),
        if (_loading && _lines == null)
          const Padding(
            padding: EdgeInsets.all(32),
            child: Center(child: CircularProgressIndicator()),
          )
        else if (_error != null)
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 24),
            child: Column(
              children: [
                Text(_error!,
                    textAlign: TextAlign.center,
                    style: AppTextStyles.bodyMedium),
                const SizedBox(height: 8),
                FilledButton(onPressed: _load, child: const Text('Retry')),
              ],
            ),
          )
        else ...[
          if (_loading) const LinearProgressIndicator(minHeight: 2),
          Container(
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              color: AppColors.surface,
              borderRadius: BorderRadius.circular(12),
              border: Border.all(color: AppColors.divider),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text.rich(
                  TextSpan(children: [
                    TextSpan(
                        text: '${FeeFormat.rupees(collected)} collected',
                        style: const TextStyle(color: AppColors.success)),
                    const TextSpan(text: '  ·  '),
                    TextSpan(
                        text: '${FeeFormat.rupees(pending)} pending',
                        style: TextStyle(
                            color: pending > 0
                                ? AppColors.error
                                : AppColors.textPrimary)),
                  ]),
                  style: AppTextStyles.labelLarge
                      .copyWith(fontWeight: FontWeight.w700),
                ),
                const SizedBox(height: 6),
                Text(
                  [
                    for (final s in _order)
                      if (count(s) > 0) '${count(s)} ${FeeStatus.label(s)}',
                  ].join(' · ').ifEmpty('No students'),
                  style: AppTextStyles.caption,
                ),
              ],
            ),
          ),
          const SizedBox(height: 10),
          Wrap(
            spacing: 6,
            runSpacing: 6,
            children: [
              ChoiceChip(
                label: Text('All ${lines.length}'),
                selected: _filter == null,
                onSelected: (_) => setState(() => _filter = null),
              ),
              for (final s in _order)
                if (count(s) > 0)
                  ChoiceChip(
                    label: Text('${FeeStatus.label(s)} ${count(s)}'),
                    selected: _filter == s,
                    selectedColor: _colorOf(s).withValues(alpha: 0.18),
                    onSelected: (sel) =>
                        setState(() => _filter = sel ? s : null),
                  ),
            ],
          ),
          const SizedBox(height: 10),
          if (shown.isEmpty)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 24),
              child: Text('No students here.',
                  textAlign: TextAlign.center,
                  style: AppTextStyles.bodyMedium
                      .copyWith(color: AppColors.textSecondary)),
            )
          else
            for (final l in shown) _lineCard(l),
        ],
      ],
    );
  }

  Widget _lineCard(_Line l) {
    final color = _colorOf(l.status);
    String detail;
    String amount;
    switch (l.status) {
      case FeeStatus.paid:
        amount = FeeFormat.rupees(l.paid);
        final paid = l.bills.where((b) => b.isPaid).toList();
        final methods = paid
            .map((b) => _method(b.paymentMethod))
            .where((m) => m.isNotEmpty)
            .toSet();
        final receipts =
            paid.map((b) => b.receiptNumber).whereType<String>().toSet();
        detail = [
          if (methods.isNotEmpty) methods.join('/'),
          ...receipts,
        ].join(' · ');
        break;
      case FeeStatus.pending:
      case FeeStatus.overdue:
        amount = FeeFormat.rupees(l.due);
        final due = l.bills
            .where((b) => !b.isPaid && !b.isWaived)
            .map((b) => b.dueDate)
            .whereType<String>()
            .toList()
          ..sort();
        detail = due.isEmpty ? 'Due' : 'Due ${FeeFormat.shortDate(due.first)}';
        break;
      case FeeStatus.waived:
        amount = 'waived';
        detail = 'On leave';
        break;
      default:
        amount = '';
        detail = 'No bill for $_period';
    }

    return Card(
      margin: const EdgeInsets.only(bottom: 8),
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(14),
        side: const BorderSide(color: AppColors.divider),
      ),
      child: InkWell(
        borderRadius: BorderRadius.circular(14),
        onTap: () => context.push('/admin/users/${l.studentId}'),
        child: Padding(
          padding: const EdgeInsets.fromLTRB(12, 10, 10, 10),
          child: Row(
            children: [
              Container(
                width: 4,
                height: 38,
                decoration: BoxDecoration(
                    color: color, borderRadius: BorderRadius.circular(2)),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(l.name,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: AppTextStyles.labelLarge
                            .copyWith(fontWeight: FontWeight.w700)),
                    if (detail.isNotEmpty)
                      Text(detail,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: AppTextStyles.caption),
                  ],
                ),
              ),
              const SizedBox(width: 8),
              Column(
                crossAxisAlignment: CrossAxisAlignment.end,
                children: [
                  Container(
                    padding:
                        const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                    decoration: BoxDecoration(
                      color: color.withValues(alpha: 0.12),
                      borderRadius: BorderRadius.circular(10),
                    ),
                    child: Text(FeeStatus.label(l.status),
                        style: AppTextStyles.caption.copyWith(
                            color: color, fontWeight: FontWeight.w700)),
                  ),
                  if (amount.isNotEmpty) ...[
                    const SizedBox(height: 2),
                    Text(amount,
                        style: AppTextStyles.labelLarge.copyWith(
                            color: color, fontWeight: FontWeight.w700)),
                  ],
                ],
              ),
              const Icon(Icons.chevron_right,
                  size: 20, color: AppColors.textHint),
            ],
          ),
        ),
      ),
    );
  }
}

extension on String {
  String ifEmpty(String other) => isEmpty ? other : this;
}
