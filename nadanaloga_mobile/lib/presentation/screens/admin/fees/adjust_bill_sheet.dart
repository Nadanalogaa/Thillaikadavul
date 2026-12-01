import 'package:dio/dio.dart';
import 'package:flutter/material.dart';

import '../../../../config/theme/app_colors.dart';
import '../../../../config/theme/app_text_styles.dart';
import '../../../../core/network/api_client.dart';
import '../../../../core/utils/fee_format.dart';
import '../../../../data/models/fee_roster_model.dart';
import '../../../../di/injection_container.dart';

/// Office adjustment of one unpaid bill, done by hand (attendance is not fully
/// tracked yet): "On leave" waives the month, "Reduce" sets a lower amount.
/// The family sees the new amount with the reason and pays that in full.
/// Same rules as the website's Adjust bill dialog.
Future<bool> showAdjustBillSheet(
  BuildContext context, {
  required FeeRosterBill bill,
  required String studentName,
}) async {
  final changed = await showModalBottomSheet<bool>(
    context: context,
    isScrollControlled: true,
    useSafeArea: true,
    showDragHandle: true,
    builder: (_) => _AdjustBillSheet(bill: bill, studentName: studentName),
  );
  return changed == true;
}

class _AdjustBillSheet extends StatefulWidget {
  final FeeRosterBill bill;
  final String studentName;
  const _AdjustBillSheet({required this.bill, required this.studentName});

  @override
  State<_AdjustBillSheet> createState() => _AdjustBillSheetState();
}

class _AdjustBillSheetState extends State<_AdjustBillSheet> {
  String _mode = 'reduce';
  final _amount = TextEditingController();
  final _reason = TextEditingController();
  bool _busy = false;
  String? _error;

  double get _payable => widget.bill.amount;

  @override
  void dispose() {
    _amount.dispose();
    _reason.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    setState(() => _error = null);
    double? amount;
    if (_mode == 'reduce') {
      amount = double.tryParse(_amount.text.trim());
      if (amount == null || amount < 0 || amount >= _payable) {
        setState(() =>
            _error = 'Enter an amount below ${FeeFormat.rupees(_payable)}.');
        return;
      }
      if (_reason.text.trim().isEmpty) {
        setState(() => _error = 'Give a reason, e.g. "Missed 2 weeks".');
        return;
      }
    }
    setState(() => _busy = true);
    try {
      final res = await sl<ApiClient>().adjustInvoice(
        widget.bill.id,
        mode: _mode,
        amount: amount,
        reason: _reason.text.trim().isNotEmpty
            ? _reason.text.trim()
            : (_mode == 'waive' ? 'On leave' : ''),
      );
      if (!mounted) return;
      if ((res.statusCode ?? 500) >= 400) {
        final d = res.data;
        setState(() {
          _busy = false;
          _error = (d is Map && d['message'] != null)
              ? d['message'].toString()
              : 'Could not adjust the bill.';
        });
        return;
      }
      Navigator.pop(context, true);
    } on DioException catch (e) {
      final d = e.response?.data;
      if (!mounted) return;
      setState(() {
        _busy = false;
        _error = (d is Map && d['message'] != null)
            ? d['message'].toString()
            : 'Could not adjust the bill. Check the connection.';
      });
    }
  }

  Widget _choice(String mode, String title, String hint) {
    final on = _mode == mode;
    return Expanded(
      child: InkWell(
        borderRadius: BorderRadius.circular(12),
        onTap: () => setState(() => _mode = mode),
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(12),
            color: on ? AppColors.primary.withValues(alpha: 0.06) : null,
            border: Border.all(
                color: on ? AppColors.primary : AppColors.divider,
                width: on ? 1.5 : 1),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(title,
                  style: AppTextStyles.labelLarge
                      .copyWith(fontWeight: FontWeight.w600)),
              Text(hint, style: AppTextStyles.caption),
            ],
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final b = widget.bill;
    return Padding(
      padding: EdgeInsets.fromLTRB(
          20, 0, 20, 20 + MediaQuery.of(context).viewInsets.bottom),
      child: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text('Adjust bill',
                style: AppTextStyles.h4.copyWith(fontWeight: FontWeight.w600)),
            const SizedBox(height: 2),
            Text(
                '${widget.studentName} · ${b.courseName} · ${FeeFormat.rupees(_payable)}',
                style: AppTextStyles.caption),
            const SizedBox(height: 16),
            Row(
              children: [
                _choice('waive', 'On leave', 'No fee this month'),
                const SizedBox(width: 8),
                _choice('reduce', 'Reduce', 'Attended part of the month'),
              ],
            ),
            const SizedBox(height: 16),
            if (_mode == 'reduce') ...[
              TextField(
                controller: _amount,
                autofocus: true,
                keyboardType:
                    const TextInputType.numberWithOptions(decimal: true),
                decoration: InputDecoration(
                  labelText: 'New amount (₹)',
                  hintText: 'below ${FeeFormat.rupees(_payable)}',
                  border: const OutlineInputBorder(),
                ),
              ),
              const SizedBox(height: 12),
            ],
            TextField(
              controller: _reason,
              maxLength: 200,
              decoration: InputDecoration(
                labelText:
                    _mode == 'waive' ? 'Reason (optional)' : 'Reason',
                hintText: _mode == 'waive'
                    ? 'e.g. On leave – travelling'
                    : 'e.g. Missed 2 weeks',
                border: const OutlineInputBorder(),
              ),
            ),
            const Text(
              'The family sees the new amount with this reason in the app and pays that in full. Only the super admin can remove an adjustment.',
              style: AppTextStyles.caption,
            ),
            if (_error != null) ...[
              const SizedBox(height: 12),
              Container(
                padding: const EdgeInsets.all(10),
                decoration: BoxDecoration(
                  color: AppColors.error.withValues(alpha: 0.08),
                  borderRadius: BorderRadius.circular(8),
                ),
                child: Text(_error!,
                    style: AppTextStyles.bodySmall
                        .copyWith(color: AppColors.error)),
              ),
            ],
            const SizedBox(height: 16),
            FilledButton(
              onPressed: _busy ? null : _save,
              style: FilledButton.styleFrom(
                  minimumSize: const Size.fromHeight(48)),
              child: Text(_busy
                  ? 'Saving…'
                  : _mode == 'waive'
                      ? 'Waive this month'
                      : 'Save new amount'),
            ),
          ],
        ),
      ),
    );
  }
}
