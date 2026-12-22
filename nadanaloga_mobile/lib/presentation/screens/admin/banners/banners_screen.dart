import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';

import '../../../../config/theme/app_colors.dart';
import '../../../../config/theme/app_text_styles.dart';
import '../../../../core/network/api_client.dart';
import '../../../../data/models/banner_model.dart';
import '../../../../di/injection_container.dart';
import '../../../widgets/app_message.dart';
import '../../home/banner_strip.dart';

String _iso(DateTime d) =>
    '${d.year}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';
String _today() => _iso(DateTime.now());
const _months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
String _niceDay(String? iso) {
  final d = DateTime.tryParse(iso ?? '');
  return d == null ? '' : '${d.day} ${_months[d.month - 1]} ${d.year}';
}

/// What the server said went wrong, in its own words where it gave any.
String _why(Object e, String fallback) {
  if (e is DioException && e.response?.data is Map) {
    final m = (e.response!.data as Map)['message'];
    if (m is String && m.trim().isNotEmpty) return m;
  }
  return fallback;
}

/// Admin → Banners: announcements with a picture that families and teachers
/// see at the top of their home screen. Same rules as the website's page.
class BannersScreen extends StatefulWidget {
  const BannersScreen({super.key});

  @override
  State<BannersScreen> createState() => _BannersScreenState();
}

class _BannersScreenState extends State<BannersScreen> {
  List<AppBanner>? _banners;
  Map<int, String> _courses = const {};
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final api = sl<ApiClient>();
    try {
      final r = await api.getAdminBanners();
      final courses = <int, String>{};
      try {
        final c = await api.getCourses();
        if (c.data is List) {
          for (final x in (c.data as List).whereType<Map>()) {
            final id = int.tryParse('${x['id']}') ?? 0;
            if (id > 0) courses[id] = '${x['name'] ?? 'Course $id'}';
          }
        }
      } catch (_) {/* course names are a nicety */}
      if (!mounted) return;
      setState(() {
        _banners = AppBanner.listFrom(r.data);
        if (courses.isNotEmpty) _courses = courses;
        _error = null;
      });
    } catch (e) {
      if (mounted) setState(() => _error = _why(e, 'Could not load the banners.'));
    }
  }

  String _audience(AppBanner b) {
    final who = b.showFamilies && b.showTeachers
        ? 'Families and teachers'
        : b.showFamilies
            ? 'Families'
            : 'Teachers';
    if (b.courseIds.isEmpty) return '$who, all courses';
    return '$who of ${b.courseIds.map((id) => _courses[id] ?? 'Course $id').join(', ')}';
  }

  Future<void> _edit([AppBanner? banner]) async {
    final saved = await Navigator.of(context).push<bool>(MaterialPageRoute(
        builder: (_) => BannerFormScreen(banner: banner, courses: _courses)));
    if (saved == true) _load();
  }

  Future<void> _toggle(AppBanner b) async {
    final on = !b.isActive;
    final ok = await AppMessage.confirm(context,
        title: on ? 'Show this banner again?' : 'Turn off this banner?',
        message: on
            ? '"${b.title}" will show in the app again.'
            : '"${b.title}" will stop showing in the app. You can turn it back on later.',
        confirmLabel: on ? 'Turn on' : 'Turn off',
        danger: !on);
    if (!ok) return;
    try {
      await sl<ApiClient>().saveBanner(id: b.id, fields: {'is_active': on});
      if (!mounted) return;
      AppMessage.success(context, on ? 'Banner turned on' : 'Banner turned off');
      _load();
    } catch (e) {
      if (mounted) AppMessage.error(context, _why(e, 'Could not save.'));
    }
  }

  Future<void> _delete(AppBanner b) async {
    final ok = await AppMessage.confirm(context,
        title: 'Delete banner?',
        message: 'Delete "${b.title}"? It disappears from the app at once.',
        confirmLabel: 'Delete',
        danger: true);
    if (!ok) return;
    try {
      await sl<ApiClient>().deleteBanner(b.id);
      if (!mounted) return;
      AppMessage.success(context, 'Banner deleted successfully');
      _load();
    } catch (e) {
      if (mounted) AppMessage.error(context, _why(e, 'Could not delete the banner.'));
    }
  }

  @override
  Widget build(BuildContext context) {
    final banners = _banners;
    return Scaffold(
      appBar: AppBar(title: const Text('Banners')),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: () => _edit(),
        backgroundColor: AppColors.primary,
        foregroundColor: Colors.white,
        icon: const Icon(Icons.add),
        label: const Text('New banner'),
      ),
      body: RefreshIndicator(
        onRefresh: _load,
        child: ListView(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 96),
          children: [
            const Text(
              'Announce a new course, a workshop or something to buy. Families and teachers see it at the top of the app.',
              style: AppTextStyles.caption,
            ),
            const SizedBox(height: 12),
            if (_error != null)
              Padding(
                padding: const EdgeInsets.only(bottom: 12),
                child: Text(_error!, style: AppTextStyles.bodyMedium.copyWith(color: AppColors.error)),
              ),
            if (banners == null && _error == null)
              const Padding(
                padding: EdgeInsets.only(top: 60),
                child: Center(child: CircularProgressIndicator()),
              ),
            if (banners != null && banners.isEmpty)
              const Padding(
                padding: EdgeInsets.only(top: 60),
                child: Text('No banners yet. Tap "New banner" to create the first one.',
                    textAlign: TextAlign.center, style: AppTextStyles.bodyMedium),
              ),
            for (final b in banners ?? const <AppBanner>[]) _card(b),
          ],
        ),
      ),
    );
  }

  Widget _card(AppBanner b) {
    final (label, color) = switch (b.state) {
      'live' => ('Showing now', AppColors.success),
      'scheduled' => ('Scheduled', AppColors.primary),
      'ended' => ('Ended', Colors.grey),
      _ => ('Turned off', Colors.grey),
    };
    final dimmed = b.state == 'ended' || b.state == 'off';
    final notice = !b.notify
        ? null
        : b.notifiedAt != null
            ? 'Notification sent to ${b.notifiedCount ?? 0} ${b.notifiedCount == 1 ? 'person' : 'people'}'
            : b.state == 'scheduled'
                ? 'Notification goes out on ${_niceDay(b.startsOn)}'
                : 'Notification not sent yet';
    return Card(
      margin: const EdgeInsets.only(bottom: 14),
      clipBehavior: Clip.antiAlias,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Opacity(
            opacity: dimmed ? 0.5 : 1,
            child: AspectRatio(
                aspectRatio: 2, child: BannerImage(url: b.imageUrl, title: b.title)),
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(14, 12, 14, 6),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(children: [
                  Expanded(child: Text(b.title, style: AppTextStyles.labelLarge)),
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                    decoration: BoxDecoration(
                      color: color.withValues(alpha: 0.14),
                      borderRadius: BorderRadius.circular(12),
                    ),
                    child: Text(label,
                        style: AppTextStyles.caption
                            .copyWith(color: color, fontWeight: FontWeight.w700)),
                  ),
                ]),
                if (b.body.isNotEmpty) ...[
                  const SizedBox(height: 4),
                  Text(b.body, style: AppTextStyles.bodyMedium),
                ],
                const SizedBox(height: 8),
                _line(Icons.groups_outlined, _audience(b)),
                _line(
                    Icons.event_outlined,
                    b.endsOn == null
                        ? '${_niceDay(b.startsOn)} onwards, until turned off'
                        : '${_niceDay(b.startsOn)} to ${_niceDay(b.endsOn)}'),
                if (b.hasLink) _line(Icons.link, '${b.buttonText}: ${b.linkUrl}'),
                if (notice != null) _line(Icons.notifications_outlined, notice),
              ],
            ),
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(6, 0, 6, 6),
            child: Row(children: [
              TextButton.icon(
                  onPressed: () => _edit(b),
                  icon: const Icon(Icons.edit_outlined, size: 18),
                  label: const Text('Edit')),
              TextButton(
                  onPressed: () => _toggle(b),
                  child: Text(b.isActive ? 'Turn off' : 'Turn on')),
              const Spacer(),
              TextButton.icon(
                  onPressed: () => _delete(b),
                  style: TextButton.styleFrom(foregroundColor: AppColors.error),
                  icon: const Icon(Icons.delete_outline, size: 18),
                  label: const Text('Delete')),
            ]),
          ),
        ],
      ),
    );
  }

  Widget _line(IconData icon, String text) => Padding(
        padding: const EdgeInsets.only(bottom: 3),
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Padding(
            padding: const EdgeInsets.only(top: 2),
            child: Icon(icon, size: 14, color: Colors.grey),
          ),
          const SizedBox(width: 6),
          Expanded(
              child: Text(text,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: AppTextStyles.caption)),
        ]),
      );
}

/// Create or change one banner.
class BannerFormScreen extends StatefulWidget {
  final AppBanner? banner;
  final Map<int, String> courses;
  const BannerFormScreen({super.key, this.banner, required this.courses});

  @override
  State<BannerFormScreen> createState() => _BannerFormScreenState();
}

class _BannerFormScreenState extends State<BannerFormScreen> {
  final _form = GlobalKey<FormState>();
  late final TextEditingController _title;
  late final TextEditingController _body;
  late final TextEditingController _link;
  late final TextEditingController _linkLabel;
  late Set<int> _courseIds;
  late bool _families;
  late bool _teachers;
  late String _startsOn;
  String? _endsOn;
  late bool _notify;
  Uint8List? _imageBytes;
  String? _imageName;
  bool _busy = false;

  bool get _isNew => widget.banner == null;
  bool get _alreadySent => widget.banner?.notifiedAt != null;

  @override
  void initState() {
    super.initState();
    final b = widget.banner;
    _title = TextEditingController(text: b?.title ?? '');
    _body = TextEditingController(text: b?.body ?? '');
    _link = TextEditingController(text: b?.linkUrl ?? '');
    _linkLabel = TextEditingController(text: b?.linkLabel ?? '');
    _courseIds = {...?b?.courseIds};
    _families = b?.showFamilies ?? true;
    _teachers = b?.showTeachers ?? true;
    _startsOn = (b?.startsOn.isNotEmpty ?? false) ? b!.startsOn : _today();
    _endsOn = b?.endsOn;
    _notify = b?.notify ?? false;
  }

  @override
  void dispose() {
    _title.dispose();
    _body.dispose();
    _link.dispose();
    _linkLabel.dispose();
    super.dispose();
  }

  Future<void> _pickImage() async {
    try {
      final file = await ImagePicker().pickImage(
          source: ImageSource.gallery, maxWidth: 1600, imageQuality: 85);
      if (file == null) return;
      final bytes = await file.readAsBytes();
      if (!mounted) return;
      if (bytes.length > 3 * 1024 * 1024) {
        AppMessage.error(context, 'The picture is larger than 3 MB. Please use a smaller one.');
        return;
      }
      final lower = file.name.toLowerCase();
      final ok = ['.png', '.jpg', '.jpeg', '.webp'].any(lower.endsWith);
      setState(() {
        _imageBytes = bytes;
        _imageName = ok ? file.name : 'banner.jpg';
      });
    } catch (_) {
      if (mounted) AppMessage.error(context, 'Could not open the picture.');
    }
  }

  Future<void> _pickDay({required bool first}) async {
    final start = DateTime.tryParse(_startsOn) ?? DateTime.now();
    final current = first ? start : (DateTime.tryParse(_endsOn ?? '') ?? start);
    final picked = await showDatePicker(
      context: context,
      initialDate: current,
      firstDate: first ? DateTime(2024) : start,
      lastDate: DateTime.now().add(const Duration(days: 730)),
    );
    if (picked == null) return;
    final iso = _iso(picked);
    setState(() {
      if (first) {
        _startsOn = iso;
        if (_endsOn != null && _endsOn!.compareTo(iso) < 0) _endsOn = null;
      } else {
        _endsOn = iso;
      }
    });
  }

  Future<void> _save() async {
    if (!_form.currentState!.validate()) return;
    if (_isNew && _imageBytes == null) {
      AppMessage.warning(context, 'Choose the banner picture.');
      return;
    }
    if (!_families && !_teachers) {
      AppMessage.warning(context, 'Choose who sees it: families, teachers or both.');
      return;
    }
    final title = _title.text.trim();
    final today = _today();
    final sendsNow = _notify &&
        !_alreadySent &&
        _startsOn.compareTo(today) <= 0 &&
        (_endsOn == null || _endsOn!.compareTo(today) >= 0);
    final ok = await AppMessage.confirm(context,
        title: _isNew ? 'Publish this banner?' : 'Save changes?',
        message: sendsNow
            ? '"$title" will show in the app and a notification with the picture goes out now. A notification cannot be taken back.'
            : _isNew
                ? '"$title" will show in the app${_startsOn.compareTo(today) > 0 ? ' from ${_niceDay(_startsOn)}' : ''}.'
                : 'Save changes to "$title"?',
        confirmLabel: sendsNow
            ? 'Publish and notify'
            : _isNew
                ? 'Publish'
                : 'Save changes');
    if (!ok || !mounted) return;
    setState(() => _busy = true);
    try {
      await sl<ApiClient>().saveBanner(
        id: widget.banner?.id,
        fields: {
          'title': title,
          'body': _body.text.trim(),
          'link_url': _link.text.trim(),
          'link_label': _linkLabel.text.trim(),
          'course_ids': '[${_courseIds.join(',')}]',
          'show_families': _families,
          'show_teachers': _teachers,
          'starts_on': _startsOn,
          'ends_on': _endsOn ?? '',
          'notify': _notify,
        },
        imageBytes: _imageBytes,
        imageFilename: _imageName,
      );
      if (!mounted) return;
      AppMessage.success(
          context, _isNew ? 'Banner published successfully' : 'Banner saved successfully');
      Navigator.of(context).pop(true);
    } catch (e) {
      if (mounted) {
        setState(() => _busy = false);
        AppMessage.error(context, _why(e, 'Could not save.'));
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final existing = widget.banner?.imageUrl;
    return Scaffold(
      appBar: AppBar(title: Text(_isNew ? 'New banner' : 'Edit banner')),
      body: Form(
        key: _form,
        child: ListView(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 24),
          children: [
            const Text('Picture', style: AppTextStyles.labelLarge),
            const SizedBox(height: 6),
            InkWell(
              onTap: _pickImage,
              borderRadius: BorderRadius.circular(14),
              child: ClipRRect(
                borderRadius: BorderRadius.circular(14),
                child: AspectRatio(
                  aspectRatio: 2,
                  child: _imageBytes != null
                      ? Image.memory(_imageBytes!, fit: BoxFit.cover)
                      : (existing != null && existing.isNotEmpty)
                          ? BannerImage(url: existing)
                          : Container(
                              color: AppColors.primary.withValues(alpha: 0.07),
                              child: const Column(
                                mainAxisAlignment: MainAxisAlignment.center,
                                children: [
                                  Icon(Icons.add_photo_alternate_outlined,
                                      size: 34, color: AppColors.primary),
                                  SizedBox(height: 6),
                                  Text('Choose a wide picture (about 1200 × 600)',
                                      style: AppTextStyles.caption),
                                ],
                              ),
                            ),
                ),
              ),
            ),
            if (_imageBytes != null || (existing?.isNotEmpty ?? false))
              Align(
                alignment: Alignment.centerLeft,
                child: TextButton(onPressed: _pickImage, child: const Text('Change picture')),
              ),
            const SizedBox(height: 10),
            TextFormField(
              controller: _title,
              maxLength: 80,
              textCapitalization: TextCapitalization.sentences,
              decoration: const InputDecoration(
                  labelText: 'Title', hintText: 'Summer workshop: admissions open'),
              validator: (v) => (v ?? '').trim().isEmpty ? 'Give the banner a title.' : null,
            ),
            TextFormField(
              controller: _body,
              maxLength: 200,
              textCapitalization: TextCapitalization.sentences,
              decoration: const InputDecoration(labelText: 'Short text (optional)'),
            ),
            TextFormField(
              controller: _link,
              keyboardType: TextInputType.url,
              decoration: const InputDecoration(
                  labelText: 'Link (optional)', hintText: 'https://…'),
              validator: (v) {
                final t = (v ?? '').trim();
                if (t.isEmpty) return null;
                return RegExp(r'^https?://\S+$', caseSensitive: false).hasMatch(t)
                    ? null
                    : 'The link must start with https:// or http://';
              },
            ),
            const SizedBox(height: 10),
            TextFormField(
              controller: _linkLabel,
              maxLength: 30,
              decoration: const InputDecoration(
                  labelText: 'Button text (optional)', hintText: 'Register'),
            ),
            const SizedBox(height: 6),
            const Text('Who sees it', style: AppTextStyles.labelLarge),
            CheckboxListTile(
              value: _families,
              onChanged: (v) => setState(() => _families = v ?? true),
              title: const Text('Families'),
              dense: true,
              contentPadding: EdgeInsets.zero,
              controlAffinity: ListTileControlAffinity.leading,
            ),
            CheckboxListTile(
              value: _teachers,
              onChanged: (v) => setState(() => _teachers = v ?? true),
              title: const Text('Teachers'),
              dense: true,
              contentPadding: EdgeInsets.zero,
              controlAffinity: ListTileControlAffinity.leading,
            ),
            const SizedBox(height: 6),
            Text(_courseIds.isEmpty ? 'Courses (all courses)' : 'Courses (only these)',
                style: AppTextStyles.labelLarge),
            const SizedBox(height: 6),
            Wrap(
              spacing: 8,
              runSpacing: 4,
              children: [
                FilterChip(
                  label: const Text('All courses'),
                  selected: _courseIds.isEmpty,
                  onSelected: (_) => setState(() => _courseIds = {}),
                ),
                for (final c in widget.courses.entries)
                  FilterChip(
                    label: Text(c.value),
                    selected: _courseIds.contains(c.key),
                    onSelected: (on) => setState(
                        () => on ? _courseIds.add(c.key) : _courseIds.remove(c.key)),
                  ),
              ],
            ),
            const SizedBox(height: 4),
            const Text(
              'With courses chosen, only families with a student in them, and teachers who teach them, see the banner.',
              style: AppTextStyles.caption,
            ),
            const SizedBox(height: 14),
            Row(children: [
              Expanded(
                child: _dayField('First day', _niceDay(_startsOn), () => _pickDay(first: true)),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: _dayField(
                    'Last day',
                    _endsOn == null ? 'Until turned off' : _niceDay(_endsOn),
                    () => _pickDay(first: false),
                    onClear: _endsOn == null ? null : () => setState(() => _endsOn = null)),
              ),
            ]),
            const SizedBox(height: 12),
            SwitchListTile(
              value: _notify,
              onChanged: _alreadySent ? null : (v) => setState(() => _notify = v),
              contentPadding: EdgeInsets.zero,
              title: const Text('Send as notification'),
              subtitle: Text(_alreadySent
                  ? 'Already sent for this banner. Each banner is announced once.'
                  : 'One notification with the picture, on the first day, to the people chosen above. Sent once.'),
            ),
            const SizedBox(height: 16),
            FilledButton(
              onPressed: _busy ? null : _save,
              style: FilledButton.styleFrom(
                minimumSize: const Size.fromHeight(48),
                backgroundColor: AppColors.primary,
              ),
              child: Text(_busy
                  ? 'Saving…'
                  : _isNew
                      ? 'Publish'
                      : 'Save changes'),
            ),
          ],
        ),
      ),
    );
  }

  Widget _dayField(String label, String value, VoidCallback onTap,
          {VoidCallback? onClear}) =>
      InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(8),
        child: InputDecorator(
          decoration: InputDecoration(
            labelText: label,
            suffixIcon: onClear == null
                ? const Icon(Icons.event_outlined, size: 18)
                : IconButton(
                    tooltip: 'Clear',
                    icon: const Icon(Icons.close, size: 18),
                    onPressed: onClear),
          ),
          child: Text(value, style: AppTextStyles.bodyMedium),
        ),
      );
}
