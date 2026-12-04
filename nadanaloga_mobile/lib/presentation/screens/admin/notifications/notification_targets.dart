import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../../admin/signups_screen.dart';
import '../../attendance/attendance_today_screen.dart';
import '../../attendance/compensation_screen.dart';
import '../../attendance/makeups_screen.dart';
import '../../holidays/holidays_screen.dart';
import '../../leave/leave_screen.dart';
import '../../student/book_materials_list_screen.dart';
import '../../student/events_list_screen.dart';
import '../../student/grade_exams_list_screen.dart';
import '../../student/household_fees_screen.dart';
import '../../student/notices_list_screen.dart';

/// Opens the screen a notification is about, from its title (older
/// notifications carry no link) and the reader's role. Returns false when
/// there is nowhere better than the list itself.
bool openNotificationTarget(BuildContext context, String title, String role) {
  final t = title.toLowerCase();
  final r = role.trim().toLowerCase();
  bool has(String pattern) => RegExp(pattern).hasMatch(t);

  void push(Widget screen) =>
      Navigator.of(context).push(MaterialPageRoute(builder: (_) => screen));

  if (r == 'admin') {
    if (has(r'sign-up to review|sign up to review')) {
      push(const SignupsScreen());
    } else if (has(r'registration')) {
      context.push('/admin/drilldown/students');
    } else if (has(r'payment awaiting|payment proof|screenshot|proof')) {
      context.push('/admin/fees/payments');
    } else if (has(r'leave')) {
      push(const LeaveScreen(mode: LeaveMode.admin));
    } else if (has(r'make-up|makeup|class cancelled|compensation')) {
      push(const CompensationScreen());
    } else if (has(r'holiday')) {
      push(const HolidaysScreen(manage: true));
    } else if (has(r'demo')) {
      context.push('/admin/demos');
    } else if (has(r'fee|invoice|payment|receipt')) {
      context.push('/admin/fees');
    } else if (has(r'event')) {
      context.push('/admin/events');
    } else if (has(r'notice')) {
      context.push('/admin/notices');
    } else if (has(r'material|order')) {
      context.push('/admin/materials');
    } else if (has(r'exam')) {
      context.push('/admin/exams');
    } else if (has(r'absent|late|attendance|class')) {
      push(const AttendanceTodayScreen(allClasses: true));
    } else {
      return false;
    }
    return true;
  }

  // Families, students and teachers.
  if (has(r'fee|invoice|payment|receipt|proof')) {
    push(const HouseholdFeesScreen());
  } else if (has(r'leave')) {
    push(LeaveScreen(mode: r == 'teacher' ? LeaveMode.teacher : LeaveMode.family));
  } else if (has(r'holiday')) {
    push(const HolidaysScreen());
  } else if (r == 'teacher' && has(r'make-up student|absent|late|today|class note')) {
    push(const AttendanceTodayScreen());
  } else if (has(r'make-up|makeup|class cancelled')) {
    push(const MakeupsScreen());
  } else if (has(r'event')) {
    push(const EventsListScreen());
  } else if (has(r'notice')) {
    push(const NoticesListScreen());
  } else if (has(r'material')) {
    push(const BookMaterialsListScreen());
  } else if (has(r'exam')) {
    push(const GradeExamsListScreen());
  } else if (has(r'absent|late|today|class|batch|enrol|welcome|approved|teacher changed')) {
    // Attendance, classes and batches live on the home screen.
    Navigator.of(context).maybePop();
  } else {
    return false;
  }
  return true;
}
