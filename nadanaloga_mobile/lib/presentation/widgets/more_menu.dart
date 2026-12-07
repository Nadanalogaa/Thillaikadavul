import 'package:flutter/material.dart';

import '../../config/theme/app_colors.dart';
import '../../config/theme/app_text_styles.dart';

/// One row of the More screen.
class MoreItem {
  final IconData icon;
  final String title;
  final String subtitle;
  final VoidCallback onTap;

  /// Something waiting (leave to approve, sign-ups to check): shown as a badge.
  final int badge;

  const MoreItem({
    required this.icon,
    required this.title,
    required this.subtitle,
    required this.onTap,
    this.badge = 0,
  });
}

/// A titled group of rows.
class MoreSection {
  final String title;
  final List<MoreItem> items;
  const MoreSection(this.title, this.items);
}

/// The More tab, the same for admins, teachers and families: who is signed
/// in on top, then the menus in a few clear groups, then Log out. Only the
/// groups and the accent colour change per role.
class MoreMenu extends StatelessWidget {
  final String name;
  final String roleLabel;
  final String? detail;
  final Color accent;
  final List<MoreSection> sections;
  final VoidCallback onLogout;
  final Future<void> Function()? onRefresh;

  const MoreMenu({
    super.key,
    required this.name,
    required this.roleLabel,
    this.detail,
    required this.accent,
    required this.sections,
    required this.onLogout,
    this.onRefresh,
  });

  String get _initials {
    final parts =
        name.trim().split(RegExp(r'\s+')).where((p) => p.isNotEmpty).toList();
    if (parts.isEmpty) return '?';
    if (parts.length == 1) return parts.first[0].toUpperCase();
    return (parts.first[0] + parts.last[0]).toUpperCase();
  }

  @override
  Widget build(BuildContext context) {
    final list = ListView(
      padding: const EdgeInsets.only(bottom: 24),
      children: [
        _header(context),
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              for (final s in sections.where((s) => s.items.isNotEmpty)) ...[
                Padding(
                  padding: const EdgeInsets.fromLTRB(4, 20, 4, 8),
                  child: Text(s.title.toUpperCase(),
                      style: AppTextStyles.caption.copyWith(
                          letterSpacing: 0.8,
                          fontWeight: FontWeight.w600,
                          color: AppColors.textSecondary)),
                ),
                _card([
                  for (var i = 0; i < s.items.length; i++)
                    _row(s.items[i], last: i == s.items.length - 1),
                ]),
              ],
              const SizedBox(height: 20),
              _card([
                _row(
                  MoreItem(
                    icon: Icons.logout,
                    title: 'Log out',
                    subtitle: 'Sign out of this phone',
                    onTap: onLogout,
                  ),
                  last: true,
                  danger: true,
                ),
              ]),
            ],
          ),
        ),
      ],
    );
    return Scaffold(
      backgroundColor: AppColors.background,
      body: onRefresh == null
          ? list
          : RefreshIndicator(onRefresh: onRefresh!, child: list),
    );
  }

  Widget _header(BuildContext context) {
    final top = MediaQuery.of(context).padding.top;
    return Container(
      margin: const EdgeInsets.fromLTRB(0, 0, 0, 4),
      padding: EdgeInsets.fromLTRB(20, top + 20, 20, 22),
      decoration: BoxDecoration(
        gradient: LinearGradient(
          colors: [accent, Color.lerp(accent, Colors.black, 0.25)!],
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
        ),
        borderRadius: const BorderRadius.vertical(bottom: Radius.circular(24)),
      ),
      child: Row(
        children: [
          CircleAvatar(
            radius: 28,
            backgroundColor: Colors.white.withValues(alpha: 0.18),
            child: Text(_initials,
                style: const TextStyle(
                    color: Colors.white,
                    fontSize: 20,
                    fontWeight: FontWeight.w700)),
          ),
          const SizedBox(width: 14),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(name,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(
                        color: Colors.white,
                        fontSize: 18,
                        fontWeight: FontWeight.w700)),
                const SizedBox(height: 6),
                Row(
                  children: [
                    Container(
                      padding: const EdgeInsets.symmetric(
                          horizontal: 10, vertical: 3),
                      decoration: BoxDecoration(
                        color: Colors.white.withValues(alpha: 0.2),
                        borderRadius: BorderRadius.circular(20),
                      ),
                      child: Text(roleLabel,
                          style: const TextStyle(
                              color: Colors.white,
                              fontSize: 12,
                              fontWeight: FontWeight.w600)),
                    ),
                    if (detail != null && detail!.isNotEmpty) ...[
                      const SizedBox(width: 8),
                      Flexible(
                        child: Text(detail!,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(
                                color: Colors.white.withValues(alpha: 0.85),
                                fontSize: 12)),
                      ),
                    ],
                  ],
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _card(List<Widget> children) => Container(
        decoration: BoxDecoration(
          color: AppColors.surface,
          borderRadius: BorderRadius.circular(16),
          boxShadow: [
            BoxShadow(
                color: Colors.black.withValues(alpha: 0.04),
                blurRadius: 10,
                offset: const Offset(0, 2)),
          ],
        ),
        clipBehavior: Clip.antiAlias,
        child: Column(children: children),
      );

  Widget _row(MoreItem item, {required bool last, bool danger = false}) {
    final color = danger ? AppColors.error : accent;
    return Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: item.onTap,
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
          decoration: BoxDecoration(
            border: last
                ? null
                : Border(
                    bottom: BorderSide(
                        color: AppColors.divider.withValues(alpha: 0.6))),
          ),
          child: Row(
            children: [
              Container(
                width: 40,
                height: 40,
                decoration: BoxDecoration(
                  color: color.withValues(alpha: 0.1),
                  borderRadius: BorderRadius.circular(12),
                ),
                child: Icon(item.icon, color: color, size: 21),
              ),
              const SizedBox(width: 14),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(item.title,
                        style: AppTextStyles.labelLarge.copyWith(
                            fontWeight: FontWeight.w600,
                            color: danger
                                ? AppColors.error
                                : AppColors.textPrimary)),
                    const SizedBox(height: 2),
                    Text(item.subtitle,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: AppTextStyles.caption
                            .copyWith(color: AppColors.textSecondary)),
                  ],
                ),
              ),
              if (item.badge > 0)
                Container(
                  margin: const EdgeInsets.only(left: 8),
                  padding:
                      const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                  decoration: BoxDecoration(
                    color: AppColors.warning,
                    borderRadius: BorderRadius.circular(20),
                  ),
                  child: Text('${item.badge}',
                      style: const TextStyle(
                          color: Colors.white,
                          fontSize: 12,
                          fontWeight: FontWeight.w700)),
                ),
              if (!danger)
                const Padding(
                  padding: EdgeInsets.only(left: 6),
                  child: Icon(Icons.chevron_right,
                      color: AppColors.textSecondary, size: 20),
                ),
            ],
          ),
        ),
      ),
    );
  }
}
