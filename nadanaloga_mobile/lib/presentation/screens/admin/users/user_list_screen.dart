import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:go_router/go_router.dart';

import '../../../../config/theme/app_colors.dart';
import '../../../../config/theme/app_text_styles.dart';
import '../../../../di/injection_container.dart';
import '../../../bloc/user_management/user_management_bloc.dart';
import '../../../bloc/user_management/user_management_event.dart';
import '../../../bloc/user_management/user_management_state.dart';
import '../../../widgets/app_message.dart';
import '../../../widgets/empty_state_widget.dart';
import '../../../widgets/user_card.dart';

class UserListScreen extends StatelessWidget {
  const UserListScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return BlocProvider(
      create: (_) => sl<UserManagementBloc>()..add(const LoadUsers()),
      child: const _UserListView(),
    );
  }
}

class _UserListView extends StatefulWidget {
  const _UserListView();

  @override
  State<_UserListView> createState() => _UserListViewState();
}

class _UserListViewState extends State<_UserListView> {
  final _searchController = TextEditingController();
  // Students by default: the register is one login per family, and a parent
  // row next to each child reads as a duplicate. Parents have their own chip.
  String? _selectedRole = 'Student';
  String? _selectedStatus; // null = all, 'active', 'inactive'
  bool _discountOnly = false;

  @override
  void dispose() {
    _searchDebounce?.cancel();
    _searchController.dispose();
    super.dispose();
  }

  Timer? _searchDebounce;

  void _loadUsers() {
    if (!mounted) return;
    context.read<UserManagementBloc>().add(LoadUsers(
          roleFilter: _selectedRole,
          search: _searchController.text.trim().isEmpty
              ? null
              : _searchController.text.trim(),
        ));
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('Users'),
        automaticallyImplyLeading: false,
      ),
      body: Column(
        children: [
          // Search bar
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 8, 16, 4),
            child: TextField(
              controller: _searchController,
              decoration: InputDecoration(
                hintText: 'Search by name, email, or ID...',
                prefixIcon: const Icon(Icons.search),
                suffixIcon: _searchController.text.isNotEmpty
                    ? IconButton(
                        icon: const Icon(Icons.clear),
                        onPressed: () {
                          _searchController.clear();
                          _loadUsers();
                        },
                      )
                    : null,
                border: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(12),
                ),
                contentPadding: const EdgeInsets.symmetric(vertical: 0),
              ),
              // Search while typing (a short pause after the last letter),
              // not only when the keyboard's tick is pressed.
              onChanged: (_) {
                setState(() {});
                _searchDebounce?.cancel();
                _searchDebounce = Timer(
                    const Duration(milliseconds: 350), _loadUsers);
              },
              textInputAction: TextInputAction.search,
              onSubmitted: (_) {
                _searchDebounce?.cancel();
                _loadUsers();
              },
            ),
          ),

          // Filter chips
          SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
            child: Row(
              children: [
                _FilterChip(
                  label: 'All',
                  selected: _selectedRole == null,
                  onSelected: () {
                    setState(() => _selectedRole = null);
                    _loadUsers();
                  },
                ),
                const SizedBox(width: 8),
                _FilterChip(
                  label: 'Students',
                  selected: _selectedRole == 'Student',
                  onSelected: () {
                    setState(() => _selectedRole = 'Student');
                    _loadUsers();
                  },
                ),
                const SizedBox(width: 8),
                _FilterChip(
                  label: 'Teachers',
                  selected: _selectedRole == 'Teacher',
                  onSelected: () {
                    setState(() => _selectedRole = 'Teacher');
                    _loadUsers();
                  },
                ),
                const SizedBox(width: 8),
                _FilterChip(
                  label: 'Parents',
                  selected: _selectedRole == 'Parent',
                  onSelected: () {
                    setState(() => _selectedRole = 'Parent');
                    _loadUsers();
                  },
                ),
                const SizedBox(width: 8),
                _FilterChip(
                  label: 'Admins',
                  selected: _selectedRole == 'Admin',
                  onSelected: () {
                    setState(() => _selectedRole = 'Admin');
                    _loadUsers();
                  },
                ),
                const SizedBox(width: 16),
                Container(width: 1, height: 24, color: AppColors.divider),
                const SizedBox(width: 16),
                _FilterChip(
                  label: 'Any status',
                  selected: _selectedStatus == null,
                  onSelected: () => setState(() => _selectedStatus = null),
                ),
                const SizedBox(width: 8),
                _FilterChip(
                  label: 'Active',
                  selected: _selectedStatus == 'active',
                  onSelected: () => setState(() => _selectedStatus = 'active'),
                ),
                const SizedBox(width: 8),
                _FilterChip(
                  label: 'Inactive',
                  selected: _selectedStatus == 'inactive',
                  onSelected: () => setState(() => _selectedStatus = 'inactive'),
                ),
                const SizedBox(width: 16),
                Container(width: 1, height: 24, color: AppColors.divider),
                const SizedBox(width: 16),
                _FilterChip(
                  label: 'Discounted',
                  selected: _discountOnly,
                  onSelected: () => setState(() => _discountOnly = !_discountOnly),
                ),
              ],
            ),
          ),

          // User list
          Expanded(
            child: BlocConsumer<UserManagementBloc, UserManagementState>(
              listener: (context, state) {
                if (state is UserManagementOperationSuccess) {
                  AppMessage.success(context, state.message);
                } else if (state is UserManagementError) {
                  AppMessage.error(context, state.message);
                }
              },
              builder: (context, state) {
                if (state is UserManagementLoading) {
                  return const Center(child: CircularProgressIndicator());
                }

                if (state is UserManagementLoaded) {
                  var users = state.users;
                  if (_selectedStatus != null) {
                    users = users.where((u) {
                      final s = (u.status ?? 'active').toLowerCase();
                      return _selectedStatus == 'active' ? s == 'active' : s != 'active';
                    }).toList();
                  }
                  if (_discountOnly) {
                    users = users.where((u) => u.hasDiscount).toList();
                  }
                  if (users.isEmpty) {
                    return EmptyStateWidget(
                      icon: Icons.people_outline,
                      title: 'No users found',
                      subtitle: _selectedRole != null
                          ? 'No ${_selectedRole}s found.'
                          : 'No users match your search.',
                    );
                  }

                  return RefreshIndicator(
                    onRefresh: () async => _loadUsers(),
                    child: ListView.builder(
                      padding: const EdgeInsets.symmetric(horizontal: 16),
                      itemCount: users.length,
                      itemBuilder: (context, index) {
                        final user = users[index];
                        return UserCard(
                          user: user,
                          onTap: () async {
                            await context.push('/admin/users/${user.id}');
                            if (mounted) _loadUsers();
                          },
                        );
                      },
                    ),
                  );
                }

                if (state is UserManagementError) {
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
                          onPressed: _loadUsers,
                          child: const Text('Retry'),
                        ),
                      ],
                    ),
                  );
                }

                return const SizedBox.shrink();
              },
            ),
          ),
        ],
      ),
      floatingActionButton: FloatingActionButton(
        onPressed: () async {
          await context.push('/admin/users/add');
          if (mounted) _loadUsers();
        },
        child: const Icon(Icons.person_add),
      ),
    );
  }
}

class _FilterChip extends StatelessWidget {
  final String label;
  final bool selected;
  final VoidCallback onSelected;

  const _FilterChip({
    required this.label,
    required this.selected,
    required this.onSelected,
  });

  @override
  Widget build(BuildContext context) {
    return FilterChip(
      label: Text(label),
      selected: selected,
      onSelected: (_) => onSelected(),
      showCheckmark: false,
    );
  }
}
