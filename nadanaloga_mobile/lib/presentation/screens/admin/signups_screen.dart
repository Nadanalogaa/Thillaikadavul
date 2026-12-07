import 'package:flutter/material.dart';

import '../../../config/theme/app_colors.dart';
import '../../../config/theme/app_text_styles.dart';
import '../../../core/network/api_client.dart';
import '../../../core/utils/date_display.dart';
import '../../../di/injection_container.dart';
import '../../widgets/app_message.dart';
import 'insights/dashboard_widgets.dart';

/// Students who registered themselves (on the app or the website) and wait
/// for an admin. Approve lets the family sign in; Reject removes the entry,
/// e.g. when it duplicates a student the academy already has.
class SignupsScreen extends StatefulWidget {
  const SignupsScreen({super.key});

  @override
  State<SignupsScreen> createState() => _SignupsScreenState();
}

class _SignupsScreenState extends State<SignupsScreen> {
  List<Map<String, dynamic>>? _rows;
  String? _error;
  bool _loading = true;
  int? _busy;

  @override
  void initState() {
    super.initState();
    _load();
  }

  static String _message(dynamic data, String fallback) =>
      data is Map && data['message'] is String && '${data['message']}'.isNotEmpty
          ? data['message'] as String
          : fallback;

  static String _str(dynamic v) => v == null ? '' : '$v'.trim();

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final r = await sl<ApiClient>().getSignups();
      final code = r.statusCode ?? 0;
      if (!mounted) return;
      if (code < 200 || code >= 300 || r.data is! List) {
        setState(() {
          _error = _message(r.data, 'Could not load sign-ups.');
          _loading = false;
        });
        return;
      }
      setState(() {
        _rows = (r.data as List)
            .whereType<Map>()
            .map((e) => Map<String, dynamic>.from(e))
            .toList();
        _loading = false;
      });
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _error = 'Connection error. Please try again.';
        _loading = false;
      });
    }
  }

  void _snack(String text, {bool error = false}) {
    if (error) {
      AppMessage.error(context, text);
    } else {
      AppMessage.success(context, text);
    }
  }

  Future<void> _approve(Map<String, dynamic> s) async {
    final id = s['id'] is int ? s['id'] as int : int.tryParse('${s['id']}');
    if (id == null) return;
    final name = (s['name'] ?? '').toString().trim();
    final go = await AppMessage.confirm(
      context,
      title: 'Approve this sign-up?',
      message: name.isEmpty
          ? 'They will be able to sign in.'
          : 'Approve $name? They will be able to sign in.',
      confirmLabel: 'Approve',
    );
    if (!go || !mounted) return;
    setState(() => _busy = id);
    try {
      final r = await sl<ApiClient>().approveSignup(id);
      final code = r.statusCode ?? 0;
      if (!mounted) return;
      if (code >= 200 && code < 300) {
        _snack('Approved — they can sign in now');
        await _load();
      } else {
        _snack(_message(r.data, 'Could not approve the sign-up.'), error: true);
      }
    } catch (_) {
      if (mounted) _snack('Connection error. Please try again.', error: true);
    }
    if (mounted) setState(() => _busy = null);
  }

  Future<void> _reject(Map<String, dynamic> s) async {
    final id = s['id'] is int ? s['id'] as int : int.tryParse('${s['id']}');
    if (id == null) return;
    final ok = await showDialog<bool>(
      context: context,
      builder: (d) => AlertDialog(
        title: const Text('Reject this sign-up?'),
        content: const Text(
            'It is removed; use this for duplicates or wrong entries.'),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(d, false),
              child: const Text('Cancel')),
          FilledButton(
            onPressed: () => Navigator.pop(d, true),
            style: FilledButton.styleFrom(backgroundColor: AppColors.error),
            child: const Text('Reject'),
          ),
        ],
      ),
    );
    if (ok != true || !mounted) return;
    setState(() => _busy = id);
    try {
      final r = await sl<ApiClient>().rejectSignup(id);
      final code = r.statusCode ?? 0;
      if (!mounted) return;
      if (code >= 200 && code < 300) {
        _snack('Sign-up rejected.');
        await _load();
      } else {
        _snack(_message(r.data, 'Could not reject the sign-up.'), error: true);
      }
    } catch (_) {
      if (mounted) _snack('Connection error. Please try again.', error: true);
    }
    if (mounted) setState(() => _busy = null);
  }

  @override
  Widget build(BuildContext context) {
    final rows = _rows;
    return Scaffold(
      backgroundColor: AppColors.background,
      appBar: AppBar(
        title: const Text('Sign-ups'),
        bottom: _loading && rows != null
            ? const PreferredSize(
                preferredSize: Size.fromHeight(2),
                child: LinearProgressIndicator(minHeight: 2),
              )
            : null,
      ),
      body: RefreshIndicator(
        onRefresh: _load,
        child: ListView(
          physics: const AlwaysScrollableScrollPhysics(),
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 32),
          children: [
            if (rows == null && _loading)
              const Padding(
                padding: EdgeInsets.all(40),
                child: Center(child: CircularProgressIndicator()),
              )
            else if (_error != null && rows == null)
              DashPanel(
                border: AppColors.error.withValues(alpha: 0.3),
                child: Row(
                  children: [
                    const Icon(Icons.cloud_off_outlined, color: AppColors.error),
                    const SizedBox(width: 10),
                    Expanded(
                        child: Text(_error!, style: AppTextStyles.bodySmall)),
                    TextButton(onPressed: _load, child: const Text('Retry')),
                  ],
                ),
              )
            else ...[
              Text(
                'Students who registered themselves. Approve to let the family sign in.',
                style: AppTextStyles.bodySmall
                    .copyWith(color: AppColors.textSecondary),
              ),
              const SizedBox(height: 12),
              if ((rows ?? const []).isEmpty)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 32),
                  child: Column(
                    children: [
                      const Icon(Icons.how_to_reg_outlined,
                          size: 40, color: AppColors.textHint),
                      const SizedBox(height: 8),
                      Text('No sign-ups waiting',
                          style: AppTextStyles.bodyMedium
                              .copyWith(color: AppColors.textSecondary)),
                    ],
                  ),
                )
              else
                for (final s in rows!) _card(s),
            ],
          ],
        ),
      ),
    );
  }

  Widget _line(IconData icon, String text) => Padding(
        padding: const EdgeInsets.only(top: 4),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Icon(icon, size: 15, color: AppColors.textSecondary),
            const SizedBox(width: 6),
            Expanded(child: Text(text, style: AppTextStyles.bodySmall)),
          ],
        ),
      );

  Widget _card(Map<String, dynamic> s) {
    final id = s['id'] is int ? s['id'] as int : int.tryParse('${s['id']}');
    final busy = _busy != null && _busy == id;
    final name = _str(s['name']);
    final userId = _str(s['user_id']);
    final phone = _str(s['phone']);
    final email = _str(s['email']);
    final dob = _str(s['dob']);
    final father = _str(s['father_name']);
    final mother = _str(s['mother_name']);
    final pref = _str(s['class_preference']);
    final courses = (s['courses'] is List ? s['courses'] as List : const [])
        .map(_str)
        .where((c) => c.isNotEmpty)
        .toList();
    final via = _str(s['registered_via']) == 'website' ? 'website' : 'app';
    final created = formatDisplayDate(_str(s['created_at']));
    final dups = (s['duplicates'] is List ? s['duplicates'] as List : const [])
        .whereType<Map>()
        .toList();

    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: DashPanel(
        border: dups.isNotEmpty ? AppColors.warning.withValues(alpha: 0.5) : null,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                const Icon(Icons.person_add_alt_1,
                    size: 18, color: AppColors.studentAccent),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(name.isEmpty ? 'Student' : name,
                      style: AppTextStyles.labelLarge
                          .copyWith(fontWeight: FontWeight.w700)),
                ),
                if (userId.isNotEmpty)
                  Text(userId,
                      style: AppTextStyles.caption
                          .copyWith(color: AppColors.textSecondary)),
              ],
            ),
            if (phone.isNotEmpty) _line(Icons.phone_outlined, phone),
            if (email.isNotEmpty) _line(Icons.email_outlined, email),
            _line(Icons.cake_outlined,
                dob.isEmpty ? 'DOB not given' : 'DOB ${formatDisplayDate(dob)}'),
            if (father.isNotEmpty) _line(Icons.man_outlined, 'Father: $father'),
            if (mother.isNotEmpty) _line(Icons.woman_outlined, 'Mother: $mother'),
            if (courses.isNotEmpty)
              _line(Icons.menu_book_outlined, courses.join(', ')),
            if (pref.isNotEmpty) _line(Icons.schedule_outlined, pref),
            const SizedBox(height: 6),
            Text(
              'Registered on the $via${created.isEmpty ? '' : ' · $created'}',
              style: AppTextStyles.caption
                  .copyWith(color: AppColors.textSecondary),
            ),
            if (dups.isNotEmpty) ...[
              const SizedBox(height: 10),
              Container(
                width: double.infinity,
                padding: const EdgeInsets.all(10),
                decoration: BoxDecoration(
                  color: AppColors.warning.withValues(alpha: 0.12),
                  borderRadius: BorderRadius.circular(10),
                  border: Border.all(
                      color: AppColors.warning.withValues(alpha: 0.5)),
                ),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Icon(Icons.warning_amber_rounded,
                        size: 18, color: AppColors.warning),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text('Possible duplicate of:',
                              style: AppTextStyles.bodySmall
                                  .copyWith(fontWeight: FontWeight.w700)),
                          for (final d in dups)
                            Padding(
                              padding: const EdgeInsets.only(top: 2),
                              child: Text(_dupLine(d),
                                  style: AppTextStyles.bodySmall),
                            ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
            ],
            const SizedBox(height: 12),
            if (busy)
              const Center(
                child: SizedBox(
                    width: 22,
                    height: 22,
                    child: CircularProgressIndicator(strokeWidth: 2)),
              )
            else
              Row(
                children: [
                  Expanded(
                    child: OutlinedButton.icon(
                      onPressed: _busy == null ? () => _reject(s) : null,
                      style: OutlinedButton.styleFrom(
                        foregroundColor: AppColors.error,
                        side: BorderSide(
                            color: AppColors.error.withValues(alpha: 0.6)),
                      ),
                      icon: const Icon(Icons.close, size: 18),
                      label: const Text('Reject'),
                    ),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: FilledButton.icon(
                      onPressed: _busy == null ? () => _approve(s) : null,
                      style: FilledButton.styleFrom(
                          backgroundColor: AppColors.success),
                      icon: const Icon(Icons.check, size: 18),
                      label: const Text('Approve'),
                    ),
                  ),
                ],
              ),
          ],
        ),
      ),
    );
  }

  static String _dupLine(Map d) {
    final parts = <String>[
      _str(d['user_id']),
      _str(d['phone']),
      if (_str(d['dob']).isNotEmpty) 'DOB ${formatDisplayDate(_str(d['dob']))}',
    ].where((p) => p.isNotEmpty).toList();
    final status = _str(d['status']);
    return '${_str(d['name'])}${parts.isEmpty ? '' : ' (${parts.join(', ')})'}'
        '${status.isEmpty || status == 'active' ? '' : ' · $status'}';
  }
}
