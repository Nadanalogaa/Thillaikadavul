import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:go_router/go_router.dart';

import '../../../config/theme/app_colors.dart';
import '../../../core/network/api_client.dart';
import '../../../di/injection_container.dart';
import '../../bloc/auth/auth_bloc.dart';
import '../../bloc/auth/auth_event.dart';
import '../../bloc/auth/auth_state.dart';
import '../../widgets/more_menu.dart';
import '../attendance/attendance_today_screen.dart';
import '../attendance/makeups_screen.dart';
import '../holidays/holidays_screen.dart';
import '../leave/leave_screen.dart';
import '../student/events_list_screen.dart';
import '../student/grade_exams_list_screen.dart';
import '../student/notices_list_screen.dart';
import '../student/student_change_password_screen.dart';
import '../student/student_profile_screen.dart';
import 'teacher_dashboard_screen.dart';

/// Teacher home with the same bottom bar as admins and families:
/// Home · Attendance · More.
class TeacherShellScreen extends StatefulWidget {
  const TeacherShellScreen({super.key});

  @override
  State<TeacherShellScreen> createState() => _TeacherShellScreenState();
}

class _TeacherShellScreenState extends State<TeacherShellScreen> {
  int _index = 0;
  int _moreRefresh = 0;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: IndexedStack(
        index: _index,
        children: [
          const TeacherDashboardScreen(),
          const AttendanceTodayScreen(),
          _TeacherMore(refreshToken: _moreRefresh),
        ],
      ),
      bottomNavigationBar: NavigationBar(
        selectedIndex: _index,
        onDestinationSelected: (i) => setState(() {
          if (i == 2 && _index != 2) _moreRefresh++;
          _index = i;
        }),
        destinations: const [
          NavigationDestination(
            icon: Icon(Icons.home_outlined),
            selectedIcon: Icon(Icons.home),
            label: 'Home',
          ),
          NavigationDestination(
            icon: Icon(Icons.fact_check_outlined),
            selectedIcon: Icon(Icons.fact_check),
            label: 'Attendance',
          ),
          NavigationDestination(
            icon: Icon(Icons.more_horiz),
            selectedIcon: Icon(Icons.more_horiz),
            label: 'More',
          ),
        ],
      ),
    );
  }
}

class _TeacherMore extends StatefulWidget {
  final int refreshToken;
  const _TeacherMore({this.refreshToken = 0});

  @override
  State<_TeacherMore> createState() => _TeacherMoreState();
}

class _TeacherMoreState extends State<_TeacherMore> {
  /// Her students' leave she can approve.
  int _leaveWaiting = 0;

  @override
  void initState() {
    super.initState();
    _loadCounts();
  }

  @override
  void didUpdateWidget(covariant _TeacherMore old) {
    super.didUpdateWidget(old);
    if (old.refreshToken != widget.refreshToken) _loadCounts();
  }

  Future<void> _loadCounts() async {
    try {
      final r = await sl<ApiClient>().getLeaveRequests(status: 'pending');
      if (!mounted || r.statusCode != 200 || r.data is! List) return;
      setState(() => _leaveWaiting = (r.data as List)
          .whereType<Map>()
          .where((l) => l['can_decide'] == true)
          .length);
    } catch (_) {/* counts are a nicety */}
  }

  Future<void> _open(Widget screen) async {
    await Navigator.of(context).push(MaterialPageRoute(builder: (_) => screen));
    _loadCounts();
  }

  @override
  Widget build(BuildContext context) {
    final state = context.watch<AuthBloc>().state;
    final user = state is AuthAuthenticated ? state.user : null;
    return MoreMenu(
      name: user?.name ?? 'Teacher',
      roleLabel: 'Teacher',
      detail: user?.userId,
      accent: AppColors.teacherAccent,
      onRefresh: _loadCounts,
      onLogout: () => context.read<AuthBloc>().add(AuthLogoutRequested()),
      sections: [
        MoreSection('Classes', [
          MoreItem(
            icon: Icons.event_busy_outlined,
            title: 'Leave',
            subtitle: 'Your leave, and your students\' to approve',
            badge: _leaveWaiting,
            onTap: () => _open(const LeaveScreen(mode: LeaveMode.teacher)),
          ),
          MoreItem(
            icon: Icons.repeat,
            title: 'Make-up classes',
            subtitle: 'Classes owed and arranged',
            onTap: () => _open(const MakeupsScreen()),
          ),
          MoreItem(
            icon: Icons.beach_access_outlined,
            title: 'Holidays',
            subtitle: 'Days with no classes',
            onTap: () => _open(const HolidaysScreen()),
          ),
        ]),
        MoreSection('Learning & news', [
          MoreItem(
            icon: Icons.notifications_outlined,
            title: 'Notifications',
            subtitle: 'Messages from the academy',
            onTap: () => context.push('/teacher/notifications'),
          ),
          MoreItem(
            icon: Icons.quiz_outlined,
            title: 'Grade exams',
            subtitle: 'Exams and syllabus',
            onTap: () => _open(const GradeExamsListScreen()),
          ),
          MoreItem(
            icon: Icons.campaign_outlined,
            title: 'Notices',
            subtitle: 'Announcements',
            onTap: () => _open(const NoticesListScreen()),
          ),
          MoreItem(
            icon: Icons.event_outlined,
            title: 'Events',
            subtitle: 'Shows and programmes',
            onTap: () => _open(const EventsListScreen()),
          ),
        ]),
        MoreSection('Account', [
          MoreItem(
            icon: Icons.person_outline,
            title: 'My profile',
            subtitle: 'Your account details',
            onTap: () => _open(const StudentProfileScreen()),
          ),
          MoreItem(
            icon: Icons.lock_reset,
            title: 'Change password',
            subtitle: 'Update your password',
            onTap: () {
              final id = user?.id;
              if (id != null) _open(StudentChangePasswordScreen(userId: id));
            },
          ),
        ]),
      ],
    );
  }
}
