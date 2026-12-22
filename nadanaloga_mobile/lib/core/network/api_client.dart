import 'dart:typed_data';

import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:dio/dio.dart';
import 'package:dio_cookie_manager/dio_cookie_manager.dart';
import 'package:cookie_jar/cookie_jar.dart';
import 'package:path_provider/path_provider.dart';

import '../constants/api_endpoints.dart';
import 'api_interceptors.dart';

class ApiClient {
  late final Dio _dio;
  late final CookieJar _cookieJar;

  /// Called once when the server stops accepting this session, so the app can
  /// sign the user out and show the login screen. Without it an expired
  /// session left every screen empty, with nothing explaining why.
  void Function()? onSessionExpired;
  bool _handlingExpiry = false;

  /// Signing in and registering answer 401 for a wrong password, which must
  /// stay on the form rather than bouncing the user to the login screen.
  static const _authPaths = {
    '/api/login',
    '/api/logout',
    '/api/register',
    '/api/check-email',
    '/api/forgot-password',
    '/api/reset-password',
    '/api/auth/me',
  };

  Interceptor get _sessionExpiryInterceptor => InterceptorsWrapper(
        onResponse: (response, handler) {
          if (response.statusCode == 401) {
            final path = Uri.tryParse(response.requestOptions.path)?.path ??
                response.requestOptions.path;
            if (!_authPaths.contains(path) && !_handlingExpiry) {
              _handlingExpiry = true;
              clearCookies().whenComplete(() {
                onSessionExpired?.call();
                _handlingExpiry = false;
              });
            }
          }
          handler.next(response);
        },
      );
  bool _initialized = false;

  Dio get dio => _dio;
  CookieJar get cookieJar => _cookieJar;

  ApiClient() {
    _dio = Dio(
      BaseOptions(
        baseUrl: ApiEndpoints.baseUrl,
        connectTimeout: const Duration(seconds: 15),
        receiveTimeout: const Duration(seconds: 15),
        sendTimeout: const Duration(seconds: 15),
        headers: {
          // Lets the server count app sign-ins (Android vs the iPhone web app).
          'X-Nadanaloga-Client': kIsWeb ? 'app-web' : 'app',
          'Content-Type': 'application/json',
          'Accept': 'application/json',
        },
        validateStatus: (status) => status != null && status < 600,
      ),
    );
  }

  Future<void> init() async {
    if (_initialized) return;

    if (kIsWeb) {
      // On web the browser manages same-origin session cookies automatically,
      // and path_provider (file storage) isn't available. Use an in-memory jar
      // and skip the manual cookie interceptor — browsers forbid setting the
      // Cookie header from JS, so it's redundant and would otherwise crash init.
      _cookieJar = CookieJar();
      _dio.interceptors.addAll([
        LoggingInterceptor(),
        _sessionExpiryInterceptor,
      ]);
    } else {
      // Native: persist the session cookie across app restarts.
      final dir = await getApplicationDocumentsDirectory();
      _cookieJar = PersistCookieJar(
        storage: FileStorage('${dir.path}/.cookies/'),
      );
      _dio.interceptors.addAll([
        CookieManager(_cookieJar),
        LoggingInterceptor(),
        _sessionExpiryInterceptor,
      ]);
    }

    _initialized = true;
  }

  /// Clear all cookies (used on logout)
  Future<void> clearCookies() async {
    await _cookieJar.deleteAll();
  }

  // --- Auth API ---

  Future<Response> login({
    required String identifier,
    required String password,
  }) {
    // Send both 'identifier' and 'email' for backward compatibility
    // New server uses 'identifier', old server uses 'email'
    return _dio.post(ApiEndpoints.login, data: {
      'identifier': identifier,
      'email': identifier,
      'password': password,
    });
  }

  Future<Response> register(Map<String, dynamic> userData) {
    // A refusal (e.g. the phone number already has an account) carries a
    // message the screen must show, so no exception on 4xx.
    return _dio.post(ApiEndpoints.register, data: userData,
        options: Options(validateStatus: (_) => true));
  }

  Future<Response> forgotPassword(String identifier) {
    return _dio.post('/api/forgot-password', data: {'identifier': identifier});
  }

  Future<Response> setPassword(String newPassword) {
    return _dio.post('/api/set-password', data: {'new_password': newPassword});
  }

  Future<Response> resetPassword({
    required String identifier,
    required String otp,
    required String password,
  }) {
    return _dio.post('/api/reset-password',
        data: {'identifier': identifier, 'otp': otp, 'password': password});
  }

  Future<Response> logout() {
    return _dio.post(ApiEndpoints.logout);
  }

  Future<Response> checkSession() {
    return _dio.get(ApiEndpoints.session);
  }

  Future<Response> checkEmail(String email) {
    return _dio.post(ApiEndpoints.checkEmail, data: {'email': email});
  }

  // --- Users API ---

  Future<Response> getUsers({String? role, String? courseExpertise, String? search}) {
    final queryParams = <String, dynamic>{};
    if (role != null) queryParams['role'] = role;
    if (courseExpertise != null) queryParams['course_expertise'] = courseExpertise;
    if (search != null && search.isNotEmpty) queryParams['search'] = search;
    return _dio.get(ApiEndpoints.users, queryParameters: queryParams);
  }

  Future<Response> getUserById(int id) {
    return _dio.get(ApiEndpoints.userById(id));
  }

  Future<Response> updateUser(int id, Map<String, dynamic> data) {
    return _dio.put(ApiEndpoints.userById(id), data: data);
  }

  /// A family reads one of its own members (with the family email).
  Future<Response> getHouseholdMember(int id) {
    return _dio.get(ApiEndpoints.householdMember(id),
        options: Options(validateStatus: (_) => true));
  }

  /// A family updates one of its own members' details.
  Future<Response> updateHouseholdMember(int id, Map<String, dynamic> data) {
    return _dio.put(ApiEndpoints.householdMember(id), data: data,
        options: Options(validateStatus: (_) => true));
  }

  Future<Response> deleteUser(int id) {
    return _dio.delete(ApiEndpoints.userById(id));
  }

  /// Super admin: permanently delete the ticked records in the trash.
  Future<Response> deleteSelectedFromTrash(List<int> ids) {
    return _dio.post(ApiEndpoints.trashDeleteSelected, data: {'ids': ids});
  }

  /// Super admin: empty the trash (people with payments on record are kept).
  Future<Response> emptyTrash() {
    return _dio.delete(ApiEndpoints.trashedUsers);
  }

  Future<Response> getTrashedUsers() {
    return _dio.get(ApiEndpoints.trashedUsers);
  }

  Future<Response> restoreUser(int id) {
    return _dio.post(ApiEndpoints.restoreUser(id));
  }

  Future<Response> permanentDeleteUser(int id) {
    return _dio.delete(ApiEndpoints.permanentDeleteUser(id));
  }

  Future<Response> changePassword(int id, {
    required String currentPassword,
    required String newPassword,
  }) {
    return _dio.put(ApiEndpoints.changePassword(id), data: {
      'current_password': currentPassword,
      'new_password': newPassword,
    });
  }

  Future<Response> getUsersByIds(List<int> ids) {
    return _dio.post(ApiEndpoints.usersByIds, data: {'ids': ids});
  }

  /// Create a child profile linked to a primary account (no separate login).
  Future<Response> addChild(int parentId, Map<String, dynamic> data) {
    return _dio.post(ApiEndpoints.userChildren(parentId), data: data);
  }

  /// List the child profiles linked to a primary account.
  Future<Response> getChildren(int parentId) {
    return _dio.get(ApiEndpoints.userChildren(parentId));
  }

  // --- Grades (grade-based fees) ---
  Future<Response> getGrades({int? courseId}) {
    return _dio.get(ApiEndpoints.grades,
        queryParameters: courseId != null ? {'course_id': courseId} : null);
  }

  Future<Response> createGrade(Map<String, dynamic> data) {
    return _dio.post(ApiEndpoints.grades, data: data);
  }

  Future<Response> updateGrade(int id, Map<String, dynamic> data) {
    return _dio.put(ApiEndpoints.gradeById(id), data: data);
  }

  Future<Response> deleteGrade(int id) {
    return _dio.delete(ApiEndpoints.gradeById(id));
  }

  /// People who already have this phone number (another family).
  Future<Response> getPhoneFamily(int userId, String phone) {
    return _dio.get(ApiEndpoints.userPhoneFamily(userId),
        queryParameters: {'phone': phone});
  }

  /// Bill this student's course by their grade instead of the batch's fixed
  /// fee (or back to the batch fee).
  Future<Response> setStudentFeeBasis(
      int studentId, int courseId, bool useGradeFee) {
    return _dio.put(ApiEndpoints.studentFeeBasis(studentId, courseId),
        data: {'use_grade_fee': useGradeFee});
  }

  Future<Response> getStudentGrades(int studentId) {
    return _dio.get(ApiEndpoints.studentGrades(studentId));
  }

  /// Combined family fee summary (total unpaid + per-student split).
  Future<Response> getFamilyFeeSummary() {
    return _dio.get(ApiEndpoints.familyFeeSummary);
  }

  /// Household STUDENTS (teacher role excluded) — the "Students Profile" list.
  Future<Response> getFamily() {
    return _dio.get(ApiEndpoints.family);
  }

  /// Household home: every member under this phone (students + teacher role).
  Future<Response> getHousehold() {
    return _dio.get(ApiEndpoints.household);
  }

  /// The academy's latest Instagram reels (public; the server caches them).
  Future<Response> getInstagramReels() {
    return _dio.get(ApiEndpoints.instagramReels);
  }

  // --- Banners ---

  /// The banners this login should see on its home screen.
  Future<Response> getBanners() => _dio.get(ApiEndpoints.banners);

  /// Every banner, for Admin → Banners.
  Future<Response> getAdminBanners() => _dio.get(ApiEndpoints.adminBanners);

  /// Create ([id] null) or change a banner. The picture is required for a new
  /// one and optional when editing. Only the given [fields] are changed.
  Future<Response> saveBanner({
    int? id,
    required Map<String, dynamic> fields,
    Uint8List? imageBytes,
    String? imageFilename,
  }) {
    final form = FormData.fromMap({
      ...fields.map((k, v) => MapEntry(k, v is String ? v : '$v')),
      if (imageBytes != null)
        'image': MultipartFile.fromBytes(imageBytes,
            filename: imageFilename ?? 'banner.jpg'),
    });
    return id == null
        ? _dio.post(ApiEndpoints.adminBanners, data: form)
        : _dio.put(ApiEndpoints.adminBannerById(id), data: form);
  }

  /// Upload a picture for a notice or an event; the reply has its `url`.
  Future<Response> uploadPicture(Uint8List bytes, String filename) {
    final form = FormData.fromMap({
      'image': MultipartFile.fromBytes(bytes, filename: filename),
    });
    return _dio.post(ApiEndpoints.adminPictures, data: form);
  }

  Future<Response> deleteBanner(int id) =>
      _dio.delete(ApiEndpoints.adminBannerById(id));

  /// This month's household bill + per-student invoices for drilldown.
  Future<Response> getHouseholdFees() {
    return _dio.get(ApiEndpoints.householdFees);
  }

  /// Family home: each child's next class, week, attendance, last class note,
  /// birthday; plus upcoming exams, events, notices and new materials.
  Future<Response> getHomeSummary() {
    return _dio.get(ApiEndpoints.homeSummary);
  }

  /// Teacher home: today's classes with marking state, classes left to mark,
  /// students missing classes, birthdays, batches, exams and events.
  Future<Response> getTeacherSummary() {
    return _dio.get(ApiEndpoints.teacherSummary);
  }

  /// Fetch a report as JSON ({rows, count, total?}).
  Future<Response> getReport(String type, {Map<String, dynamic>? query}) {
    return _dio.get(ApiEndpoints.report(type), queryParameters: query);
  }

  /// Fetch a report as raw CSV text (for sharing/download).
  Future<Response> getReportCsv(String type, {Map<String, dynamic>? query}) {
    return _dio.get(
      ApiEndpoints.report(type),
      queryParameters: {...?query, 'format': 'csv'},
      options: Options(responseType: ResponseType.plain),
    );
  }

  Future<Response> assignStudentGrade(int studentId, int courseId, int gradeId) {
    return _dio.post(ApiEndpoints.studentGrades(studentId),
        data: {'course_id': courseId, 'grade_id': gradeId});
  }

  Future<Response> removeStudentGrade(int studentId, int courseId) {
    return _dio.delete(ApiEndpoints.studentGradeByCourse(studentId, courseId));
  }

  /// Create a Razorpay order for an invoice (returns order_id, key_id, amount…).
  Future<Response> createRazorpayOrder(int invoiceId) {
    return _dio.post(ApiEndpoints.razorpayOrder(invoiceId));
  }

  /// Verify a Razorpay checkout result so the invoice is marked paid.
  Future<Response> verifyRazorpayPayment({
    required String orderId,
    required String paymentId,
    required String signature,
    required int invoiceId,
  }) {
    return _dio.post(ApiEndpoints.razorpayVerify, data: {
      'razorpay_order_id': orderId,
      'razorpay_payment_id': paymentId,
      'razorpay_signature': signature,
      'invoice_id': invoiceId,
    });
  }

  Future<Response> makeAdmin(int id) {
    return _dio.put(ApiEndpoints.makeAdmin(id));
  }

  Future<Response> removeAdmin(int id) {
    return _dio.put(ApiEndpoints.removeAdmin(id));
  }

  Future<Response> getAdminStats() {
    return _dio.get(ApiEndpoints.adminStats);
  }

  /// "Needs attention" lists for the admin dashboard: low attendance over the
  /// last [days] days (below [threshold]%), unpaid fees, students not in a batch.
  Future<Response> getAdminInsights({int days = 30, int threshold = 75}) {
    return _dio.get(ApiEndpoints.adminInsights,
        queryParameters: {'days': days, 'threshold': threshold});
  }

  /// Whether this admin is one of the academy's owners (opens on Owner view).
  Future<Response> getOwnerMe() {
    return _dio.get(ApiEndpoints.ownerMe,
        options: Options(validateStatus: (_) => true));
  }

  /// Owner view: twelve months of money and students, teachers, courses, dues.
  Future<Response> getOwnerOverview() {
    return _dio.get(ApiEndpoints.ownerOverview,
        options: Options(validateStatus: (_) => true));
  }

  // --- File Upload API ---

  /// Upload an icon file (SVG, PNG, JPG)
  Future<Response> uploadIcon(Uint8List bytes, String filename) async {
    final formData = FormData.fromMap({
      'icon': MultipartFile.fromBytes(
        bytes,
        filename: filename,
      ),
    });
    return _dio.post(
      ApiEndpoints.uploadIcon,
      data: formData,
      options: Options(
        contentType: 'multipart/form-data',
      ),
    );
  }

  /// Delete an uploaded icon
  Future<Response> deleteIcon(String filename) {
    return _dio.delete('${ApiEndpoints.uploadIcon}/$filename');
  }

  // --- Courses API ---

  Future<Response> getCourses() {
    return _dio.get(ApiEndpoints.courses);
  }

  Future<Response> createCourse(Map<String, dynamic> data) {
    return _dio.post(ApiEndpoints.courses, data: data);
  }

  Future<Response> updateCourse(int id, Map<String, dynamic> data) {
    return _dio.put(ApiEndpoints.courseById(id), data: data);
  }

  Future<Response> deleteCourse(int id) {
    return _dio.delete(ApiEndpoints.courseById(id));
  }

  // --- Batches API ---

  Future<Response> getBatches() {
    return _dio.get(ApiEndpoints.batches);
  }

  Future<Response> createBatch(Map<String, dynamic> data) {
    return _dio.post(ApiEndpoints.batches, data: data);
  }

  Future<Response> updateBatch(int id, Map<String, dynamic> data) {
    return _dio.put(ApiEndpoints.batchById(id), data: data);
  }

  Future<Response> deleteBatch(int id) {
    return _dio.delete(ApiEndpoints.batchById(id));
  }

  Future<Response> getBatchDetails(int id) {
    return _dio.get(ApiEndpoints.batchDetails(id));
  }

  Future<Response> transferStudent({
    required int studentId,
    required int fromBatchId,
    required int toBatchId,
  }) {
    return _dio.post(ApiEndpoints.batchTransfer, data: {
      'studentId': studentId,
      'fromBatchId': fromBatchId,
      'toBatchId': toBatchId,
    });
  }

  // --- Locations API ---

  Future<Response> getLocations() {
    return _dio.get(ApiEndpoints.locations);
  }

  Future<Response> createLocation(Map<String, dynamic> data) {
    return _dio.post(ApiEndpoints.locations, data: data);
  }

  Future<Response> updateLocation(int id, Map<String, dynamic> data) {
    return _dio.put(ApiEndpoints.locationById(id), data: data);
  }

  Future<Response> deleteLocation(int id) {
    return _dio.delete(ApiEndpoints.locationById(id));
  }

  // --- Events API ---

  Future<Response> getEvents() {
    return _dio.get(ApiEndpoints.events);
  }

  Future<Response> createEvent(Map<String, dynamic> data) {
    return _dio.post(ApiEndpoints.events, data: data);
  }

  Future<Response> updateEvent(int id, Map<String, dynamic> data) {
    return _dio.put(ApiEndpoints.eventById(id), data: data);
  }

  Future<Response> deleteEvent(int id) {
    return _dio.delete(ApiEndpoints.eventById(id));
  }

  // --- Notices API ---

  Future<Response> getNotices() {
    return _dio.get(ApiEndpoints.notices);
  }

  Future<Response> createNotice(Map<String, dynamic> data) {
    return _dio.post(ApiEndpoints.notices, data: data);
  }

  Future<Response> updateNotice(int id, Map<String, dynamic> data) {
    return _dio.put(ApiEndpoints.noticeById(id), data: data);
  }

  Future<Response> deleteNotice(int id) {
    return _dio.delete(ApiEndpoints.noticeById(id));
  }

  // --- Notifications API ---

  Future<Response> getNotifications(int userId) {
    return _dio.get(ApiEndpoints.notifications(userId));
  }

  Future<Response> getUnreadCount(int userId) {
    return _dio.get(ApiEndpoints.unreadCount(userId));
  }

  Future<Response> markNotificationRead(int id) {
    return _dio.put(ApiEndpoints.markRead(id));
  }

  Future<Response> createNotifications(List<Map<String, dynamic>> notifications) {
    return _dio.post(ApiEndpoints.createNotifications, data: notifications);
  }

  // --- Share Content API ---

  Future<Response> shareContent({
    required int contentId,
    required String contentType,
    required List<int> recipientIds,
    bool sendEmail = true,
  }) {
    return _dio.post(ApiEndpoints.shareContent, data: {
      'content_id': contentId,
      'content_type': contentType,
      'recipient_ids': recipientIds,
      'send_email': sendEmail,
    });
  }

  // --- Fee Structures API ---

  Future<Response> getFeeStructures() {
    return _dio.get(ApiEndpoints.feeStructures);
  }

  Future<Response> createFeeStructure(Map<String, dynamic> data) {
    return _dio.post(ApiEndpoints.feeStructures, data: data);
  }

  Future<Response> updateFeeStructure(int id, Map<String, dynamic> data) {
    return _dio.put(ApiEndpoints.feeStructureById(id), data: data);
  }

  Future<Response> deleteFeeStructure(int id) {
    return _dio.delete(ApiEndpoints.feeStructureById(id));
  }

  // --- Student Discounts API ---

  Future<Response> getStudentDiscounts({
    int? studentId,
    int? courseId,
    int? batchId,
    String? discountType,
  }) {
    final queryParams = <String, dynamic>{};
    if (studentId != null) queryParams['student_id'] = studentId;
    if (courseId != null) queryParams['course_id'] = courseId;
    if (batchId != null) queryParams['batch_id'] = batchId;
    if (discountType != null) queryParams['discount_type'] = discountType;
    return _dio.get(ApiEndpoints.studentDiscounts, queryParameters: queryParams);
  }

  Future<Response> createStudentDiscount(Map<String, dynamic> data) {
    return _dio.post(ApiEndpoints.studentDiscounts, data: data);
  }

  Future<Response> updateStudentDiscount(int id, Map<String, dynamic> data) {
    return _dio.put(ApiEndpoints.studentDiscountById(id), data: data);
  }

  Future<Response> deleteStudentDiscount(int id) {
    return _dio.delete(ApiEndpoints.studentDiscountById(id));
  }

  Future<Response> calculateStudentDiscount(int studentId, {int? courseId, int? batchId}) {
    final queryParams = <String, dynamic>{};
    if (courseId != null) queryParams['course_id'] = courseId;
    if (batchId != null) queryParams['batch_id'] = batchId;
    return _dio.get(ApiEndpoints.calculateDiscount(studentId), queryParameters: queryParams);
  }

  // --- Invoices API ---

  /// Office adjustment of one unpaid bill: 'waive' (on leave) or 'reduce'.
  Future<Response> adjustInvoice(int invoiceId,
      {required String mode, double? amount, required String reason}) {
    return _dio.post('/api/invoices/$invoiceId/adjust', data: {
      'mode': mode,
      if (amount != null) 'amount': amount,
      'reason': reason,
    });
  }

  /// Super admin: put an adjusted bill back to its full amount.
  Future<Response> removeInvoiceAdjustment(int invoiceId) {
    return _dio.delete('/api/invoices/$invoiceId/adjust');
  }

  Future<Response> getInvoices() {
    return _dio.get(ApiEndpoints.invoices);
  }

  Future<Response> generateMonthlyInvoices() {
    return _dio.post('/api/admin/generate-monthly-invoices');
  }

  Future<Response> purgeLegacyInvoices() {
    return _dio.post('/api/admin/purge-legacy-invoices');
  }

  Future<Response> sendInvoiceReminders(List<int> invoiceIds) {
    return _dio.post('/api/invoices/send-reminders', data: {'invoice_ids': invoiceIds});
  }

  Future<Response> createInvoice(Map<String, dynamic> data) {
    return _dio.post(ApiEndpoints.invoices, data: data);
  }

  Future<Response> updateInvoice(int id, Map<String, dynamic> data) {
    return _dio.put(ApiEndpoints.invoiceById(id), data: data);
  }

  Future<Response> submitInvoicePaymentProof({
    required int invoiceId,
    required Uint8List proofBytes,
    required String proofFilename,
    String? transactionId,
    String? paymentDate,
    String? paymentMethod,
    double? amount,
  }) async {
    final formData = FormData.fromMap({
      'proof': MultipartFile.fromBytes(
        proofBytes,
        filename: proofFilename,
      ),
      if (transactionId != null && transactionId.isNotEmpty)
        'transaction_id': transactionId,
      if (paymentDate != null && paymentDate.isNotEmpty)
        'payment_date': paymentDate,
      if (paymentMethod != null && paymentMethod.isNotEmpty)
        'payment_method': paymentMethod,
      if (amount != null) 'amount': amount,
    });
    return _dio.post(
      ApiEndpoints.invoicePaymentProof(invoiceId),
      data: formData,
      options: Options(contentType: 'multipart/form-data'),
    );
  }

  /// One screenshot paying several bills (Fees -> Pay all). The academy
  /// approves or rejects them together.
  Future<Response> submitPaymentProofs({
    required List<int> invoiceIds,
    required Uint8List proofBytes,
    required String proofFilename,
    String? transactionId,
    String? paymentDate,
  }) {
    final formData = FormData.fromMap({
      'proof': MultipartFile.fromBytes(proofBytes, filename: proofFilename),
      'invoice_ids': invoiceIds.join(','),
      if (transactionId != null && transactionId.isNotEmpty) 'transaction_id': transactionId,
      if (paymentDate != null && paymentDate.isNotEmpty) 'payment_date': paymentDate,
    });
    return _dio.post('${ApiEndpoints.apiPrefix}/payment-proofs',
        data: formData,
        options: Options(contentType: 'multipart/form-data', validateStatus: (_) => true));
  }

  Future<Response> getInvoicePaymentProof(int invoiceId) {
    return _dio.get(ApiEndpoints.invoicePaymentProof(invoiceId));
  }

  Future<Response> getInvoicePayments({String? status}) {
    final queryParams = <String, dynamic>{};
    if (status != null && status.isNotEmpty) queryParams['status'] = status;
    return _dio.get(ApiEndpoints.invoicePayments, queryParameters: queryParams);
  }

  Future<Response> updateInvoicePayment(int id, Map<String, dynamic> data) {
    return _dio.put(ApiEndpoints.invoicePaymentById(id), data: data);
  }

  // --- Fees: roster, cash collection, receipts ---

  /// Every student with this month's fee status. Omit [period] for the
  /// current month; [status] filters rows only (summary counts are unfiltered).
  Future<Response> getFeesRoster({
    String? period,
    String? status,
    int? courseId,
    int? batchId,
    String? search,
  }) {
    final q = <String, dynamic>{};
    if (period != null && period.isNotEmpty) q['period'] = period;
    if (status != null && status.isNotEmpty) q['status'] = status;
    if (courseId != null) q['course_id'] = courseId;
    if (batchId != null) q['batch_id'] = batchId;
    if (search != null && search.trim().isNotEmpty) q['search'] = search.trim();
    return _dio.get(ApiEndpoints.feesRoster, queryParameters: q);
  }

  /// All unpaid bills for the student's whole family (siblings, earlier months).
  Future<Response> getFamilyDue(int studentId) {
    return _dio.get(ApiEndpoints.familyDue,
        queryParameters: {'student_id': studentId});
  }

  /// Settle the given bills in cash, in full. Never sends an amount.
  Future<Response> collectCash(List<int> invoiceIds) {
    return _dio.post(ApiEndpoints.collectCash,
        data: {'invoice_ids': invoiceIds});
  }

  /// The parent paid by UPI outside the app (screenshot came on WhatsApp):
  /// attach it and mark the bills paid — one receipt, like cash.
  Future<Response> recordUpiPayment({
    required List<int> invoiceIds,
    Uint8List? proofBytes,
    String? proofFilename,
    String? transactionId,
  }) {
    final formData = FormData.fromMap({
      'invoice_ids': invoiceIds.join(','),
      if (transactionId != null && transactionId.isNotEmpty) 'transaction_id': transactionId,
      if (proofBytes != null)
        'proof': MultipartFile.fromBytes(proofBytes, filename: proofFilename ?? 'screenshot.jpg'),
    });
    return _dio.post('${ApiEndpoints.apiPrefix}/fees/record-upi',
        data: formData,
        options: Options(contentType: 'multipart/form-data', validateStatus: (_) => true));
  }

  Future<Response> getReceipt(String receiptNumber) {
    return _dio.get(ApiEndpoints.receipt(receiptNumber));
  }

  Future<Response> reverseReceipt(String receiptNumber, String reason) {
    return _dio.post(ApiEndpoints.reverseReceipt(receiptNumber),
        data: {'reason': reason});
  }

  // --- Extra bills (costumes, exam fees, uniforms…) ---

  /// Admin: every extra bill with paid / billed counts, plus the categories.
  Future<Response> getFeeCharges() {
    return _dio.get('${ApiEndpoints.apiPrefix}/fee-charges');
  }

  /// Admin: raise an extra bill ('assigned') or offer an item ('orderable').
  Future<Response> createFeeCharge(Map<String, dynamic> data) {
    return _dio.post('${ApiEndpoints.apiPrefix}/fee-charges', data: data);
  }

  /// Admin: one extra bill and each student's bill from it.
  Future<Response> getFeeCharge(int id) {
    return _dio.get('${ApiEndpoints.apiPrefix}/fee-charges/$id');
  }

  /// Admin: stop orders and withdraw the unpaid bills (paid ones stay).
  Future<Response> closeFeeCharge(int id) {
    return _dio.post('${ApiEndpoints.apiPrefix}/fee-charges/$id/close');
  }

  /// Family: items it can order for its students, with its orders so far.
  Future<Response> getOrderableCharges() {
    return _dio.get('${ApiEndpoints.apiPrefix}/fee-charges-orderable');
  }

  /// Family: order an item for one student; creates that student's bill.
  Future<Response> orderFeeCharge(int id,
      {required int studentId, String? option, int quantity = 1}) {
    return _dio.post('${ApiEndpoints.apiPrefix}/fee-charges/$id/order', data: {
      'student_id': studentId,
      if (option != null) 'option': option,
      'quantity': quantity,
    });
  }

  // --- Attendance API ---

  /// The signed-in teacher's classes on a date, and whether they are marked.
  /// An admin passes [all] to see every batch's classes.
  Future<Response> getMyClasses(String date, {bool all = false}) {
    return _dio.get(ApiEndpoints.attendanceMyClasses,
        queryParameters: {'date': date, if (all) 'all': 'true'},
        options: Options(validateStatus: (_) => true));
  }

  /// Students of one batch with whatever was marked for that date.
  Future<Response> getAttendanceRoster(int batchId, String date) {
    return _dio.get(ApiEndpoints.attendanceRoster,
        queryParameters: {'batch_id': batchId, 'date': date},
        options: Options(validateStatus: (_) => true));
  }

  /// entries: [{student_id, status, remark?}]
  /// [classNote] is what the teacher taught today; parents are told about it.
  Future<Response> markAttendance(
      int batchId, String date, List<Map<String, dynamic>> entries,
      {String classNote = ''}) {
    return _dio.post(ApiEndpoints.attendanceMark,
        data: {
          'batch_id': batchId,
          'date': date,
          'entries': entries,
          'class_note': classNote,
        },
        options: Options(validateStatus: (_) => true));
  }

  /// The academy calls the class off; families are told a make-up is owed.
  Future<Response> cancelClass(int batchId, String date, String reason) {
    return _dio.post(ApiEndpoints.attendanceCancel,
        data: {'batch_id': batchId, 'date': date, 'reason': reason},
        options: Options(validateStatus: (_) => true));
  }

  /// Make-up classes this user may see (admin: all; teacher: their batches;
  /// family: their children's). Open ones plus those closed in the last 3
  /// days, or the full history with [all].
  Future<Response> getMakeups({bool all = false}) {
    return _dio.get(ApiEndpoints.makeups,
        queryParameters: all ? {'state': 'all'} : null,
        options: Options(validateStatus: (_) => true));
  }

  /// Fix (or move) the make-up for a cancelled class. Empty times fall back
  /// to the batch's usual timing.
  Future<Response> scheduleMakeup(int cancelledSessionId, String date,
      {String? startTime, String? endTime}) {
    return _dio.post(ApiEndpoints.attendanceMakeup,
        data: {
          'cancelled_session_id': cancelledSessionId,
          'date': date,
          if (startTime != null && startTime.isNotEmpty) 'start_time': startTime,
          if (endTime != null && endTime.isNotEmpty) 'end_time': endTime,
        },
        options: Options(validateStatus: (_) => true));
  }

  /// Mark a scheduled make-up as done.
  Future<Response> closeMakeup(int cancelledSessionId) {
    return _dio.post(ApiEndpoints.makeupClose(cancelledSessionId),
        options: Options(validateStatus: (_) => true));
  }

  /// Undo a cancellation (admin only); also removes a planned make-up.
  Future<Response> reinstateClass(int sessionId) {
    return _dio.post(ApiEndpoints.attendanceReinstate,
        data: {'session_id': sessionId},
        options: Options(validateStatus: (_) => true));
  }

  /// Admin: every class on [date] with counts and names; [mode] 'online' or
  /// 'offline' narrows it.
  Future<Response> getAttendanceDay(String date, {String? mode}) {
    return _dio.get(ApiEndpoints.attendanceDay,
        queryParameters: {'date': date, if (mode != null) 'mode': mode},
        options: Options(validateStatus: (_) => true));
  }

  // --- Student make-ups (admin) ---

  /// Arranged make-ups for single students; [all] includes past ones.
  Future<Response> getStudentMakeups({bool all = false}) {
    return _dio.get(ApiEndpoints.studentMakeups,
        queryParameters: {'state': all ? 'all' : 'open'},
        options: Options(validateStatus: (_) => true));
  }

  /// Recent absences that have no make-up yet.
  Future<Response> getStudentMakeupAbsences({int days = 30}) {
    return _dio.get(ApiEndpoints.studentMakeupAbsences,
        queryParameters: {'days': days},
        options: Options(validateStatus: (_) => true));
  }

  /// Classes a student could join as a make-up (same course first).
  Future<Response> getStudentMakeupOptions(int studentId,
      {int? courseId, int days = 14}) {
    return _dio.get(ApiEndpoints.studentMakeupOptions,
        queryParameters: {
          'student_id': studentId,
          if (courseId != null) 'course_id': courseId,
          'days': days,
        },
        options: Options(validateStatus: (_) => true));
  }

  Future<Response> createStudentMakeup({
    required int studentId,
    required int batchId,
    required String date,
    int? missedSessionId,
    String? missedDate,
    String? note,
  }) {
    return _dio.post(ApiEndpoints.studentMakeups,
        data: {
          'student_id': studentId,
          'batch_id': batchId,
          'date': date,
          if (missedSessionId != null) 'missed_session_id': missedSessionId,
          if (missedDate != null && missedDate.isNotEmpty) 'missed_date': missedDate,
          if (note != null && note.trim().isNotEmpty) 'note': note.trim(),
        },
        options: Options(validateStatus: (_) => true));
  }

  /// Students who owe make-ups, one row each with all their missed classes.
  Future<Response> getStudentMakeupsOwed() {
    return _dio.get(ApiEndpoints.studentMakeupsOwed,
        options: Options(validateStatus: (_) => true));
  }

  /// Classes that suit every one of [studentIds] (holidays, cancelled days,
  /// their own batches, clashes and full batches already left out).
  Future<Response> getStudentMakeupOptionsFor(List<int> studentIds,
      {int? courseId, int? teacherId, int days = 28}) {
    return _dio.get(ApiEndpoints.studentMakeupOptions,
        queryParameters: {
          'student_ids': studentIds.join(','),
          if (courseId != null) 'course_id': courseId,
          if (teacherId != null) 'teacher_id': teacherId,
          'days': days,
        },
        options: Options(validateStatus: (_) => true));
  }

  /// Arrange several make-ups at once. Each item: student_id, student_name,
  /// missed_session_id, batch_id, date. Families get one message each.
  Future<Response> arrangeStudentMakeupsBulk(List<Map<String, dynamic>> items,
      {String? note}) {
    return _dio.post(ApiEndpoints.studentMakeupsBulk,
        data: {
          'items': items,
          if (note != null && note.trim().isNotEmpty) 'note': note.trim(),
        },
        options: Options(validateStatus: (_) => true));
  }

  Future<Response> cancelStudentMakeup(int id) {
    return _dio.delete(ApiEndpoints.studentMakeup(id),
        options: Options(validateStatus: (_) => true));
  }

  // --- Sign-ups waiting for approval ---

  Future<Response> getSignups() {
    return _dio.get(ApiEndpoints.adminSignups,
        options: Options(validateStatus: (_) => true));
  }

  /// Activates the sign-up (and its parent and siblings) and welcomes them.
  Future<Response> approveSignup(int id) {
    return _dio.post(ApiEndpoints.approveUser(id),
        options: Options(validateStatus: (_) => true));
  }

  /// Removes a waiting sign-up (a duplicate or a wrong entry).
  Future<Response> rejectSignup(int id) {
    return _dio.post(ApiEndpoints.rejectUser(id),
        options: Options(validateStatus: (_) => true));
  }

  // --- Holidays ---

  /// Upcoming holidays; an admin passes [all] for every one.
  Future<Response> getHolidays({bool all = false}) {
    return _dio.get(ApiEndpoints.holidays,
        queryParameters: all ? {'all': '1'} : null,
        options: Options(validateStatus: (_) => true));
  }

  /// Add ([id] null) or change a holiday. [notify] tells families.
  Future<Response> saveHoliday({
    int? id,
    required String date,
    required String name,
    String? note,
    bool notify = true,
  }) {
    final data = {
      'date': date,
      'name': name,
      'note': (note ?? '').trim(),
      'notify': notify,
    };
    final opts = Options(validateStatus: (_) => true);
    return id == null
        ? _dio.post(ApiEndpoints.holidays, data: data, options: opts)
        : _dio.put(ApiEndpoints.holiday(id), data: data, options: opts);
  }

  Future<Response> deleteHoliday(int id) {
    return _dio.delete(ApiEndpoints.holiday(id),
        options: Options(validateStatus: (_) => true));
  }

  // --- Leave requests ---

  /// Leave requests this user may see (admin: all; teacher: her own and her
  /// students'; family: its children's). [status] 'pending' narrows the list.
  Future<Response> getLeaveRequests({String? status}) {
    return _dio.get(ApiEndpoints.leaveRequests,
        queryParameters: status == null || status.isEmpty ? null : {'status': status},
        options: Options(validateStatus: (_) => true));
  }

  /// Ask for leave: a family passes [studentId] (one of its children); a
  /// teacher leaves it out to ask for herself. Dates are YYYY-MM-DD.
  Future<Response> createLeaveRequest({
    int? studentId,
    required String fromDate,
    required String toDate,
    required String reason,
  }) {
    return _dio.post(ApiEndpoints.leaveRequests,
        data: {
          if (studentId != null) 'student_id': studentId,
          'from_date': fromDate,
          'to_date': toDate,
          'reason': reason,
        },
        options: Options(validateStatus: (_) => true));
  }

  /// Approve or decline ([action] 'approve' | 'reject') with an optional note.
  Future<Response> decideLeaveRequest(int id, String action, {String? note}) {
    return _dio.post(ApiEndpoints.leaveRequestDecide(id),
        data: {
          'action': action,
          if (note != null && note.trim().isNotEmpty) 'note': note.trim(),
        },
        options: Options(validateStatus: (_) => true));
  }

  /// The requester withdraws a pending or approved request.
  Future<Response> cancelLeaveRequest(int id) {
    return _dio.post(ApiEndpoints.leaveRequestCancel(id),
        options: Options(validateStatus: (_) => true));
  }

  /// What version families should be running. No auth: checked at startup.
  Future<Response> getAppVersion() {
    return _dio.get(ApiEndpoints.appVersion,
        options: Options(validateStatus: (_) => true));
  }

  /// A student's own attendance history and summary.
  Future<Response> getStudentAttendance(int studentId) {
    return _dio.get(ApiEndpoints.attendanceForStudent(studentId),
        options: Options(validateStatus: (_) => true));
  }

  // --- Demo Bookings API ---

  /// Super admin: delete the ticked demo bookings.
  Future<Response> deleteSelectedDemoBookings(List<int> ids) {
    return _dio.post(ApiEndpoints.demoBookingsDeleteSelected,
        data: {'ids': ids});
  }

  /// Super admin: delete every demo booking.
  Future<Response> deleteAllDemoBookings() {
    return _dio.delete(ApiEndpoints.demoBookings);
  }

  Future<Response> getDemoBookings() {
    return _dio.get(ApiEndpoints.demoBookings);
  }

  Future<Response> createDemoBooking(Map<String, dynamic> data) {
    return _dio.post(ApiEndpoints.demoBookings, data: data);
  }

  Future<Response> updateDemoBooking(int id, Map<String, dynamic> data) {
    return _dio.put(ApiEndpoints.demoBookingById(id), data: data);
  }

  Future<Response> deleteDemoBooking(int id) {
    return _dio.delete(ApiEndpoints.demoBookingById(id));
  }

  /// Records that the admin opened the WhatsApp message ('ack' or 'confirm').
  Future<Response> markDemoWhatsAppSent(int id, String kind) {
    return _dio.post(ApiEndpoints.demoBookingWhatsAppSent(id),
        data: {'kind': kind});
  }

  // --- Book Materials API ---

  Future<Response> getBookMaterials() {
    return _dio.get(ApiEndpoints.bookMaterials);
  }

  Future<Response> createBookMaterial(Map<String, dynamic> data) {
    return _dio.post(ApiEndpoints.bookMaterials, data: data);
  }

  Future<Response> updateBookMaterial(int id, Map<String, dynamic> data) {
    return _dio.put(ApiEndpoints.bookMaterialById(id), data: data);
  }

  Future<Response> deleteBookMaterial(int id) {
    return _dio.delete(ApiEndpoints.bookMaterialById(id));
  }

  // --- Grade Exams API ---

  Future<Response> getGradeExams() {
    return _dio.get(ApiEndpoints.gradeExams);
  }

  Future<Response> createGradeExam(Map<String, dynamic> data) {
    return _dio.post(ApiEndpoints.gradeExams, data: data);
  }

  Future<Response> updateGradeExam(int id, Map<String, dynamic> data) {
    return _dio.put(ApiEndpoints.gradeExamById(id), data: data);
  }

  Future<Response> deleteGradeExam(int id) {
    return _dio.delete(ApiEndpoints.gradeExamById(id));
  }

  // --- FCM Tokens API ---

  Future<Response> registerFcmToken({
    required int userId,
    required String fcmToken,
    required String deviceType,
    int? appBuild,
    String? appVersion,
  }) {
    return _dio.post(ApiEndpoints.fcmTokens, data: {
      'user_id': userId,
      'fcm_token': fcmToken,
      'device_type': deviceType,
      // Lets the server tell only out-of-date phones about a new version.
      if (appBuild != null) 'app_build': appBuild,
      if (appVersion != null) 'app_version': appVersion,
    });
  }

  Future<Response> removeFcmToken({
    required int userId,
    required String fcmToken,
  }) {
    return _dio.delete(ApiEndpoints.fcmTokens, data: {
      'user_id': userId,
      'fcm_token': fcmToken,
    });
  }

  // --- Salary API ---

  Future<Response> getSalaries() {
    return _dio.get(ApiEndpoints.salaries);
  }

  Future<Response> createSalary(Map<String, dynamic> data) {
    return _dio.post(ApiEndpoints.salaries, data: data);
  }

  Future<Response> updateSalary(int id, Map<String, dynamic> data) {
    return _dio.put(ApiEndpoints.salaryById(id), data: data);
  }

  Future<Response> deleteSalary(int id) {
    return _dio.delete(ApiEndpoints.salaryById(id));
  }

  Future<Response> getSalaryPayments() {
    return _dio.get(ApiEndpoints.salaryPayments);
  }

  Future<Response> createSalaryPayment(Map<String, dynamic> data) {
    return _dio.post(ApiEndpoints.salaryPayments, data: data);
  }

  Future<Response> updateSalaryPayment(int id, Map<String, dynamic> data) {
    return _dio.put(ApiEndpoints.salaryPaymentById(id), data: data);
  }

  Future<Response> getSalarySummary(int userId) {
    return _dio.get(ApiEndpoints.salarySummary(userId));
  }

  // --- Email API ---

  Future<Response> sendEmail(Map<String, dynamic> data) {
    return _dio.post(ApiEndpoints.sendEmail, data: data);
  }

  // --- Health ---

  Future<Response> healthCheck() {
    return _dio.get(ApiEndpoints.health);
  }
}
