class GradeModel {
  final int id;
  final int? courseId;
  final String? courseName;
  final String name;
  final double monthlyFee;
  final String currency;
  final bool isActive;

  const GradeModel({
    required this.id,
    this.courseId,
    this.courseName,
    required this.name,
    this.monthlyFee = 0,
    this.currency = 'INR',
    this.isActive = true,
  });

  factory GradeModel.fromJson(Map<String, dynamic> json) {
    return GradeModel(
      id: json['id'] is int ? json['id'] : int.parse(json['id'].toString()),
      courseId: json['course_id'] as int?,
      courseName: json['course_name'] as String?,
      name: json['name'] ?? '',
      monthlyFee: _toDouble(json['monthly_fee']),
      currency: json['currency'] as String? ?? 'INR',
      isActive: json['is_active'] != false,
    );
  }

  static double _toDouble(dynamic v) {
    if (v == null) return 0;
    if (v is num) return v.toDouble();
    return double.tryParse(v.toString()) ?? 0;
  }
}

/// A student's grade within one course (from /students/:id/grades).
class StudentGradeModel {
  final int id;
  final int? courseId;
  final String? courseName;
  final int? gradeId;
  final String? gradeName;
  final double monthlyFee;
  final double discountPercentage;
  final double netAmount;

  /// The day this course was added for the student (YYYY-MM-DD).
  final String? startedOn;

  /// The student's batch has its own fixed fee (null = it does not).
  final double? batchFee;

  /// The grade's own fee, whichever one is billed.
  final double gradeFee;

  /// Billed by grade although the batch has a fixed fee.
  final bool useGradeFee;

  const StudentGradeModel({
    required this.id,
    this.courseId,
    this.courseName,
    this.gradeId,
    this.gradeName,
    this.monthlyFee = 0,
    this.discountPercentage = 0,
    this.netAmount = 0,
    this.startedOn,
    this.batchFee,
    this.gradeFee = 0,
    this.useGradeFee = false,
  });

  bool get hasDiscount => discountPercentage > 0;

  factory StudentGradeModel.fromJson(Map<String, dynamic> json) {
    final fee = GradeModel._toDouble(json['monthly_fee']);
    final pct = GradeModel._toDouble(json['discount_percentage']);
    return StudentGradeModel(
      id: json['id'] is int ? json['id'] : int.parse(json['id'].toString()),
      courseId: json['course_id'] as int?,
      courseName: json['course_name'] as String?,
      gradeId: json['grade_id'] as int?,
      gradeName: json['grade_name'] as String?,
      startedOn: json['started_on'] as String?,
      batchFee: json['batch_fee'] == null
          ? null
          : GradeModel._toDouble(json['batch_fee']),
      gradeFee: GradeModel._toDouble(json['grade_fee']),
      useGradeFee: json['use_grade_fee'] == true,
      monthlyFee: fee,
      discountPercentage: pct,
      netAmount: json['net_amount'] != null
          ? GradeModel._toDouble(json['net_amount'])
          : (pct > 0 ? fee - (fee * pct) / 100 : fee),
    );
  }
}
