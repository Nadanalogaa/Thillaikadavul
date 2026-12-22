import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:go_router/go_router.dart';

import '../../../config/theme/app_colors.dart';
import '../../../di/injection_container.dart';
import '../attendance/attendance_day_screen.dart';
import '../attendance/compensation_screen.dart';
import '../leave/leave_screen.dart';
import 'banners/banners_screen.dart';
import '../../widgets/more_menu.dart';
import '../../../core/network/api_client.dart';
import '../../bloc/auth/auth_event.dart';
import '../holidays/holidays_screen.dart';
import '../../bloc/auth/auth_bloc.dart';
import '../../bloc/auth/auth_state.dart';
import '../../bloc/batch/batch_bloc.dart';
import '../../bloc/batch/batch_event.dart';
import '../../bloc/dashboard/dashboard_bloc.dart';
import '../../bloc/dashboard/dashboard_event.dart';
import '../../bloc/fee/fee_bloc.dart';
import '../../bloc/fee/fee_event.dart';
import 'admin_dashboard_screen.dart';
import 'owner/owner_home_screen.dart';
import 'batches/batch_list_screen.dart';
import 'signups_screen.dart';
import 'fees/fee_management_screen.dart';
import 'users/user_list_screen.dart';

class AdminShellScreen extends StatefulWidget {
  const AdminShellScreen({super.key});

  @override
  State<AdminShellScreen> createState() => _AdminShellScreenState();
}

class _AdminShellScreenState extends State<AdminShellScreen> {
  int _currentIndex = 0;
  // Bumped on opening More so its waiting counts are fresh.
  int _moreRefresh = 0;

  // Owners open on the simple Owner view; "Full admin" switches for this visit.
  bool _isOwner = false;
  bool _ownerMode = true;

  // Create BLoCs once in state so they survive rebuilds
  late final DashboardBloc _dashboardBloc;
  late final BatchBloc _batchBloc;
  late final FeeBloc _feeBloc;

  @override
  void initState() {
    super.initState();
    _dashboardBloc = sl<DashboardBloc>()..add(LoadDashboardStats());
    _batchBloc = sl<BatchBloc>()..add(LoadBatches());
    _feeBloc = sl<FeeBloc>()..add(LoadFeeStructures());
    _checkOwner();
  }

  Future<void> _checkOwner() async {
    try {
      final r = await sl<ApiClient>().getOwnerMe();
      if (mounted &&
          r.statusCode == 200 &&
          r.data is Map &&
          r.data['is_owner'] == true) {
        setState(() => _isOwner = true);
      }
    } catch (_) {/* not an owner */}
  }

  @override
  void dispose() {
    _dashboardBloc.close();
    _batchBloc.close();
    _feeBloc.close();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return MultiBlocProvider(
      providers: [
        BlocProvider<DashboardBloc>.value(value: _dashboardBloc),
        BlocProvider<BatchBloc>.value(value: _batchBloc),
        BlocProvider<FeeBloc>.value(value: _feeBloc),
      ],
      child: BlocBuilder<AuthBloc, AuthState>(
        builder: (context, authState) {
          final user = authState is AuthAuthenticated ? authState.user : null;
          final isSuperAdmin = user?.isSuperAdmin == true;

          if (_isOwner && _ownerMode) {
            return OwnerHomeScreen(
              name: user?.name ?? 'Owner',
              onFullAdmin: () => setState(() => _ownerMode = false),
              onLogout: () =>
                  context.read<AuthBloc>().add(AuthLogoutRequested()),
            );
          }

          return Scaffold(
            body: IndexedStack(
              index: _currentIndex,
              children: [
                const AdminDashboardScreen(),
                const UserListScreen(),
                const BatchListScreen(),
                const FeeManagementScreen(),
                _MoreMenuScreen(
                  isSuperAdmin: isSuperAdmin,
                  name: user?.name ?? 'Admin',
                  detail: user?.userId,
                  refreshToken: _moreRefresh,
                  onOwnerView: _isOwner
                      ? () => setState(() {
                            _ownerMode = true;
                            _currentIndex = 0;
                          })
                      : null,
                ),
              ],
            ),
            bottomNavigationBar: NavigationBar(
              selectedIndex: _currentIndex,
              onDestinationSelected: (index) {
                setState(() {
                  if (index == 4 && _currentIndex != 4) _moreRefresh++;
                  _currentIndex = index;
                });
              },
              destinations: const [
                NavigationDestination(
                  icon: Icon(Icons.dashboard_outlined),
                  selectedIcon: Icon(Icons.dashboard),
                  label: 'Dashboard',
                ),
                NavigationDestination(
                  icon: Icon(Icons.people_outlined),
                  selectedIcon: Icon(Icons.people),
                  label: 'Users',
                ),
                NavigationDestination(
                  icon: Icon(Icons.group_work_outlined),
                  selectedIcon: Icon(Icons.group_work),
                  label: 'Batches',
                ),
                NavigationDestination(
                  icon: Icon(Icons.payments_outlined),
                  selectedIcon: Icon(Icons.payments),
                  label: 'Fees',
                ),
                NavigationDestination(
                  icon: Icon(Icons.more_horiz),
                  selectedIcon: Icon(Icons.more_horiz),
                  label: 'More',
                ),
              ],
            ),
          );
        },
      ),
    );
  }
}

/// Admin → More: every admin menu in a few groups. Leave requests and
/// sign-ups are for every admin and show how many are waiting.
class _MoreMenuScreen extends StatefulWidget {
  final bool isSuperAdmin;
  final String name;
  final String? detail;
  final int refreshToken;

  /// Owners only: back to the Owner view.
  final VoidCallback? onOwnerView;

  const _MoreMenuScreen({
    this.onOwnerView,
    required this.isSuperAdmin,
    required this.name,
    this.detail,
    this.refreshToken = 0,
  });

  @override
  State<_MoreMenuScreen> createState() => _MoreMenuScreenState();
}

class _MoreMenuScreenState extends State<_MoreMenuScreen> {
  int _leaveWaiting = 0;
  int _signupsWaiting = 0;

  @override
  void initState() {
    super.initState();
    _loadCounts();
  }

  @override
  void didUpdateWidget(covariant _MoreMenuScreen old) {
    super.didUpdateWidget(old);
    if (old.refreshToken != widget.refreshToken) _loadCounts();
  }

  Future<void> _loadCounts() async {
    final api = sl<ApiClient>();
    try {
      final results = await Future.wait([
        api.getLeaveRequests(status: 'pending'),
        api.getSignups(),
      ]);
      if (!mounted) return;
      int count(r) =>
          (r.statusCode == 200 && r.data is List) ? (r.data as List).length : 0;
      setState(() {
        _leaveWaiting = count(results[0]);
        _signupsWaiting = count(results[1]);
      });
    } catch (_) {/* counts are a nicety */}
  }

  Future<void> _open(Widget screen) async {
    await Navigator.of(context).push(MaterialPageRoute(builder: (_) => screen));
    _loadCounts();
  }

  @override
  Widget build(BuildContext context) {
    final superAdmin = widget.isSuperAdmin;
    return MoreMenu(
      name: widget.name,
      roleLabel: superAdmin ? 'Super admin' : 'Admin',
      detail: widget.detail,
      accent: AppColors.primary,
      onRefresh: _loadCounts,
      onLogout: () => context.read<AuthBloc>().add(AuthLogoutRequested()),
      sections: [
        if (widget.onOwnerView != null)
          MoreSection('Owner', [
            MoreItem(
              icon: Icons.speed,
              title: 'Owner view',
              subtitle: 'Money, students and teachers at a glance',
              onTap: widget.onOwnerView!,
            ),
          ]),
        MoreSection('Needs your OK', [
          MoreItem(
            icon: Icons.event_busy_outlined,
            title: 'Leave requests',
            subtitle: 'Student and teacher leave to approve',
            badge: _leaveWaiting,
            onTap: () => _open(const LeaveScreen(mode: LeaveMode.admin)),
          ),
          MoreItem(
            icon: Icons.how_to_reg_outlined,
            title: 'Sign-ups',
            subtitle: 'New families waiting for approval',
            badge: _signupsWaiting,
            onTap: () => _open(const SignupsScreen()),
          ),
          MoreItem(
            icon: Icons.calendar_today_outlined,
            title: 'Demo bookings',
            subtitle: 'Free demo class enquiries',
            onTap: () => context.push('/admin/demos'),
          ),
        ]),
        MoreSection('Classes', [
          MoreItem(
            icon: Icons.fact_check_outlined,
            title: 'Attendance by day',
            subtitle: 'Who came, class by class',
            onTap: () => _open(const AttendanceDayScreen()),
          ),
          MoreItem(
            icon: Icons.repeat,
            title: 'Compensation',
            subtitle: 'Make-ups for students and batches',
            onTap: () => _open(const CompensationScreen()),
          ),
          MoreItem(
            icon: Icons.beach_access_outlined,
            title: 'Holidays',
            subtitle: 'Days with no classes',
            onTap: () => _open(const HolidaysScreen(manage: true)),
          ),
          MoreItem(
            icon: Icons.menu_book_outlined,
            title: 'Courses',
            subtitle: 'Add or edit courses',
            onTap: () => context.push('/admin/courses'),
          ),
          MoreItem(
            icon: Icons.location_on_outlined,
            title: 'Locations',
            subtitle: 'Branches',
            onTap: () => context.push('/admin/locations'),
          ),
        ]),
        MoreSection('Money', [
          MoreItem(
            icon: Icons.assessment_outlined,
            title: 'Reports',
            subtitle: 'Collections, dues and rosters',
            onTap: () => context.push('/admin/reports'),
          ),
          MoreItem(
            icon: Icons.grade_outlined,
            title: 'Grades & fees',
            subtitle: 'Monthly fee for each grade',
            onTap: () => context.push('/admin/grades'),
          ),
          MoreItem(
            icon: Icons.receipt_long_outlined,
            title: 'Expenses',
            subtitle: 'Spending',
            onTap: () => context.push('/admin/expenses'),
          ),
          if (superAdmin) ...[
            MoreItem(
              icon: Icons.account_balance_outlined,
              title: 'Accounts',
              subtitle: 'Profit and loss',
              onTap: () => context.push('/admin/accounts'),
            ),
            MoreItem(
              icon: Icons.account_balance_wallet_outlined,
              title: 'Salary',
              subtitle: 'Staff payments',
              onTap: () => context.push('/admin/salary'),
            ),
          ],
        ]),
        MoreSection('Learning & news', [
          MoreItem(
            icon: Icons.quiz_outlined,
            title: 'Grade exams',
            subtitle: 'Exams and results',
            onTap: () => context.push('/admin/exams'),
          ),
          MoreItem(
            icon: Icons.auto_stories_outlined,
            title: 'Book materials',
            subtitle: 'Study materials',
            onTap: () => context.push('/admin/materials'),
          ),
          MoreItem(
            icon: Icons.event_outlined,
            title: 'Events',
            subtitle: 'Shows and programmes',
            onTap: () => context.push('/admin/events'),
          ),
          MoreItem(
            icon: Icons.campaign_outlined,
            title: 'Notices',
            subtitle: 'Announcements to families',
            onTap: () => context.push('/admin/notices'),
          ),
          MoreItem(
            icon: Icons.photo_size_select_actual_outlined,
            title: 'Banners',
            subtitle: 'Picture announcements on the app home',
            onTap: () => _open(const BannersScreen()),
          ),
        ]),
        MoreSection('Settings', [
          if (superAdmin)
            MoreItem(
              icon: Icons.admin_panel_settings_outlined,
              title: 'Staff admins',
              subtitle: 'Who can sign in as admin',
              onTap: () => context.push('/admin/staff-admins'),
            ),
          MoreItem(
            icon: Icons.delete_outline,
            title: 'Trash',
            subtitle: 'Deleted users',
            onTap: () => context.push('/admin/trash'),
          ),
          MoreItem(
            icon: Icons.settings_outlined,
            title: 'App settings',
            subtitle: 'Notifications and more',
            onTap: () => context.push('/admin/settings'),
          ),
        ]),
      ],
    );
  }
}
