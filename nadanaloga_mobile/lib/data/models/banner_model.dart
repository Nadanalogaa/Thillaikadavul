/// An academy announcement with a picture, shown at the top of the home
/// screen: a new course, a workshop, something to buy. Made in Admin → Banners.
class AppBanner {
  final int id;
  final String title;
  final String body;
  final String imageUrl;
  final String linkUrl;
  final String linkLabel;
  final List<int> courseIds;
  final bool showFamilies;
  final bool showTeachers;
  final String startsOn;
  final String? endsOn;
  final bool isActive;
  final bool notify;
  final String? notifiedAt;
  final int? notifiedCount;

  /// live, scheduled, ended or off — what the admin list says about it today.
  final String state;

  const AppBanner({
    required this.id,
    required this.title,
    this.body = '',
    required this.imageUrl,
    this.linkUrl = '',
    this.linkLabel = '',
    this.courseIds = const [],
    this.showFamilies = true,
    this.showTeachers = true,
    this.startsOn = '',
    this.endsOn,
    this.isActive = true,
    this.notify = false,
    this.notifiedAt,
    this.notifiedCount,
    this.state = 'live',
  });

  bool get hasLink => linkUrl.trim().isNotEmpty;
  String get buttonText => linkLabel.trim().isEmpty ? 'Open' : linkLabel.trim();

  factory AppBanner.fromJson(Map<String, dynamic> j) => AppBanner(
        id: int.tryParse('${j['id']}') ?? 0,
        title: '${j['title'] ?? ''}',
        body: '${j['body'] ?? ''}',
        imageUrl: '${j['image_url'] ?? ''}',
        linkUrl: '${j['link_url'] ?? ''}',
        linkLabel: '${j['link_label'] ?? ''}',
        courseIds: (j['course_ids'] is List)
            ? (j['course_ids'] as List)
                .map((e) => int.tryParse('$e') ?? 0)
                .where((e) => e > 0)
                .toList()
            : const [],
        showFamilies: j['show_families'] != false,
        showTeachers: j['show_teachers'] != false,
        startsOn: '${j['starts_on'] ?? ''}',
        endsOn: j['ends_on'] == null ? null : '${j['ends_on']}',
        isActive: j['is_active'] != false,
        notify: j['notify'] == true,
        notifiedAt: j['notified_at'] == null ? null : '${j['notified_at']}',
        notifiedCount: int.tryParse('${j['notified_count'] ?? ''}'),
        state: '${j['state'] ?? 'live'}',
      );

  static List<AppBanner> listFrom(dynamic data) => data is List
      ? data
          .whereType<Map>()
          .map((e) => AppBanner.fromJson(Map<String, dynamic>.from(e)))
          .where((b) => b.id > 0 && b.imageUrl.isNotEmpty)
          .toList()
      : const [];
}
