/// A student's assigned grade for a single course (with its monthly fee).
class CourseGrade {
  final String? courseName;
  final String? gradeName;
  final double monthlyFee;
  final String currency;
  final double discountPercentage;
  final double netAmount;

  const CourseGrade({
    this.courseName,
    this.gradeName,
    this.monthlyFee = 0,
    this.currency = 'INR',
    this.discountPercentage = 0,
    this.netAmount = 0,
  });

  static double _toD(dynamic v) => (v is num) ? v.toDouble() : double.tryParse('$v') ?? 0;

  factory CourseGrade.fromJson(Map<String, dynamic> json) {
    final fee = _toD(json['monthly_fee']);
    final pct = _toD(json['discount_percentage']);
    return CourseGrade(
      courseName: json['course_name'] as String?,
      gradeName: json['grade_name'] as String?,
      monthlyFee: fee,
      currency: json['currency'] as String? ?? 'INR',
      discountPercentage: pct,
      netAmount: json['net_amount'] != null
          ? _toD(json['net_amount'])
          : (pct > 0 ? fee - (fee * pct) / 100 : fee),
    );
  }
}

/// One switchable profile behind a login: the person's own role-accounts
/// (e.g. Teacher, Student) and any linked child profiles. Grouped by phone.
class ProfileModel {
  final int id;
  final String name;
  final String role;
  final bool isChild;
  final String? photoUrl;
  final List<String> courses;
  final String? grade;

  const ProfileModel({
    required this.id,
    required this.name,
    required this.role,
    this.isChild = false,
    this.photoUrl,
    this.courses = const [],
    this.grade,
  });

  factory ProfileModel.fromJson(Map<String, dynamic> json) {
    return ProfileModel(
      id: json['id'] is int ? json['id'] : int.parse(json['id'].toString()),
      name: json['name'] ?? '',
      role: json['role'] as String? ?? 'Student',
      isChild: json['kind'] == 'child',
      photoUrl: json['photo_url'] as String?,
      courses: (json['courses'] is List)
          ? (json['courses'] as List).map((e) => e.toString()).toList()
          : const [],
      grade: json['grade'] as String?,
    );
  }
}

class UserModel {
  final int id;
  final String? userId; // NDA-YYYY-XXXX
  final String name;
  final String email;
  /// The address to show: this user's own when real, else the family's
  /// (children have a stand-in login address). Null when the family has none.
  final String? contactEmail;
  final String role; // Admin, Teacher, Student
  final bool isSuperAdmin;
  final String? classPreference;
  final String? photoUrl;
  final String? dob;
  final String? sex;
  final String? contactNumber;
  final String? address;
  final String? dateOfJoining;
  final List<String> courses;
  final String? fatherName;
  final String? motherName;
  final String? standard;
  final String? schoolName;
  final String? grade;
  final String? notes;
  final List<String> courseExpertise;
  final String? educationalQualifications;
  final String? employmentType;
  final int? preferredLocationId;
  final String? status;
  final bool isDeleted;
  final String? createdAt;
  final String? updatedAt;
  final List<UserModel>? students; // For parent role - list of their children
  final int? parentId; // Set on child profiles linked to a primary account
  final List<CourseGrade> courseGrades; // Assigned grade per course (students)
  final List<String> batchNames; // Batches this student belongs to
  final String? lastPaid; // Most recent paid-invoice date (ISO)
  final bool mustChangePassword; // On the default password → set own on first login
  final List<ProfileModel> profiles; // Every switchable profile behind this login

  const UserModel({
    required this.id,
    this.userId,
    required this.name,
    required this.email,
    this.contactEmail,
    required this.role,
    this.isSuperAdmin = false,
    this.classPreference,
    this.photoUrl,
    this.dob,
    this.sex,
    this.contactNumber,
    this.address,
    this.dateOfJoining,
    this.courses = const [],
    this.fatherName,
    this.motherName,
    this.standard,
    this.schoolName,
    this.grade,
    this.notes,
    this.courseExpertise = const [],
    this.educationalQualifications,
    this.employmentType,
    this.preferredLocationId,
    this.status,
    this.isDeleted = false,
    this.createdAt,
    this.updatedAt,
    this.students,
    this.parentId,
    this.courseGrades = const [],
    this.batchNames = const [],
    this.lastPaid,
    this.mustChangePassword = false,
    this.profiles = const [],
  });

  factory UserModel.fromJson(Map<String, dynamic> json) {
    return UserModel(
      id: json['id'] is int ? json['id'] : int.parse(json['id'].toString()),
      userId: json['user_id'] as String?,
      name: json['name'] ?? '',
      email: json['email'] ?? '',
      contactEmail: json['contact_email'] as String?,
      role: _normalizeRole(json['role'] as String? ?? 'Student'),
      isSuperAdmin: json['is_super_admin'] == true,
      classPreference: json['class_preference'] as String?,
      photoUrl: json['photo_url'] as String?,
      dob: json['dob'] as String?,
      sex: json['sex'] as String?,
      contactNumber: json['contact_number'] as String?,
      address: json['address'] as String?,
      dateOfJoining: json['date_of_joining'] as String?,
      courses: _parseStringList(json['courses']),
      fatherName: json['father_name'] as String?,
      motherName: json['mother_name'] as String?,
      standard: json['standard'] as String?,
      schoolName: json['school_name'] as String?,
      grade: json['grade'] as String?,
      notes: json['notes'] as String?,
      courseExpertise: _parseStringList(json['course_expertise']),
      educationalQualifications: json['educational_qualifications'] as String?,
      employmentType: json['employment_type'] as String?,
      preferredLocationId: json['preferred_location_id'] as int?,
      status: json['status'] as String?,
      isDeleted: json['is_deleted'] == true,
      createdAt: json['created_at'] as String?,
      updatedAt: json['updated_at'] as String?,
      students: json['students'] != null && json['students'] is List
          ? (json['students'] as List).map((s) => UserModel.fromJson(s)).toList()
          : null,
      parentId: json['parent_id'] as int?,
      courseGrades: (json['course_grades'] is List)
          ? (json['course_grades'] as List)
              .map((e) => CourseGrade.fromJson(e as Map<String, dynamic>))
              .toList()
          : const [],
      batchNames: _parseStringList(json['batch_names']),
      lastPaid: json['last_paid'] as String?,
      mustChangePassword: json['must_change_password'] == true,
      profiles: (json['profiles'] is List)
          ? (json['profiles'] as List)
              .map((e) => ProfileModel.fromJson(e as Map<String, dynamic>))
              .toList()
          : const [],
    );
  }

  /// The email to put on screen. Never the stand-in "…nadanaloga.local"
  /// login address; empty when there is nothing real to show.
  String get shownEmail {
    final c = contactEmail?.trim() ?? '';
    if (c.isNotEmpty) return c;
    final e = email.trim();
    if (e.isEmpty || e.toLowerCase().endsWith('.nadanaloga.local')) return '';
    return e;
  }

  Map<String, dynamic> toJson() {
    return {
      'id': id,
      'user_id': userId,
      'name': name,
      'email': email,
      'contact_email': contactEmail,
      'role': role,
      'is_super_admin': isSuperAdmin,
      'class_preference': classPreference,
      'photo_url': photoUrl,
      'dob': dob,
      'sex': sex,
      'contact_number': contactNumber,
      'address': address,
      'date_of_joining': dateOfJoining,
      'courses': courses,
      'father_name': fatherName,
      'standard': standard,
      'school_name': schoolName,
      'grade': grade,
      'notes': notes,
      'course_expertise': courseExpertise,
      'educational_qualifications': educationalQualifications,
      'employment_type': employmentType,
      'preferred_location_id': preferredLocationId,
      'status': status,
    };
  }

  /// Create a registration request payload
  static Map<String, dynamic> registrationPayload({
    required String name,
    required String email,
    required String password,
    String role = 'Student',
    String? contactNumber,
    String? fatherName,
    String? address,
    List<String>? courses,
    String? classPreference,
    int? preferredLocationId,
    String? dob,
  }) {
    final payload = <String, dynamic>{
      'name': name,
      'email': email,
      'password': password,
      'role': role,
      'contact_number': contactNumber,
      'father_name': fatherName,
      'address': address,
      'courses': courses ?? [],
      'class_preference': classPreference ?? 'Hybrid',
      if (dob != null && dob.isNotEmpty) 'dob': dob,
    };
    if (preferredLocationId != null) {
      payload['preferred_location_id'] = preferredLocationId;
    }
    return payload;
  }

  /// Normalizes role strings to title case (e.g., 'admin' → 'Admin').
  static String _normalizeRole(String role) {
    // Trim: a role stored as 'Teacher ' used to survive unmatched and then fail
    // every role comparison downstream (routing, teaching/student views).
    switch (role.trim().toLowerCase()) {
      case 'admin':
        return 'Admin';
      case 'teacher':
        return 'Teacher';
      case 'student':
        return 'Student';
      case 'parent':
        return 'Parent';
      default:
        return role.trim();
    }
  }

  static List<String> _parseStringList(dynamic value) {
    if (value == null) return [];
    if (value is List) return value.map((e) => e.toString()).toList();
    return [];
  }

  UserModel copyWith({
    int? id,
    String? userId,
    String? name,
    String? email,
    String? role,
    bool? isSuperAdmin,
    String? classPreference,
    String? photoUrl,
    String? dob,
    String? sex,
    String? contactNumber,
    String? address,
    String? dateOfJoining,
    List<String>? courses,
    String? fatherName,
    String? standard,
    String? schoolName,
    String? grade,
    String? notes,
    List<String>? courseExpertise,
    String? educationalQualifications,
    String? employmentType,
    int? preferredLocationId,
    String? status,
    bool? isDeleted,
  }) {
    return UserModel(
      id: id ?? this.id,
      userId: userId ?? this.userId,
      name: name ?? this.name,
      email: email ?? this.email,
      contactEmail: contactEmail,
      role: role ?? this.role,
      isSuperAdmin: isSuperAdmin ?? this.isSuperAdmin,
      classPreference: classPreference ?? this.classPreference,
      photoUrl: photoUrl ?? this.photoUrl,
      dob: dob ?? this.dob,
      sex: sex ?? this.sex,
      contactNumber: contactNumber ?? this.contactNumber,
      address: address ?? this.address,
      dateOfJoining: dateOfJoining ?? this.dateOfJoining,
      courses: courses ?? this.courses,
      fatherName: fatherName ?? this.fatherName,
      standard: standard ?? this.standard,
      schoolName: schoolName ?? this.schoolName,
      grade: grade ?? this.grade,
      notes: notes ?? this.notes,
      courseExpertise: courseExpertise ?? this.courseExpertise,
      educationalQualifications: educationalQualifications ?? this.educationalQualifications,
      employmentType: employmentType ?? this.employmentType,
      preferredLocationId: preferredLocationId ?? this.preferredLocationId,
      status: status ?? this.status,
      isDeleted: isDeleted ?? this.isDeleted,
      createdAt: createdAt,
      updatedAt: updatedAt,
      students: students,
      parentId: parentId,
      courseGrades: courseGrades,
      batchNames: batchNames,
      mustChangePassword: mustChangePassword,
      profiles: profiles,
    );
  }

  bool get isAdmin => role == 'Admin' || isSuperAdmin;
  bool get isTeacher => role == 'Teacher';
  bool get isStudent => role == 'Student';
  bool get isParent => role == 'Parent';

  // --- Tile display helpers ---

  /// Comma-separated course names, or null if none.
  String? get coursesLabel => courses.isEmpty ? null : courses.join(', ');

  /// Grade label for tiles: joins assigned grade names (new per-course model),
  /// falling back to the legacy single [grade] string.
  String? get gradeLabel {
    final names = courseGrades
        .map((g) => g.gradeName)
        .where((n) => n != null && n.isNotEmpty)
        .cast<String>()
        .toList();
    if (names.isNotEmpty) return names.join(', ');
    return (grade != null && grade!.isNotEmpty) ? grade : null;
  }

  /// Comma-separated batch names, or null if none.
  String? get batchLabel => batchNames.isEmpty ? null : batchNames.join(', ');

  /// Total assigned monthly fee across all course-grades (before discount).
  double get monthlyFeeTotal =>
      courseGrades.fold(0, (sum, g) => sum + g.monthlyFee);

  /// Total payable per month after discounts.
  double get netFeeTotal =>
      courseGrades.fold(0, (sum, g) => sum + g.netAmount);

  /// Highest discount % across this student's course-grades (0 if none).
  double get maxDiscountPercent =>
      courseGrades.fold<double>(0, (m, g) => g.discountPercentage > m ? g.discountPercentage : m);

  bool get hasDiscount => maxDiscountPercent > 0;

  /// Discount label for tiles, e.g. "10% off" (null if none).
  String? get discountLabel {
    final d = maxDiscountPercent;
    if (d <= 0) return null;
    final s = d == d.truncateToDouble() ? d.toStringAsFixed(0) : d.toStringAsFixed(1);
    return '$s% off';
  }
}
