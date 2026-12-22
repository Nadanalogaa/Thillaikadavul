import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../../../config/theme/app_colors.dart';
import '../../../../config/theme/app_text_styles.dart';
import '../../../../core/utils/fee_format.dart';
import '../../../../data/models/fee_roster_model.dart';

/// Students who keep not paying: unpaid bills in two or more months. Shown at
/// the top of the Fees list; tap to see everyone, tap a student to find them
/// in the list.
class ArrearsCard extends StatelessWidget {
  final FeeArrears arrears;
  final void Function(FeeArrearsStudent student) onPick;
  const ArrearsCard({super.key, required this.arrears, required this.onPick});

  @override
  Widget build(BuildContext context) {
    final list = arrears.students;
    final n = list.length;
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
      child: Material(
        color: AppColors.error.withValues(alpha: 0.07),
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(14),
          side: BorderSide(
              color: AppColors.error.withValues(alpha: 0.5), width: 1.5),
        ),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: () => _showAll(context),
          child: Padding(
            padding: const EdgeInsets.fromLTRB(14, 12, 8, 12),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    const Icon(Icons.warning_amber_rounded,
                        color: AppColors.error, size: 22),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text('Not paid for 2 months or more',
                          style: AppTextStyles.labelLarge.copyWith(
                              color: AppColors.error,
                              fontWeight: FontWeight.w700)),
                    ),
                    const Icon(Icons.chevron_right, color: AppColors.error),
                  ],
                ),
                const SizedBox(height: 2),
                Text(
                  '$n ${n == 1 ? 'student' : 'students'} · ${FeeFormat.rupees(arrears.amount)} · all months together',
                  style: AppTextStyles.bodySmall
                      .copyWith(color: AppColors.textSecondary),
                ),
                const SizedBox(height: 8),
                for (final s in list.take(3)) _line(s),
                if (n > 3)
                  Padding(
                    padding: const EdgeInsets.only(top: 4),
                    child: Text('and ${n - 3} more · tap to see all',
                        style: AppTextStyles.caption
                            .copyWith(color: AppColors.error)),
                  ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _line(FeeArrearsStudent s) => Padding(
        padding: const EdgeInsets.only(top: 4, right: 6),
        child: Row(
          children: [
            _MonthsBadge(s.monthCount),
            const SizedBox(width: 8),
            Expanded(
              child: Text(s.name,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: AppTextStyles.bodyMedium),
            ),
            Text(FeeFormat.rupees(s.amount),
                style: AppTextStyles.labelLarge
                    .copyWith(color: AppColors.error)),
          ],
        ),
      );

  void _showAll(BuildContext context) {
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (sheet) => DraggableScrollableSheet(
        expand: false,
        initialChildSize: 0.75,
        maxChildSize: 0.95,
        builder: (_, controller) => Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text('Not paid for 2 months or more',
                      style: AppTextStyles.h3),
                  const SizedBox(height: 2),
                  Text(
                    '${arrears.students.length} students · ${FeeFormat.rupees(arrears.amount)} · longest unpaid first',
                    style: AppTextStyles.bodySmall
                        .copyWith(color: AppColors.textSecondary),
                  ),
                ],
              ),
            ),
            const Divider(height: 1),
            Expanded(
              child: ListView.separated(
                controller: controller,
                itemCount: arrears.students.length,
                separatorBuilder: (_, __) => const Divider(height: 1),
                itemBuilder: (_, i) {
                  final s = arrears.students[i];
                  final paid = s.lastPaidAt == null
                      ? 'never paid'
                      : 'last paid ${FeeFormat.date(s.lastPaidAt)}';
                  return ListTile(
                    onTap: () {
                      Navigator.of(sheet).pop();
                      onPick(s);
                    },
                    leading: _MonthsBadge(s.monthCount),
                    title: Text(
                      s.inactive ? '${s.name} (left)' : s.name,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                    ),
                    subtitle: Text(
                      [
                        if (s.userId != null) s.userId!,
                        s.monthsShort,
                        paid,
                      ].join(' · '),
                    ),
                    trailing: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text(FeeFormat.rupees(s.amount),
                            style: AppTextStyles.labelLarge
                                .copyWith(color: AppColors.error)),
                        if (s.phone != null)
                          IconButton(
                            tooltip: 'Call',
                            icon: const Icon(Icons.call_outlined, size: 20),
                            onPressed: () =>
                                launchUrl(Uri(scheme: 'tel', path: s.phone)),
                          ),
                      ],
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

class _MonthsBadge extends StatelessWidget {
  final int months;
  const _MonthsBadge(this.months);

  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
        decoration: BoxDecoration(
          color: months >= 3 ? AppColors.error : AppColors.warning,
          borderRadius: BorderRadius.circular(20),
        ),
        child: Text('$months months',
            style: AppTextStyles.caption.copyWith(
                color: Colors.white, fontWeight: FontWeight.w700)),
      );
}
