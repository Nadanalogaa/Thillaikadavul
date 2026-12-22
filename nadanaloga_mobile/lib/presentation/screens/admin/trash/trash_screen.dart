import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';

import '../../../../config/theme/app_colors.dart';
import '../../../../config/theme/app_text_styles.dart';
import '../../../bloc/trash/trash_bloc.dart';
import '../../../bloc/trash/trash_event.dart';
import '../../../bloc/trash/trash_state.dart';
import '../../../widgets/app_message.dart';
import '../../../widgets/confirm_dialog.dart';
import '../../../widgets/empty_state_widget.dart';
import '../../../../core/utils/admin_role.dart';
import '../../../../core/network/api_client.dart';
import '../../../../di/injection_container.dart';

class TrashScreen extends StatefulWidget {
  const TrashScreen({super.key});

  @override
  State<TrashScreen> createState() => _TrashScreenState();
}

class _TrashScreenState extends State<TrashScreen> {
  /// Ids ticked for "Delete selected" (super admin).
  final Set<int> _selected = {};

  Future<void> _deleteSelected(BuildContext context) async {
    final ids = _selected.toList();
    final n = ids.length;
    if (n == 0) return;
    if (!await AppMessage.confirm(context,
        title: 'Delete $n selected permanently?',
        message:
            'The $n ticked record${n == 1 ? '' : 's'} will be permanently deleted, with their bills and attendance. This CANNOT be undone. Anyone with a payment on record is kept, so money already collected stays in your accounts.',
        confirmLabel: 'Delete $n permanently',
        danger: true)) {
      return;
    }
    if (!context.mounted) return;
    final bloc = context.read<TrashBloc>();
    try {
      final r = await sl<ApiClient>().deleteSelectedFromTrash(ids);
      final d = r.data is Map ? r.data as Map : const {};
      final kept = (d['kept_with_payments'] ?? 0) as num;
      if (context.mounted) {
        AppMessage.success(
            context,
            '${d['deleted'] ?? 0} deleted permanently.'
            '${kept > 0 ? ' $kept kept because they have payments on record.' : ''}');
      }
    } catch (_) {
      if (context.mounted) {
        AppMessage.error(context, 'Could not delete the selected records.');
      }
    }
    if (mounted) setState(_selected.clear);
    bloc.add(LoadTrashedUsers());
  }

  Future<void> _deleteAll(BuildContext context, int n) async {
    if (!await AppMessage.confirm(context,
        title: 'Delete all $n permanently?',
        message:
            'Everything in the trash ($n) will be permanently deleted, with their bills and attendance. This CANNOT be undone. Anyone with a payment on record is kept, so money already collected stays in your accounts.',
        confirmLabel: 'Delete all permanently',
        danger: true)) {
      return;
    }
    if (!context.mounted) return;
    final bloc = context.read<TrashBloc>();
    try {
      final r = await sl<ApiClient>().emptyTrash();
      final d = r.data is Map ? r.data as Map : const {};
      final kept = (d['kept_with_payments'] ?? 0) as num;
      if (context.mounted) {
        AppMessage.success(
            context,
            '${d['deleted'] ?? 0} deleted permanently.'
            '${kept > 0 ? ' $kept kept because they have payments on record.' : ''}');
      }
    } catch (_) {
      if (context.mounted) {
        AppMessage.error(context, 'Could not empty the trash.');
      }
    }
    bloc.add(LoadTrashedUsers());
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('Trash'),
        actions: [
          if (isSuperAdminOf(context))
            BlocBuilder<TrashBloc, TrashState>(
              builder: (context, state) {
                final n = state is TrashedUsersLoaded ? state.users.length : 0;
                if (n == 0) return const SizedBox.shrink();
                if (_selected.isNotEmpty) {
                  return Row(mainAxisSize: MainAxisSize.min, children: [
                    IconButton(
                      tooltip: 'Clear selection',
                      icon: const Icon(Icons.close),
                      onPressed: () => setState(_selected.clear),
                    ),
                    TextButton.icon(
                      onPressed: () => _deleteSelected(context),
                      icon: const Icon(Icons.delete_forever,
                          color: AppColors.error),
                      label: Text('Delete ${_selected.length}',
                          style: const TextStyle(color: AppColors.error)),
                    ),
                  ]);
                }
                return TextButton.icon(
                  onPressed: () => _deleteAll(context, n),
                  icon: const Icon(Icons.delete_forever, color: AppColors.error),
                  label: const Text('Delete all',
                      style: TextStyle(color: AppColors.error)),
                );
              },
            ),
        ],
      ),
      body: BlocConsumer<TrashBloc, TrashState>(
        listener: (context, state) {
          if (state is TrashOperationSuccess) {
            AppMessage.success(context, state.message);
            context.read<TrashBloc>().add(LoadTrashedUsers());
          } else if (state is TrashError) {
            AppMessage.error(context, state.message);
          }
        },
        builder: (context, state) {
          if (state is TrashLoading) {
            return const Center(child: CircularProgressIndicator());
          }

          if (state is TrashedUsersLoaded) {
            if (state.users.isEmpty) {
              return EmptyStateWidget(
                icon: Icons.delete_outline,
                title: 'Trash is empty',
                subtitle: 'No deleted users.',
              );
            }

            return RefreshIndicator(
              onRefresh: () async {
                context.read<TrashBloc>().add(LoadTrashedUsers());
              },
              child: ListView.builder(
                padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
                itemCount: state.users.length,
                itemBuilder: (context, index) {
                  final user = state.users[index];
                  final initial = user.name.isNotEmpty
                      ? user.name[0].toUpperCase()
                      : '?';

                  return Card(
                    margin: const EdgeInsets.only(bottom: 8),
                    color: _selected.contains(user.id)
                        ? AppColors.error.withValues(alpha: 0.06)
                        : null,
                    child: ListTile(
                      onLongPress: isSuperAdminOf(context)
                          ? () => setState(() {
                                if (!_selected.remove(user.id)) {
                                  _selected.add(user.id);
                                }
                              })
                          : null,
                      leading: isSuperAdminOf(context)
                          ? Checkbox(
                              value: _selected.contains(user.id),
                              onChanged: (_) => setState(() {
                                if (!_selected.remove(user.id)) {
                                  _selected.add(user.id);
                                }
                              }),
                            )
                          : CircleAvatar(
                        backgroundColor: Colors.grey[300],
                        child: Text(
                          initial,
                          style: AppTextStyles.labelLarge.copyWith(
                            color: Colors.grey[700],
                          ),
                        ),
                      ),
                      title: Text(
                        user.name,
                        style: AppTextStyles.labelLarge,
                      ),
                      subtitle: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          const SizedBox(height: 4),
                          Text(
                            user.shownEmail,
                            style: AppTextStyles.bodyMedium.copyWith(
                              color: AppColors.textSecondary,
                            ),
                          ),
                          const SizedBox(height: 4),
                          Chip(
                            label: Text(
                              user.role,
                              style: AppTextStyles.caption.copyWith(
                                color: AppColors.textOnPrimary,
                              ),
                            ),
                            backgroundColor: AppColors.primary,
                            padding: EdgeInsets.zero,
                            materialTapTargetSize:
                                MaterialTapTargetSize.shrinkWrap,
                            visualDensity: VisualDensity.compact,
                          ),
                          if (user.updatedAt != null) ...[
                            const SizedBox(height: 4),
                            Text(
                              'Deleted: ${_formatDate(user.updatedAt!)}',
                              style: AppTextStyles.caption,
                            ),
                          ],
                        ],
                      ),
                      trailing: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          IconButton(
                            icon: const Icon(Icons.restore),
                            color: AppColors.success,
                            tooltip: 'Restore',
                            onPressed: () async {
                              if (!await AppMessage.confirm(context,
                                  title: 'Restore ${user.name}?',
                                  message:
                                      '${user.name} will be moved out of Trash.',
                                  confirmLabel: 'Restore')) {
                                return;
                              }
                              if (!context.mounted) return;
                              context
                                  .read<TrashBloc>()
                                  .add(RestoreUser(user.id));
                            },
                          ),
                          if (isSuperAdminOf(context))
                          IconButton(
                            icon: const Icon(Icons.delete_forever),
                            color: AppColors.error,
                            tooltip: 'Permanently Delete',
                            onPressed: () async {
                              final confirmed = await ConfirmDialog.show(
                                context,
                                title: 'Permanently Delete?',
                                message: 'This cannot be undone.',
                                confirmLabel: 'Delete',
                                confirmColor: AppColors.error,
                              );
                              if (confirmed == true && context.mounted) {
                                context
                                    .read<TrashBloc>()
                                    .add(PermanentDeleteUser(user.id));
                              }
                            },
                          ),
                        ],
                      ),
                      isThreeLine: true,
                    ),
                  );
                },
              ),
            );
          }

          if (state is TrashError) {
            return Center(
              child: Column(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  const Icon(Icons.error_outline,
                      size: 48, color: AppColors.error),
                  const SizedBox(height: 16),
                  Text(state.message, style: AppTextStyles.bodyMedium),
                  const SizedBox(height: 16),
                  FilledButton(
                    onPressed: () {
                      context.read<TrashBloc>().add(LoadTrashedUsers());
                    },
                    child: const Text('Retry'),
                  ),
                ],
              ),
            );
          }

          return const SizedBox.shrink();
        },
      ),
    );
  }

  String _formatDate(String dateStr) {
    try {
      final date = DateTime.parse(dateStr);
      return '${date.day}/${date.month}/${date.year}';
    } catch (_) {
      return dateStr;
    }
  }
}
