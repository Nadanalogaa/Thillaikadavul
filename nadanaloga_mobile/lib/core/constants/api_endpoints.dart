import 'package:flutter/foundation.dart' show kIsWeb;
class ApiEndpoints {
  ApiEndpoints._();

  // Base URL.
  // - Native (Android/iOS): absolute production URL.
  // - Web: the page's own origin (e.g. https://nadanaloga.com or
  //   https://www.nadanaloga.com) via Uri.base, so every request is SAME-ORIGIN
  //   with whatever host served /app. This avoids CORS, sends the session cookie,
  //   and — unlike an empty/relative base — produces an unambiguous absolute URL
  //   that isn't affected by the page's <base href="/app/">. A hardcoded host
  //   would be cross-origin when the page is opened on the other host, and every
  //   call would fail with a "connection error".
  static final String baseUrl =
      kIsWeb ? Uri.base.origin : 'https://www.nadanaloga.com';
  static const String apiPrefix = '/api';

  // Auth
  static const String login = '$apiPrefix/login';
  static const String register = '$apiPrefix/register';
  static const String logout = '$apiPrefix/logout';
  static const String session = '$apiPrefix/session';
  static const String checkEmail = '$apiPrefix/check-email';

  // Users
  static const String users = '$apiPrefix/users';
  static String userById(int id) => '$apiPrefix/users/$id';
  /// A family edits one of its own members (name, DOB, school…; never phone/email).
  static String householdMember(int id) => '$apiPrefix/household/members/$id';
  static const String trashedUsers = '$apiPrefix/users/trashed/all';
  static const String trashDeleteSelected = '$apiPrefix/users/trashed/delete-selected';
  static String restoreUser(int id) => '$apiPrefix/users/$id/restore';
  static String permanentDeleteUser(int id) => '$apiPrefix/users/$id/permanent';
  static String makeAdmin(int id) => '$apiPrefix/users/$id/make-admin';
  static String removeAdmin(int id) => '$apiPrefix/users/$id/remove-admin';
  static const String usersByIds = '$apiPrefix/users/by-ids';
  static String changePassword(int id) => '$apiPrefix/users/$id/change-password';
  static String userChildren(int id) => '$apiPrefix/users/$id/children';
  static const String adminStats = '$apiPrefix/stats/admin';
  static const String adminInsights = '$apiPrefix/admin/insights';
  static const String ownerMe = '$apiPrefix/owner/me';
  static const String ownerOverview = '$apiPrefix/owner/overview';

  // File Uploads
  static const String uploadIcon = '$apiPrefix/upload/icon';

  // Courses
  static const String courses = '$apiPrefix/courses';
  static String courseById(int id) => '$apiPrefix/courses/$id';

  // Batches
  static const String batches = '$apiPrefix/batches';
  static String batchById(int id) => '$apiPrefix/batches/$id';
  static String batchDetails(int id) => '$apiPrefix/batches/$id/details';
  static const String batchTransfer = '$apiPrefix/batches/transfer';

  // Locations (Branches)
  static const String locations = '$apiPrefix/locations';
  static String locationById(int id) => '$apiPrefix/locations/$id';

  // Events
  static const String events = '$apiPrefix/events';
  static String eventById(int id) => '$apiPrefix/events/$id';

  // Notices
  static const String notices = '$apiPrefix/notices';
  static String noticeById(int id) => '$apiPrefix/notices/$id';

  // Notifications
  static String notifications(int userId) => '$apiPrefix/notifications/$userId';
  static String unreadCount(int userId) => '$apiPrefix/notifications/$userId/unread-count';
  static String markRead(int id) => '$apiPrefix/notifications/$id/mark-read';
  static const String createNotifications = '$apiPrefix/notifications';

  // Fee Structures
  static const String feeStructures = '$apiPrefix/fee-structures';
  static String feeStructureById(int id) => '$apiPrefix/fee-structures/$id';

  // Student Discounts
  static const String studentDiscounts = '$apiPrefix/student-discounts';
  static String studentDiscountById(int id) => '$apiPrefix/student-discounts/$id';
  static String calculateDiscount(int studentId) => '$apiPrefix/student-discounts/calculate/$studentId';

  // Invoices
  static const String invoices = '$apiPrefix/invoices';
  static String invoiceById(int id) => '$apiPrefix/invoices/$id';
  static String invoicePaymentProof(int id) => '$apiPrefix/invoices/$id/payment-proof';
  static const String familyFeeSummary = '$apiPrefix/parent/fee-summary';
  // Household students (teacher role excluded) — the "Students Profile" list.
  static const String family = '$apiPrefix/family';
  // Household (one phone number = one household): members + this month's bill.
  static const String household = '$apiPrefix/household';
  static const String instagramReels = '$apiPrefix/instagram/reels';
  static const String banners = '$apiPrefix/banners';
  static const String adminBanners = '$apiPrefix/admin/banners';
  static const String adminPictures = '$apiPrefix/admin/pictures';
  static String adminBannerById(int id) => '$apiPrefix/admin/banners/$id';
  static const String householdFees = '$apiPrefix/household/fees';
  // Home dashboards: next class, attendance, notes, birthdays, what's coming up.
  static const String homeSummary = '$apiPrefix/home/summary';
  static const String teacherSummary = '$apiPrefix/teacher/summary';
  static String report(String type) => '$apiPrefix/reports/$type';
  static String razorpayOrder(int id) => '$apiPrefix/invoices/$id/razorpay-order';
  static const String razorpayVerify = '$apiPrefix/razorpay/verify-payment';

  // Grades (grade-based fees)
  static const String grades = '$apiPrefix/grades';
  static String gradeById(int id) => '$apiPrefix/grades/$id';
  static String userPhoneFamily(int userId) => '$apiPrefix/users/$userId/phone-family';
  static String studentFeeBasis(int studentId, int courseId) =>
      '$apiPrefix/students/$studentId/grades/$courseId/fee-basis';
  static String studentGrades(int studentId) => '$apiPrefix/students/$studentId/grades';
  static String studentGradeByCourse(int studentId, int courseId) =>
      '$apiPrefix/students/$studentId/grades/$courseId';
  static const String invoicePayments = '$apiPrefix/invoice-payments';

  // Fees (roster, cash collection, receipts)
  static const String feesRoster = '$apiPrefix/fees/roster';
  static const String familyDue = '$apiPrefix/fees/family-due';
  static const String collectCash = '$apiPrefix/fees/collect-cash';
  static String receipt(String no) =>
      '$apiPrefix/fees/receipts/${Uri.encodeComponent(no)}';
  static String reverseReceipt(String no) =>
      '$apiPrefix/fees/receipts/${Uri.encodeComponent(no)}/reverse';
  static String invoicePaymentById(int id) => '$apiPrefix/invoice-payments/$id';


  // The version families should be running; public, checked before sign-in.
  static const String appVersion = '$apiPrefix/app-version';

  // Attendance
  static const String attendanceMyClasses = '$apiPrefix/attendance/my-classes';
  static const String attendanceRoster = '$apiPrefix/attendance/roster';
  static const String attendanceMark = '$apiPrefix/attendance/mark';
  static const String attendanceCancel = '$apiPrefix/attendance/cancel';
  // Make-up classes: owed (cancelled) -> scheduled -> done.
  static const String attendanceMakeup = '$apiPrefix/attendance/makeup';
  static const String attendanceReinstate = '$apiPrefix/attendance/reinstate';
  static const String makeups = '$apiPrefix/makeups';
  static String makeupClose(int cancelledSessionId) =>
      '$apiPrefix/makeups/$cancelledSessionId/close';
  static String attendanceForStudent(int studentId) =>
      '$apiPrefix/attendance/student/$studentId';
  // Every class on one day with who came (admin).
  static const String attendanceDay = '$apiPrefix/attendance/day';
  // Student make-ups: one absent student joins another batch's class.
  static const String studentMakeups = '$apiPrefix/student-makeups';
  static const String studentMakeupAbsences = '$apiPrefix/student-makeups/absences';
  static const String studentMakeupOptions = '$apiPrefix/student-makeups/options';
  static const String studentMakeupsOwed = '$apiPrefix/student-makeups/owed';
  static const String studentMakeupsBulk = '$apiPrefix/student-makeups/bulk';
  static String studentMakeup(int id) => '$apiPrefix/student-makeups/$id';
  // Students who registered themselves and wait for an admin to approve.
  static const String adminSignups = '$apiPrefix/admin/signups';
  static String approveUser(int id) => '$apiPrefix/users/$id/approve';
  static String rejectUser(int id) => '$apiPrefix/users/$id/reject';

  // School-wide holidays (no classes).
  static const String holidays = '$apiPrefix/holidays';
  static String holiday(int id) => '$apiPrefix/holidays/$id';

  // Leave requests: a family asks for a child, a teacher for herself; the
  // admin or the student's batch teacher approves or declines.
  static const String leaveRequests = '$apiPrefix/leave-requests';
  static String leaveRequestDecide(int id) => '$apiPrefix/leave-requests/$id/decide';
  static String leaveRequestCancel(int id) => '$apiPrefix/leave-requests/$id/cancel';

  // Demo Bookings
  static const String demoBookings = '$apiPrefix/demo-bookings';
  static const String demoBookingsDeleteSelected = '$apiPrefix/demo-bookings/delete-selected';
  static String demoBookingById(int id) => '$apiPrefix/demo-bookings/$id';
  static String demoBookingWhatsAppSent(int id) =>
      '$apiPrefix/demo-bookings/$id/whatsapp-sent';

  // Book Materials
  static const String bookMaterials = '$apiPrefix/book-materials';
  static String bookMaterialById(int id) => '$apiPrefix/book-materials/$id';

  // Grade Exams
  static const String gradeExams = '$apiPrefix/grade-exams';
  static String gradeExamById(int id) => '$apiPrefix/grade-exams/$id';

  // Salaries
  static const String salaries = '$apiPrefix/salaries';
  static String salaryById(int id) => '$apiPrefix/salaries/$id';
  static String salarySummary(int userId) => '$apiPrefix/salaries/$userId/summary';
  static const String salaryPayments = '$apiPrefix/salary-payments';
  static String salaryPaymentById(int id) => '$apiPrefix/salary-payments/$id';

  // Share Content (notifications)
  static const String shareContent = '$apiPrefix/share-content';

  // FCM Tokens
  static const String fcmTokens = '$apiPrefix/fcm-tokens';

  // Email
  static const String sendEmail = '$apiPrefix/send-email';
  static const String sendRegistrationEmails = '$apiPrefix/send-registration-emails';

  // Contact
  static const String contact = '$apiPrefix/contact';

  // Health
  static const String health = '$apiPrefix/health';

  // Expenses (any admin; delete is super admin only)
  static const String expenses = '$apiPrefix/expenses';
  static const String expensesMeta = '$apiPrefix/expenses/meta';
  static String expenseById(int id) => '$apiPrefix/expenses/$id';

  // Accounts summary (super admin)
  static const String accountsSummary = '$apiPrefix/accounts/summary';

  // Staff admins (super admin)
  static const String staffAdmins = '$apiPrefix/staff-admins';
  static String staffAdminById(int id) => '$apiPrefix/staff-admins/$id';
}
