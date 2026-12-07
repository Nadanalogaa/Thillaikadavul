import 'package:flutter/material.dart';

import '../../../config/theme/app_colors.dart';
import '../../../config/theme/app_text_styles.dart';
import '../../../core/network/api_client.dart';
import '../../../core/utils/date_display.dart';
import '../../../data/models/holiday_model.dart';
import '../../../di/injection_container.dart';
import '../../widgets/app_message.dart';
import '../admin/insights/dashboard_widgets.dart';

const Color holidayColor = Color(0xFFDB2777);
const IconData holidayIcon = Icons.beach_access_rounded;

/// School-wide holidays: no classes are held on these days.
///
/// Families see the upcoming ones (read-only). With [manage] the admin sees
/// every holiday and can add, change and delete them; families are told
/// about a new or changed holiday unless "Tell families" is switched off.
class HolidaysScreen extends StatefulWidget {
  final bool manage;
  const HolidaysScreen({super.key, this.manage = false});

  @override
  State<HolidaysScreen> createState() => _HolidaysScreenState();
}

class _HolidaysScreenState extends State<HolidaysScreen> {
  List<Holiday>? _rows;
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

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final r = await sl<ApiClient>().getHolidays(all: widget.manage);
      final code = r.statusCode ?? 0;
      if (!mounted) return;
      if (code < 200 || code >= 300 || r.data is! List) {
        setState(() {
          _error = _message(r.data, 'Could not load holidays.');
          _loading = false;
        });
        return;
      }
      final list = Holiday.listFrom(r.data)
        ..sort((a, b) => a.date.compareTo(b.date));
      setState(() {
        _rows = list;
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
    error ? AppMessage.error(context, text) : AppMessage.success(context, text);
  }

  Future<void> _edit([Holiday? h]) async {
    final saved = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (_) => _HolidaySheet(holiday: h),
    );
    if (saved == true && mounted) {
      _snack(h == null ? 'Holiday added successfully.' : 'Holiday saved successfully.');
      _load();
    }
  }

  Future<void> _delete(Holiday h) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (d) => AlertDialog(
        title: const Text('Delete holiday?'),
        content: Text(
            'Delete "${h.name}" on ${formatDisplayDate(h.date)}? Classes on that day go back to the timetable.'),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(d, false),
              child: const Text('Cancel')),
          FilledButton(
            onPressed: () => Navigator.pop(d, true),
            style: FilledButton.styleFrom(backgroundColor: AppColors.error),
            child: const Text('Delete'),
          ),
        ],
      ),
    );
    if (ok != true || h.id == null || !mounted) return;
    setState(() => _busy = h.id);
    try {
      final r = await sl<ApiClient>().deleteHoliday(h.id!);
      final code = r.statusCode ?? 0;
      if (!mounted) return;
      if (code >= 200 && code < 300) {
        _snack('Holiday deleted.');
        await _load();
      } else {
        _snack(_message(r.data, 'Could not delete the holiday.'), error: true);
      }
    } catch (_) {
      if (mounted) _snack('Connection error. Please try again.', error: true);
    }
    if (mounted) setState(() => _busy = null);
  }

  @override
  Widget build(BuildContext context) {
    final rows = _rows;
    final upcoming = (rows ?? const <Holiday>[]).where((h) => !h.isPast).toList();
    final past = (rows ?? const <Holiday>[]).where((h) => h.isPast).toList()
      ..sort((a, b) => b.date.compareTo(a.date));
    return Scaffold(
      backgroundColor: AppColors.background,
      appBar: AppBar(
        title: const Text('Holidays'),
        bottom: _loading && rows != null
            ? const PreferredSize(
                preferredSize: Size.fromHeight(2),
                child: LinearProgressIndicator(minHeight: 2),
              )
            : null,
      ),
      floatingActionButton: widget.manage
          ? FloatingActionButton.extended(
              onPressed: () => _edit(),
              backgroundColor: AppColors.primary,
              foregroundColor: Colors.white,
              icon: const Icon(Icons.add),
              label: const Text('Add holiday'),
            )
          : null,
      body: RefreshIndicator(
        onRefresh: _load,
        child: ListView(
          physics: const AlwaysScrollableScrollPhysics(),
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 96),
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
                widget.manage
                    ? 'No classes are held on a holiday. Families are told when you add or change one.'
                    : 'The academy is closed on these days. No classes are held.',
                style: AppTextStyles.bodySmall
                    .copyWith(color: AppColors.textSecondary),
              ),
              const SizedBox(height: 12),
              if (upcoming.isEmpty)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 32),
                  child: Column(
                    children: [
                      const Icon(holidayIcon,
                          size: 40, color: AppColors.textHint),
                      const SizedBox(height: 8),
                      Text('No upcoming holidays.',
                          style: AppTextStyles.bodyMedium
                              .copyWith(color: AppColors.textSecondary)),
                    ],
                  ),
                )
              else
                for (final h in upcoming) _card(h),
              if (widget.manage && past.isNotEmpty) ...[
                const SizedBox(height: 12),
                const Text('Past', style: AppTextStyles.labelLarge),
                const SizedBox(height: 8),
                for (final h in past) _card(h, faded: true),
              ],
            ],
          ],
        ),
      ),
    );
  }

  Widget _card(Holiday h, {bool faded = false}) {
    final d = h.day;
    final busy = _busy != null && _busy == h.id;
    final isDefaultNote = (h.note ?? '').toLowerCase().contains('default holiday');
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: Opacity(
        opacity: faded ? 0.6 : 1,
        child: DashPanel(
          onTap: widget.manage && !busy ? () => _edit(h) : null,
          padding: const EdgeInsets.fromLTRB(12, 12, 4, 12),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Container(
                width: 48,
                padding: const EdgeInsets.symmetric(vertical: 6),
                decoration: BoxDecoration(
                  color: holidayColor.withValues(alpha: 0.1),
                  borderRadius: BorderRadius.circular(12),
                ),
                child: Column(
                  children: [
                    Text(d == null ? '–' : '${d.day}',
                        style: AppTextStyles.labelLarge.copyWith(
                            color: holidayColor, fontWeight: FontWeight.w800)),
                    Text(
                        d == null
                            ? ''
                            : const [
                                'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
                                'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'
                              ][d.month - 1],
                        style: AppTextStyles.caption
                            .copyWith(color: holidayColor, fontSize: 11)),
                  ],
                ),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        const Icon(holidayIcon, size: 16, color: holidayColor),
                        const SizedBox(width: 6),
                        Expanded(
                          child: Text(h.name.isEmpty ? 'Holiday' : h.name,
                              style: AppTextStyles.labelLarge
                                  .copyWith(fontWeight: FontWeight.w700)),
                        ),
                      ],
                    ),
                    const SizedBox(height: 2),
                    Text(formatDisplayDate(h.date),
                        style: AppTextStyles.caption
                            .copyWith(color: AppColors.textSecondary)),
                    if (h.note != null && (widget.manage || !isDefaultNote)) ...[
                      const SizedBox(height: 4),
                      Text(
                        h.note!,
                        style: AppTextStyles.caption.copyWith(
                          color: isDefaultNote
                              ? AppColors.warning
                              : AppColors.textPrimary,
                          fontWeight:
                              isDefaultNote ? FontWeight.w600 : FontWeight.normal,
                        ),
                      ),
                    ],
                  ],
                ),
              ),
              if (widget.manage)
                busy
                    ? const Padding(
                        padding: EdgeInsets.all(12),
                        child: SizedBox(
                            width: 18,
                            height: 18,
                            child: CircularProgressIndicator(strokeWidth: 2)),
                      )
                    : PopupMenuButton<String>(
                        onSelected: (v) => v == 'edit' ? _edit(h) : _delete(h),
                        itemBuilder: (_) => const [
                          PopupMenuItem(value: 'edit', child: Text('Edit')),
                          PopupMenuItem(
                              value: 'delete',
                              child: Text('Delete',
                                  style: TextStyle(color: AppColors.error))),
                        ],
                      ),
            ],
          ),
        ),
      ),
    );
  }
}

/// Add or edit one holiday; pops `true` once saved.
class _HolidaySheet extends StatefulWidget {
  final Holiday? holiday;
  const _HolidaySheet({this.holiday});

  @override
  State<_HolidaySheet> createState() => _HolidaySheetState();
}

class _HolidaySheetState extends State<_HolidaySheet> {
  late final TextEditingController _name;
  late final TextEditingController _note;
  DateTime? _date;
  bool _notify = true;
  bool _saving = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    final h = widget.holiday;
    _name = TextEditingController(text: h?.name ?? '');
    _note = TextEditingController(text: h?.note ?? '');
    _date = h?.day;
  }

  @override
  void dispose() {
    _name.dispose();
    _note.dispose();
    super.dispose();
  }

  static String _two(int n) => n.toString().padLeft(2, '0');
  String get _iso => '${_date!.year}-${_two(_date!.month)}-${_two(_date!.day)}';

  Future<void> _pickDate() async {
    final now = DateTime.now();
    final picked = await showDatePicker(
      context: context,
      initialDate: _date ?? now,
      firstDate: DateTime(now.year - 1),
      lastDate: DateTime(now.year + 3, 12, 31),
      helpText: 'Holiday date',
    );
    if (picked != null) {
      setState(() {
        _date = picked;
        _error = null;
      });
    }
  }

  Future<void> _save() async {
    if (_date == null) {
      setState(() => _error = 'Pick the date of the holiday.');
      return;
    }
    if (_name.text.trim().isEmpty) {
      setState(() => _error = 'Give the holiday a name.');
      return;
    }
    if (widget.holiday != null) {
      final go = await AppMessage.confirm(context,
          title: 'Save changes?',
          message: 'Save changes to "${widget.holiday!.name}"?',
          confirmLabel: 'Save');
      if (!go || !mounted) return;
    }
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      final r = await sl<ApiClient>().saveHoliday(
        id: widget.holiday?.id,
        date: _iso,
        name: _name.text.trim(),
        note: _note.text,
        notify: _notify,
      );
      final code = r.statusCode ?? 0;
      if (!mounted) return;
      if (code >= 200 && code < 300) {
        Navigator.pop(context, true);
        return;
      }
      setState(() {
        _error = r.data is Map && r.data['message'] is String
            ? r.data['message'] as String
            : 'Could not save the holiday.';
        _saving = false;
      });
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _error = 'Connection error. Please try again.';
        _saving = false;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final editing = widget.holiday != null;
    return SafeArea(
      child: Padding(
        padding: EdgeInsets.fromLTRB(
            20, 0, 20, 16 + MediaQuery.of(context).viewInsets.bottom),
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(editing ? 'Edit holiday' : 'Add holiday',
                  style: AppTextStyles.h4),
              const SizedBox(height: 14),
              InkWell(
                onTap: _pickDate,
                borderRadius: BorderRadius.circular(12),
                child: InputDecorator(
                  decoration: InputDecoration(
                    labelText: 'Date',
                    prefixIcon: const Icon(Icons.event_outlined, size: 20),
                    isDense: true,
                    border: OutlineInputBorder(
                        borderRadius: BorderRadius.circular(12)),
                  ),
                  child: Text(
                      _date == null ? 'Choose a date' : formatDisplayDate(_iso),
                      style: AppTextStyles.bodyMedium),
                ),
              ),
              const SizedBox(height: 10),
              TextField(
                controller: _name,
                textCapitalization: TextCapitalization.words,
                decoration: InputDecoration(
                  labelText: 'Name',
                  hintText: 'e.g. Pongal',
                  isDense: true,
                  border: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(12)),
                ),
              ),
              const SizedBox(height: 10),
              TextField(
                controller: _note,
                minLines: 1,
                maxLines: 3,
                textCapitalization: TextCapitalization.sentences,
                decoration: InputDecoration(
                  labelText: 'Note (optional)',
                  isDense: true,
                  border: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(12)),
                ),
              ),
              const SizedBox(height: 4),
              SwitchListTile(
                contentPadding: EdgeInsets.zero,
                value: _notify,
                onChanged: (v) => setState(() => _notify = v),
                title: const Text('Tell families'),
                subtitle: const Text('Sends a notification if the holiday is within 60 days.',
                    style: AppTextStyles.caption),
              ),
              if (_error != null) ...[
                const SizedBox(height: 4),
                Text(_error!,
                    style:
                        AppTextStyles.bodySmall.copyWith(color: AppColors.error)),
              ],
              const SizedBox(height: 12),
              FilledButton(
                onPressed: _saving ? null : _save,
                style: FilledButton.styleFrom(
                    minimumSize: const Size.fromHeight(46),
                    backgroundColor: AppColors.primary),
                child: Text(_saving
                    ? 'Saving…'
                    : (editing ? 'Save changes' : 'Add holiday')),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
