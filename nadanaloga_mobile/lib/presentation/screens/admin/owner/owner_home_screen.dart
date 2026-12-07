import 'dart:math' as math;
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../../../../config/theme/app_colors.dart';
import '../../../../core/network/api_client.dart';
import '../../../../di/injection_container.dart';
import 'owner_dues_screen.dart';

/// The owners' home: money, students and teachers at a glance, any month
/// compared with any other, and twelve-month charts. Everything else is under
/// "Full admin".
class OwnerHomeScreen extends StatefulWidget {
  final String name;
  final VoidCallback onFullAdmin;
  final VoidCallback onLogout;

  const OwnerHomeScreen({
    super.key,
    required this.name,
    required this.onFullAdmin,
    required this.onLogout,
  });

  @override
  State<OwnerHomeScreen> createState() => _OwnerHomeScreenState();
}

class _Month {
  final String period;
  final String key; // YYYY-MM
  final int attPresent, attTotal;
  final double billed, feeCollected, collected, expenses, profit;
  final int newStudents, leftStudents, activeStudents, classesMarked;
  final int? attendance;
  final Map<String, double> byMethod;
  final List<(String, double)> receivedFor;
  final int? unpaidStudents, paidStudents;

  _Month(Map m)
      : period = '${m['period']}',
        unpaidStudents =
            m['unpaid_students'] == null ? null : _i(m['unpaid_students']),
        paidStudents =
            m['paid_students'] == null ? null : _i(m['paid_students']),
        byMethod = {
          for (final e in ((m['collected_by_method'] as Map?) ?? {}).entries)
            '${e.key}': _d(e.value)
        },
        receivedFor = [
          for (final x in ((m['received_for'] as List?) ?? []).whereType<Map>())
            ('${x['label']}', _d(x['amount']))
        ],
        key = '${m['key']}',
        attPresent = _i(m['attendance_present']),
        attTotal = _i(m['attendance_total']),
        billed = _d(m['billed']),
        feeCollected = _d(m['fee_collected']),
        collected = _d(m['collected']),
        expenses = _d(m['expenses']),
        profit = _d(m['profit']),
        newStudents = _i(m['new_students']),
        leftStudents = _i(m['left_students']),
        activeStudents = _i(m['active_students']),
        classesMarked = _i(m['classes_marked']),
        attendance =
            m['attendance_pct'] == null ? null : _i(m['attendance_pct']);

  String get short => period.split(' ').first.substring(0, 3);
}

/// One month, or a whole year added up.
class _Period {
  final String id, label, short;
  final List<String> keys;
  const _Period(this.id, this.label, this.short, this.keys);
}

/// The figures for a period (same names as a month's, so the cards read both).
class _Stats {
  final double billed, feeCollected, collected, expenses, profit;
  final int newStudents, leftStudents, activeStudents, classesMarked;
  final int? attendance;
  final Map<String, double> byMethod;
  final List<(String, double)> receivedFor;
  // Student counts only make sense for one month.
  final int? unpaidStudents, paidStudents;
  _Stats(List<_Month> rows)
      : unpaidStudents = rows.length == 1 ? rows.first.unpaidStudents : null,
        paidStudents = rows.length == 1 ? rows.first.paidStudents : null,
        byMethod = _methods(rows),
        receivedFor = rows.length == 1 ? rows.first.receivedFor : const [],
        billed = rows.fold(0.0, (t, m) => t + m.billed),
        feeCollected = rows.fold(0.0, (t, m) => t + m.feeCollected),
        collected = rows.fold(0.0, (t, m) => t + m.collected),
        expenses = rows.fold(0.0, (t, m) => t + m.expenses),
        profit = rows.fold(0.0, (t, m) => t + m.profit),
        newStudents = rows.fold(0, (t, m) => t + m.newStudents),
        leftStudents = rows.fold(0, (t, m) => t + m.leftStudents),
        activeStudents = rows.isEmpty ? 0 : rows.last.activeStudents,
        classesMarked = rows.fold(0, (t, m) => t + m.classesMarked),
        attendance = _att(rows);

  static Map<String, double> _methods(List<_Month> rows) {
    final out = <String, double>{};
    for (final m in rows) {
      m.byMethod.forEach((k, v) => out[k] = (out[k] ?? 0) + v);
    }
    return out;
  }

  static int? _att(List<_Month> rows) {
    final total = rows.fold(0, (t, m) => t + m.attTotal);
    if (total > 0) {
      return (rows.fold(0, (t, m) => t + m.attPresent) * 100 / total).round();
    }
    return rows.length == 1 ? rows.first.attendance : null;
  }
}

/// A teacher's classes and students' attendance over a period.
({int classes, int? attendance}) _teacherFor(Map t, List<String> keys) {
  final rows = (t['monthly'] as List? ?? [])
      .whereType<Map>()
      .where((x) => keys.contains('${x['key']}'));
  final classes = rows.fold(0, (a, x) => a + _i(x['classes']));
  final present = rows.fold(0, (a, x) => a + _i(x['present']));
  final total = rows.fold(0, (a, x) => a + _i(x['total']));
  return (
    classes: classes,
    attendance: total > 0 ? (present * 100 / total).round() : null
  );
}

double _d(dynamic v) => v is num ? v.toDouble() : double.tryParse('$v') ?? 0;
int _i(dynamic v) => v is num ? v.toInt() : int.tryParse('$v') ?? 0;

String _inr(double n) {
  final neg = n < 0;
  var s = n.abs().round().toString();
  if (s.length > 3) {
    final last3 = s.substring(s.length - 3);
    var rest = s.substring(0, s.length - 3);
    final parts = <String>[];
    while (rest.length > 2) {
      parts.insert(0, rest.substring(rest.length - 2));
      rest = rest.substring(0, rest.length - 2);
    }
    if (rest.isNotEmpty) parts.insert(0, rest);
    s = '${parts.join(',')},$last3';
  }
  return '${neg ? '−' : ''}₹$s';
}

String _shortInr(double n) {
  final v = n.abs();
  final sign = n < 0 ? '−' : '';
  if (v >= 100000)
    return '$sign₹${(v / 100000).toStringAsFixed(v >= 1000000 ? 0 : 1)}L';
  if (v >= 1000) return '$sign₹${(v / 1000).round()}k';
  return '$sign₹${v.round()}';
}

class _OwnerHomeScreenState extends State<OwnerHomeScreen> {
  List<_Month> _months = [];
  List<Map> _teachers = [];
  List<Map> _courses = [];
  Map _dues = {};
  String? _error;
  bool _loading = true;
  // Owners see the amounts straight away (the eye can still hide them).
  bool _show = true;
  // Opens on the current month; comparing is a choice.
  bool _yearMode = false;
  String? _selId;
  bool _compareOn = false;
  String? _cmpId;

  List<_Period> get _periods {
    if (!_yearMode) {
      return [
        for (final m in _months.reversed)
          _Period(m.key, m.period, m.short, [m.key])
      ];
    }
    final years = _months.map((m) => m.key.substring(0, 4)).toSet().toList()
      ..sort((a, b) => b.compareTo(a));
    return [
      for (final y in years)
        _Period(y, y, y, [
          for (final m in _months)
            if (m.key.startsWith(y)) m.key
        ])
    ];
  }

  _Stats _statsFor(_Period p) =>
      _Stats(_months.where((m) => p.keys.contains(m.key)).toList());

  /// The latest twelve months, for the charts and the table.
  List<_Month> get _chart =>
      _months.length <= 12 ? _months : _months.sublist(_months.length - 12);

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final r = await sl<ApiClient>().getOwnerOverview();
      if (!mounted) return;
      if (r.statusCode != 200 || r.data is! Map) {
        setState(() {
          _error = (r.data is Map && r.data['message'] != null)
              ? '${r.data['message']}'
              : 'Could not load.';
          _loading = false;
        });
        return;
      }
      final d = r.data as Map;
      final months = (d['months'] as List? ?? [])
          .whereType<Map>()
          .map(_Month.new)
          .toList();
      setState(() {
        _months = months;
        _teachers = (d['teachers'] as List? ?? [])
            .whereType<Map>()
            .where((t) => _i(t['batches']) > 0)
            .toList();
        _courses = (d['courses'] as List? ?? []).whereType<Map>().toList();
        _dues = d['dues'] is Map ? d['dues'] as Map : {};
        _loading = false;
        _error = null;
      });
    } catch (_) {
      if (mounted)
        setState(() {
          _error = 'Could not load. Pull to retry.';
          _loading = false;
        });
    }
  }

  // --- small pieces -------------------------------------------------------

  Widget _money(double n,
      {double size = 22, bool short = false, Color? color}) {
    final style = TextStyle(
        fontSize: size,
        fontWeight: FontWeight.w700,
        color: color ?? AppColors.textPrimary);
    if (_show) return Text(short ? _shortInr(n) : _inr(n), style: style);
    return ImageFiltered(
      imageFilter: ui.ImageFilter.blur(sigmaX: 6, sigmaY: 6),
      child: Text('₹88,888',
          style: style.copyWith(
              color: AppColors.textSecondary.withValues(alpha: 0.6))),
    );
  }

  Widget _change(num now, num then,
      {bool upIsBad = false, bool asCount = false}) {
    final diff = now - then;
    if (diff == 0) {
      return Text(now == 0 ? 'no change' : 'same',
          style: const TextStyle(fontSize: 11, color: AppColors.textSecondary));
    }
    final label = asCount
        ? '${diff > 0 ? '+' : '−'}${diff.abs().round()}'
        : then == 0
            ? 'new'
            : '${diff > 0 ? '+' : '−'}${((diff / then.abs()) * 100).abs().round()}%';
    final good = upIsBad ? diff < 0 : diff > 0;
    final color = good ? AppColors.success : AppColors.error;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
      decoration: BoxDecoration(
          color: color.withValues(alpha: 0.1),
          borderRadius: BorderRadius.circular(20)),
      child: Row(mainAxisSize: MainAxisSize.min, children: [
        Icon(diff > 0 ? Icons.north_east : Icons.south_east,
            size: 11, color: color),
        const SizedBox(width: 2),
        Text(label,
            style: TextStyle(
                fontSize: 11, fontWeight: FontWeight.w700, color: color)),
      ]),
    );
  }

  Widget _card({String? title, Widget? action, required Widget child}) =>
      Container(
        margin: const EdgeInsets.only(bottom: 14),
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(
          color: AppColors.surface,
          borderRadius: BorderRadius.circular(18),
          boxShadow: [
            BoxShadow(
                color: Colors.black.withValues(alpha: 0.04),
                blurRadius: 10,
                offset: const Offset(0, 2))
          ],
        ),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          if (title != null)
            Padding(
              padding: const EdgeInsets.only(bottom: 12),
              child: Row(children: [
                Expanded(
                    child: Text(title,
                        style: const TextStyle(
                            fontSize: 15,
                            fontWeight: FontWeight.w700,
                            color: AppColors.textPrimary))),
                if (action != null) action,
              ]),
            ),
          child,
        ]),
      );

  Widget _kpi(IconData icon, Color tint, String label, Widget value,
          Widget change) =>
      Container(
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(
          color: AppColors.surface,
          borderRadius: BorderRadius.circular(16),
          boxShadow: [
            BoxShadow(
                color: Colors.black.withValues(alpha: 0.04),
                blurRadius: 10,
                offset: const Offset(0, 2))
          ],
        ),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            Container(
              width: 30,
              height: 30,
              decoration: BoxDecoration(
                  color: tint.withValues(alpha: 0.12),
                  borderRadius: BorderRadius.circular(9)),
              child: Icon(icon, size: 17, color: tint),
            ),
            const SizedBox(width: 8),
            Expanded(
                child: Text(label.toUpperCase(),
                    maxLines: 2,
                    style: const TextStyle(
                        fontSize: 10.5,
                        letterSpacing: 0.4,
                        fontWeight: FontWeight.w600,
                        color: AppColors.textSecondary))),
          ]),
          const Spacer(),
          FittedBox(
              fit: BoxFit.scaleDown,
              alignment: Alignment.centerLeft,
              child: value),
          const SizedBox(height: 4),
          change,
        ]),
      );

  Widget _legend(Color c, String t, {bool dot = false}) =>
      Row(mainAxisSize: MainAxisSize.min, children: [
        Container(
            width: 9,
            height: 9,
            decoration: BoxDecoration(
                color: c, borderRadius: BorderRadius.circular(dot ? 9 : 2))),
        const SizedBox(width: 4),
        Text(t,
            style:
                const TextStyle(fontSize: 11, color: AppColors.textSecondary)),
        const SizedBox(width: 10),
      ]);

  Widget _bars(
      {required double Function(_Month) a,
      double Function(_Month)? b,
      required Color ca,
      Color? cb,
      List<String> selKeys = const [],
      bool labels = false}) {
    final rows = _chart;
    final maxV = math.max(
        1.0,
        rows.fold<double>(
            0, (m, x) => math.max(m, math.max(a(x), b?.call(x) ?? 0))));
    return SizedBox(
      height: 150,
      child: Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
        for (var i = 0; i < rows.length; i++)
          Expanded(
            child: GestureDetector(
              // Tapping a bar opens that month.
              onTap: () => setState(() {
                _yearMode = false;
                _selId = rows[i].key;
                _cmpId = null;
              }),
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 1.5),
                decoration: BoxDecoration(
                  color: selKeys.contains(rows[i].key)
                      ? AppColors.primary.withValues(alpha: 0.06)
                      : Colors.transparent,
                  borderRadius: BorderRadius.circular(6),
                ),
                child:
                    Column(mainAxisAlignment: MainAxisAlignment.end, children: [
                  if (labels && a(rows[i]) > 0)
                    Text('${a(rows[i]).round()}',
                        style: const TextStyle(
                            fontSize: 8.5,
                            fontWeight: FontWeight.w600,
                            color: AppColors.textSecondary)),
                  Expanded(
                    child: Row(
                        crossAxisAlignment: CrossAxisAlignment.end,
                        children: [
                          Expanded(child: _bar(a(rows[i]) / maxV, ca)),
                          if (b != null) ...[
                            const SizedBox(width: 1),
                            Expanded(child: _bar(b(rows[i]) / maxV, cb!))
                          ],
                        ]),
                  ),
                  const SizedBox(height: 4),
                  Text(rows[i].short,
                      style: TextStyle(
                          fontSize: 9,
                          fontWeight: selKeys.contains(rows[i].key)
                              ? FontWeight.w700
                              : FontWeight.w400,
                          color: selKeys.contains(rows[i].key)
                              ? AppColors.primary
                              : AppColors.textSecondary)),
                ]),
              ),
            ),
          ),
      ]),
    );
  }

  Widget _bar(double f, Color c) => LayoutBuilder(
        builder: (_, box) => Align(
          alignment: Alignment.bottomCenter,
          child: Container(
            height: f <= 0 ? 0 : math.max(3, box.maxHeight * f),
            decoration: BoxDecoration(
                color: c,
                borderRadius:
                    const BorderRadius.vertical(top: Radius.circular(3))),
          ),
        ),
      );

  /// Picks a period from a bottom sheet (long lists stay tidy).
  Future<void> _pickFrom(String title, String current, List<_Period> items,
      ValueChanged<String> onPick) async {
    final v = await showModalBottomSheet<String>(
      context: context,
      showDragHandle: true,
      backgroundColor: AppColors.surface,
      builder: (ctx) => SafeArea(
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          Padding(
            padding: const EdgeInsets.only(bottom: 6),
            child: Text(title,
                style:
                    const TextStyle(fontSize: 16, fontWeight: FontWeight.w700)),
          ),
          Flexible(
            child: ListView(shrinkWrap: true, children: [
              for (final p in items)
                ListTile(
                  title: Text(p.label,
                      style: TextStyle(
                          fontWeight: p.id == current
                              ? FontWeight.w700
                              : FontWeight.w400)),
                  trailing: p.id == current
                      ? const Icon(Icons.check, color: AppColors.primary)
                      : null,
                  onTap: () => Navigator.pop(ctx, p.id),
                ),
            ]),
          ),
        ]),
      ),
    );
    if (v != null) onPick(v);
  }

  /// ‹ December 2026 › — arrows step through periods, the label opens a list.
  Widget _stepper(_Period p, List<_Period> items, ValueChanged<String> onPick,
      {required String sheetTitle, bool small = false}) {
    final i = items.indexWhere((x) => x.id == p.id);
    final older = i >= 0 && i + 1 < items.length ? items[i + 1] : null;
    final newer = i > 0 ? items[i - 1] : null;
    Widget arrow(IconData icon, _Period? to) => IconButton(
          visualDensity: VisualDensity.compact,
          onPressed: to == null ? null : () => onPick(to.id),
          icon: Icon(icon, size: small ? 20 : 24),
          color: AppColors.primary,
          disabledColor: AppColors.divider,
        );
    return Row(children: [
      arrow(Icons.chevron_left, older),
      Expanded(
        child: InkWell(
          borderRadius: BorderRadius.circular(10),
          onTap: () => _pickFrom(sheetTitle, p.id, items, onPick),
          child: Padding(
            padding: const EdgeInsets.symmetric(vertical: 6),
            child: Row(mainAxisAlignment: MainAxisAlignment.center, children: [
              Flexible(
                child: Text(p.label,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                        fontSize: small ? 14 : 17,
                        fontWeight: FontWeight.w700,
                        color: AppColors.textPrimary)),
              ),
              const SizedBox(width: 2),
              const Icon(Icons.expand_more,
                  size: 18, color: AppColors.textSecondary),
            ]),
          ),
        ),
      ),
      arrow(Icons.chevron_right, newer),
    ]);
  }

  Widget _quick(String text, bool on, VoidCallback onTap) => Material(
        color: on ? AppColors.primary : Colors.white,
        shape: StadiumBorder(
            side:
                BorderSide(color: on ? AppColors.primary : AppColors.divider)),
        child: InkWell(
          customBorder: const StadiumBorder(),
          onTap: onTap,
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 5),
            child: Text(text,
                style: TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w600,
                    color: on ? Colors.white : AppColors.textSecondary)),
          ),
        ),
      );

  /// The one card that chooses what the page shows.
  Widget _periodCard(List<_Period> periods, _Period selP, _Period? cmpP,
      _Period? previous, _Period? lastYear) {
    Widget seg(String t, bool on, VoidCallback onTap) => Expanded(
          child: GestureDetector(
            onTap: onTap,
            child: AnimatedContainer(
              duration: const Duration(milliseconds: 150),
              padding: const EdgeInsets.symmetric(vertical: 7),
              decoration: BoxDecoration(
                color: on ? Colors.white : Colors.transparent,
                borderRadius: BorderRadius.circular(9),
                boxShadow: on
                    ? [
                        BoxShadow(
                            color: Colors.black.withValues(alpha: 0.06),
                            blurRadius: 4)
                      ]
                    : null,
              ),
              alignment: Alignment.center,
              child: Text(t,
                  style: TextStyle(
                      fontSize: 13,
                      fontWeight: FontWeight.w600,
                      color: on ? AppColors.primary : AppColors.textSecondary)),
            ),
          ),
        );
    void mode(bool year) => setState(() {
          _yearMode = year;
          _selId = null;
          _cmpId = null;
        });
    return _card(
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Row(children: [
          Expanded(
            child: Container(
              padding: const EdgeInsets.all(3),
              decoration: BoxDecoration(
                  color: AppColors.background,
                  borderRadius: BorderRadius.circular(11)),
              child: Row(children: [
                seg('Month', !_yearMode, () => mode(false)),
                seg('Year', _yearMode, () => mode(true)),
              ]),
            ),
          ),
          if (periods.length > 1) ...[
            const SizedBox(width: 12),
            const Text('Compare',
                style: TextStyle(
                    fontSize: 13,
                    fontWeight: FontWeight.w600,
                    color: AppColors.textSecondary)),
            Transform.scale(
              scale: 0.8,
              child: Switch.adaptive(
                value: _compareOn,
                activeTrackColor: AppColors.primary,
                onChanged: (v) => setState(() => _compareOn = v),
              ),
            ),
          ],
        ]),
        const SizedBox(height: 6),
        _stepper(
            selP,
            periods,
            (v) => setState(() {
                  _selId = v;
                  _cmpId = null;
                }),
            sheetTitle: _yearMode ? 'Choose a year' : 'Choose a month'),
        if (cmpP != null)
          Container(
            margin: const EdgeInsets.only(top: 6),
            padding: const EdgeInsets.fromLTRB(12, 4, 4, 10),
            decoration: BoxDecoration(
                color: AppColors.background,
                borderRadius: BorderRadius.circular(12)),
            child:
                Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                const Text('vs',
                    style: TextStyle(
                        fontSize: 13,
                        fontWeight: FontWeight.w600,
                        color: AppColors.textSecondary)),
                Expanded(
                  child: _stepper(
                      cmpP,
                      periods.where((p) => p.id != selP.id).toList(),
                      (v) => setState(() => _cmpId = v),
                      sheetTitle: 'Compare with',
                      small: true),
                ),
              ]),
              if (previous != null || lastYear != null)
                Wrap(spacing: 8, runSpacing: 6, children: [
                  if (previous != null)
                    _quick(
                        _yearMode ? 'Previous year' : 'Previous month',
                        cmpP.id == previous.id,
                        () => setState(() => _cmpId = previous.id)),
                  if (lastYear != null)
                    _quick('Same month last year', cmpP.id == lastYear.id,
                        () => setState(() => _cmpId = lastYear.id)),
                ]),
            ]),
          ),
      ]),
    );
  }

  // --- page ---------------------------------------------------------------

  @override
  Widget build(BuildContext context) {
    final top = MediaQuery.of(context).padding.top;
    final hour = DateTime.now().hour;
    final greeting = hour < 12
        ? 'Good morning'
        : hour < 17
            ? 'Good afternoon'
            : 'Good evening';
    final periods = _periods;
    final selP = periods.isEmpty
        ? null
        : periods.firstWhere((p) => p.id == _selId,
            orElse: () => periods.first);
    _Period? cmpP;
    if (_compareOn && selP != null && periods.length > 1) {
      final others = periods.where((p) => p.id != selP.id).toList();
      final idx = periods.indexOf(selP);
      final older = idx + 1 < periods.length ? periods[idx + 1] : others.first;
      cmpP = others.firstWhere((p) => p.id == _cmpId, orElse: () => older);
    }
    // Same month a year earlier (month mode only, when it's in the data).
    _Period? lastYear;
    if (!_yearMode && selP != null) {
      final y = int.tryParse(selP.id.substring(0, 4));
      if (y != null) {
        final id = '${y - 1}${selP.id.substring(4)}';
        for (final p in periods) {
          if (p.id == id) lastYear = p;
        }
      }
    }
    final idx = selP == null ? -1 : periods.indexOf(selP);
    final previous =
        idx >= 0 && idx + 1 < periods.length ? periods[idx + 1] : null;

    return Scaffold(
      backgroundColor: AppColors.background,
      body: RefreshIndicator(
        onRefresh: _load,
        child: ListView(
          padding: EdgeInsets.zero,
          children: [
            // Header
            Container(
              padding: EdgeInsets.fromLTRB(18, top + 14, 12, 18),
              decoration: const BoxDecoration(
                gradient: LinearGradient(
                    colors: [AppColors.primary, Color(0xFF283593)],
                    begin: Alignment.topLeft,
                    end: Alignment.bottomRight),
                borderRadius:
                    BorderRadius.vertical(bottom: Radius.circular(24)),
              ),
              child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(children: [
                      Container(
                        padding: const EdgeInsets.symmetric(
                            horizontal: 10, vertical: 4),
                        decoration: BoxDecoration(
                            color: Colors.white.withValues(alpha: 0.18),
                            borderRadius: BorderRadius.circular(20)),
                        child: const Text('Owner view',
                            style: TextStyle(
                                color: Colors.white,
                                fontSize: 12,
                                fontWeight: FontWeight.w600)),
                      ),
                      const Spacer(),
                      IconButton(
                        tooltip: _show ? 'Hide amounts' : 'Show amounts',
                        onPressed: () => setState(() => _show = !_show),
                        icon: Icon(
                            _show ? Icons.visibility_off : Icons.visibility,
                            color: Colors.white),
                      ),
                      TextButton.icon(
                        onPressed: widget.onFullAdmin,
                        style: TextButton.styleFrom(
                          foregroundColor: AppColors.primary,
                          backgroundColor: Colors.white,
                          padding: const EdgeInsets.symmetric(horizontal: 12),
                          shape: const StadiumBorder(),
                        ),
                        icon: const Icon(Icons.dashboard_customize_outlined,
                            size: 18),
                        label: const Text('Full admin',
                            style: TextStyle(fontWeight: FontWeight.w600)),
                      ),
                      IconButton(
                        tooltip: 'Log out',
                        onPressed: widget.onLogout,
                        icon: const Icon(Icons.logout,
                            color: Colors.white70, size: 20),
                      ),
                    ]),
                    const SizedBox(height: 8),
                    Text('$greeting, ${widget.name.split(' ').first}',
                        style: const TextStyle(
                            color: Colors.white,
                            fontSize: 22,
                            fontWeight: FontWeight.w700)),
                  ]),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(14, 14, 14, 24),
              child: _loading
                  ? const Padding(
                      padding: EdgeInsets.only(top: 80),
                      child: Center(child: CircularProgressIndicator()))
                  : _error != null
                      ? Padding(
                          padding: const EdgeInsets.only(top: 60),
                          child: Center(
                              child:
                                  Text(_error!, textAlign: TextAlign.center)))
                      : selP == null
                          ? const SizedBox()
                          : Column(
                              crossAxisAlignment: CrossAxisAlignment.stretch,
                              children: [
                                  _periodCard(
                                      periods, selP, cmpP, previous, lastYear),
                                  _body(selP, cmpP),
                                ]),
            ),
          ],
        ),
      ),
    );
  }

  /// "Cash ₹30.2k · UPI ₹1.3L" — the same split as Fee Management.
  String? _methodLine(Map<String, double> bm) {
    if (!_show) return null;
    const names = {
      'cash': 'Cash',
      'upi': 'UPI',
      'online': 'Online',
      'other': 'Other'
    };
    final parts = [
      for (final k in names.keys)
        if ((bm[k] ?? 0) > 0) '${names[k]} ${_inr(bm[k]!)}'
    ];
    return parts.isEmpty ? null : parts.join(' · ');
  }

  /// "Dec fees ₹1.6L · Nov fees ₹2.0L" — what the money in was for.
  String? _receivedLine(List<(String, double)> rf) {
    if (!_show || rf.isEmpty) return null;
    return rf
        .map((x) =>
            '${RegExp(r' \d{4} fees$').hasMatch(x.$1) ? '${x.$1.substring(0, 3)} fees' : x.$1} ${_inr(x.$2)}')
        .join(' · ');
  }

  /// Comparing: both periods side by side, row by row.
  Widget _compareCard(_Period p, _Period cp, _Stats m, _Stats c) {
    String money(double v) => _show ? _inr(v) : '₹•••';
    const head = TextStyle(
        fontSize: 11, fontWeight: FontWeight.w700, color: AppColors.primary);
    Widget row(String label, num? a, num? b,
        {bool isMoney = false, bool pct = false, bool upIsBad = false}) {
      String cell(num? v) => v == null
          ? '—'
          : isMoney
              ? money(v.toDouble())
              : pct
                  ? '$v%'
                  : '$v';
      return Container(
        padding: const EdgeInsets.symmetric(vertical: 10),
        decoration: const BoxDecoration(
            border: Border(top: BorderSide(color: AppColors.divider))),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            Expanded(
                child: Text(label,
                    style: const TextStyle(
                        fontSize: 12.5, color: AppColors.textSecondary))),
            if (a != null && b != null)
              _change(a, b, upIsBad: upIsBad, asCount: !isMoney),
          ]),
          const SizedBox(height: 4),
          Row(children: [
            Expanded(
                child: FittedBox(
                    fit: BoxFit.scaleDown,
                    alignment: Alignment.centerLeft,
                    child: Text(cell(a),
                        style: const TextStyle(
                            fontSize: 17, fontWeight: FontWeight.w700)))),
            const SizedBox(width: 8),
            Expanded(
                child: FittedBox(
                    fit: BoxFit.scaleDown,
                    alignment: Alignment.centerLeft,
                    child: Text(cell(b),
                        style: const TextStyle(
                            fontSize: 17,
                            fontWeight: FontWeight.w600,
                            color: AppColors.textSecondary)))),
          ]),
        ]),
      );
    }

    return _card(
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Row(children: [
          Expanded(child: Text(p.label.toUpperCase(), style: head)),
          const SizedBox(width: 8),
          Expanded(
              child: Text(cp.label.toUpperCase(),
                  style: head.copyWith(color: AppColors.textSecondary))),
        ]),
        const SizedBox(height: 8),
        row('Billed', m.billed, c.billed, isMoney: true),
        row('Collected', m.feeCollected, c.feeCollected, isMoney: true),
        row('Outstanding', math.max(0, m.billed - m.feeCollected),
            math.max(0, c.billed - c.feeCollected),
            isMoney: true, upIsBad: true),
        row('Expenses', m.expenses, c.expenses, isMoney: true, upIsBad: true),
        row('Profit', m.profit, c.profit, isMoney: true),
        row('Students paid', m.paidStudents, c.paidStudents),
        row('Students not paid', m.unpaidStudents, c.unpaidStudents,
            upIsBad: true),
        row('Active students', m.activeStudents, c.activeStudents),
        row('New students', m.newStudents, c.newStudents),
        row('Students left', m.leftStudents, c.leftStudents, upIsBad: true),
        row('Attendance', m.attendance, c.attendance, pct: true),
        row('Classes marked', m.classesMarked, c.classesMarked),
      ]),
    );
  }

  void _openDues(String? month) => Navigator.of(context).push(MaterialPageRoute(
      builder: (_) =>
          OwnerDuesScreen(dues: _dues, show: _show, initialMonth: month)));

  Widget _body(_Period p, _Period? cp) {
    final m = _statsFor(p);
    final c = cp == null ? null : _statsFor(cp);
    Widget hint(String t, [int lines = 1]) => Text(t,
        maxLines: lines,
        overflow: TextOverflow.ellipsis,
        style: const TextStyle(fontSize: 11, color: AppColors.textSecondary));
    // When comparing: a change badge and the other period's own figure
    // (e.g. "Nov ₹2.7L"); otherwise a short note.
    Widget ch(num Function(_Stats) f, String note,
        {bool upIsBad = false, bool asCount = false, int lines = 1}) {
      if (c == null) return hint(note, lines);
      final v = f(c);
      final then = asCount
          ? '${v.round()}'
          : _show
              ? _shortInr(v.toDouble())
              : '₹•••';
      return Row(children: [
        _change(f(m), v, upIsBad: upIsBad, asCount: asCount),
        const SizedBox(width: 5),
        Flexible(child: hint('${cp!.short} $then')),
      ]);
    }

    final inP = _yearMode ? 'in ${p.label}' : 'this month';
    final kpis = [
      // Billed / Collected are the same figures as Fee Management; Received
      // is all money in (any month's bills), the figure profit is based on.
      _kpi(
          Icons.receipt_long_outlined,
          AppColors.primary,
          'Billed',
          _money(m.billed),
          ch(
              (s) => s.billed,
              [
                if (_show)
                  'Outstanding ${_inr(math.max(0, m.billed - m.feeCollected))}',
                if (m.unpaidStudents != null)
                  '${m.unpaidStudents} student${m.unpaidStudents == 1 ? '' : 's'} not paid',
                if (!_show && m.unpaidStudents == null) 'bills for ${p.label}',
              ].join(' · '),
              lines: 2)),
      _kpi(
          Icons.currency_rupee,
          AppColors.success,
          'Collected',
          _money(m.feeCollected),
          ch(
              (s) => s.feeCollected,
              [
                if (m.paidStudents != null)
                  '${m.paidStudents} student${m.paidStudents == 1 ? '' : 's'} paid',
                if (_methodLine(m.byMethod) != null) _methodLine(m.byMethod)!,
                if (m.paidStudents == null && _methodLine(m.byMethod) == null)
                  m.billed > 0
                      ? '${(m.feeCollected * 100 / m.billed).round()}% of billed'
                      : 'of ${p.label} bills',
              ].join(' · '),
              lines: 2)),
      _kpi(
          Icons.account_balance_wallet_outlined,
          AppColors.warning,
          'Expenses',
          _money(m.expenses),
          ch((s) => s.expenses, 'spent $inP', upIsBad: true)),
      _kpi(Icons.trending_up, const Color(0xFF7C3AED), 'Profit',
          _money(m.profit), ch((s) => s.profit, 'Collected − expenses')),
      _kpi(
          Icons.people_outline,
          const Color(0xFF7C3AED),
          'Active students',
          Text('${m.activeStudents}',
              style:
                  const TextStyle(fontSize: 22, fontWeight: FontWeight.w700)),
          ch((s) => s.activeStudents,
              _yearMode ? 'at the end of ${p.label}' : 'at month end',
              asCount: true)),
      _kpi(
          Icons.person_add_alt,
          AppColors.success,
          'New students',
          Text('${m.newStudents}',
              style:
                  const TextStyle(fontSize: 22, fontWeight: FontWeight.w700)),
          ch((s) => s.newStudents, 'joined $inP', asCount: true)),
      _kpi(
          Icons.person_remove_outlined,
          AppColors.error,
          'Students left',
          Text('${m.leftStudents}',
              style:
                  const TextStyle(fontSize: 22, fontWeight: FontWeight.w700)),
          ch((s) => s.leftStudents, 'left $inP', upIsBad: true, asCount: true)),
      _kpi(
          Icons.fact_check_outlined,
          const Color(0xFF0D9488),
          'Attendance',
          Text(m.attendance == null ? '—' : '${m.attendance}%',
              style:
                  const TextStyle(fontSize: 22, fontWeight: FontWeight.w700)),
          c != null && m.attendance != null && c.attendance != null
              ? Row(children: [
                  _change(m.attendance!, c.attendance!, asCount: true),
                  const SizedBox(width: 5),
                  Flexible(child: hint('${cp!.short} ${c.attendance}%')),
                ])
              : hint('${m.classesMarked} classes marked')),
    ];
    final maxCourse = math.max(
        1, _courses.fold<int>(0, (a, x) => math.max(a, _i(x['students']))));

    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      if (c != null && cp != null)
        _compareCard(p, cp, m, c)
      else
        GridView.count(
          crossAxisCount: 2,
          shrinkWrap: true,
          physics: const NeverScrollableScrollPhysics(),
          mainAxisSpacing: 10,
          crossAxisSpacing: 10,
          childAspectRatio: 1.35,
          children: kpis,
        ),
      const SizedBox(height: 14),
      _card(
        title: 'Money, last 12 months',
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            _legend(AppColors.success, 'Collected'),
            _legend(AppColors.warning, 'Expenses')
          ]),
          const SizedBox(height: 10),
          _bars(
              a: (x) => x.feeCollected,
              b: (x) => x.expenses,
              ca: AppColors.success,
              cb: AppColors.warning,
              selKeys: p.keys),
        ]),
      ),
      _card(
        title: 'Students, last 12 months',
        child: _bars(
            a: (x) => x.activeStudents.toDouble(),
            ca: const Color(0xFF7C3AED),
            selKeys: p.keys,
            labels: true),
      ),
      _card(
        title: 'Month by month',
        child: Column(children: [
          for (final x in _chart.reversed.take(6))
            Container(
              padding: const EdgeInsets.symmetric(vertical: 10, horizontal: 8),
              decoration: BoxDecoration(
                color: p.keys.contains(x.key)
                    ? AppColors.primary.withValues(alpha: 0.07)
                    : cp != null && cp.keys.contains(x.key)
                        ? AppColors.divider.withValues(alpha: 0.5)
                        : null,
                border:
                    const Border(bottom: BorderSide(color: AppColors.divider)),
              ),
              child: Row(children: [
                Expanded(
                    flex: 3,
                    child: Text(x.period,
                        style: const TextStyle(
                            fontWeight: FontWeight.w600, fontSize: 13))),
                Expanded(
                    flex: 3,
                    child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          const Text('Collected',
                              style: TextStyle(
                                  fontSize: 10,
                                  color: AppColors.textSecondary)),
                          _money(x.feeCollected, size: 13, short: true),
                        ])),
                Expanded(
                    flex: 3,
                    child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          const Text('Profit',
                              style: TextStyle(
                                  fontSize: 10,
                                  color: AppColors.textSecondary)),
                          _money(x.profit,
                              size: 13,
                              short: true,
                              color: x.profit < 0
                                  ? AppColors.error
                                  : AppColors.success),
                        ])),
                Expanded(
                    flex: 3,
                    child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          const Text('Students',
                              style: TextStyle(
                                  fontSize: 10,
                                  color: AppColors.textSecondary)),
                          Text(
                              '${x.activeStudents}${x.newStudents > 0 ? ' +${x.newStudents}' : ''}${x.leftStudents > 0 ? ' −${x.leftStudents}' : ''}',
                              style: const TextStyle(
                                  fontSize: 13, fontWeight: FontWeight.w700)),
                        ])),
              ]),
            ),
        ]),
      ),
      _card(
        title: 'Outstanding, all months',
        action: TextButton(
            onPressed: () => _openDues(null), child: const Text('See who')),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          _money(_d(_dues['outstanding']), size: 26),
          const SizedBox(height: 2),
          Text(
              _dues['active_students'] != null
                  ? '${_i(_dues['active_owing'])} of ${_i(_dues['active_students'])} students still owe · ${_i(_dues['active_students']) - _i(_dues['active_owing'])} fully paid'
                  : 'from ${_i(_dues['students'])} students',
              style: const TextStyle(color: AppColors.textSecondary)),
          const SizedBox(height: 10),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
            decoration: BoxDecoration(
                color: AppColors.error.withValues(alpha: 0.08),
                borderRadius: BorderRadius.circular(10)),
            child: Row(mainAxisSize: MainAxisSize.min, children: [
              const Text('Overdue  ',
                  style: TextStyle(
                      color: AppColors.error, fontWeight: FontWeight.w600)),
              _money(_d(_dues['overdue']), size: 14, color: AppColors.error),
            ]),
          ),
          // By month: tap one to see who hasn't paid it.
          for (final x
              in ((_dues['by_month'] as List?) ?? []).whereType<Map>().take(4))
            InkWell(
              onTap: () => _openDues('${x['period']}'),
              child: Padding(
                padding: const EdgeInsets.symmetric(vertical: 9),
                child: Row(children: [
                  Expanded(
                    child: Text(
                        '${x['period']}\n${_i(x['students'])} not paid${x['paid_students'] != null ? ' · ${_i(x['paid_students'])} paid' : ''}',
                        style: const TextStyle(fontSize: 13)),
                  ),
                  _money(_d(x['amount']),
                      size: 13,
                      color: _d(x['overdue']) > 0 ? AppColors.error : null),
                  const Icon(Icons.chevron_right,
                      size: 18, color: AppColors.textSecondary),
                ]),
              ),
            ),
        ]),
      ),
      // Overall, not tied to the month picked above: all money that came in
      // each month, and which months' fees it paid.
      _card(
        title: 'Money received',
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          const Text(
              "All payments that came in each month, for any month's fees or extra bills.",
              style: TextStyle(fontSize: 12, color: AppColors.textSecondary)),
          for (final x in _months.reversed.take(4))
            Padding(
              padding: const EdgeInsets.only(top: 10),
              child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(children: [
                      Expanded(
                          child: Text(x.period,
                              style: const TextStyle(
                                  fontSize: 13, fontWeight: FontWeight.w600))),
                      _money(x.collected, size: 14),
                    ]),
                    if (_receivedLine(x.receivedFor) != null)
                      Text(_receivedLine(x.receivedFor)!,
                          style: const TextStyle(
                              fontSize: 11.5, color: AppColors.textSecondary)),
                  ]),
            ),
        ]),
      ),
      _card(
        title: 'Teachers · ${p.label}',
        action: cp == null
            ? null
            : Text('vs ${cp.short}',
                style: const TextStyle(
                    fontSize: 11, color: AppColors.textSecondary)),
        child: Column(children: [
          for (final t in _teachers)
            Builder(builder: (_) {
              final now = _teacherFor(t, p.keys);
              final then = cp == null ? null : _teacherFor(t, cp.keys);
              return Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: Row(children: [
                  CircleAvatar(
                    radius: 18,
                    backgroundColor:
                        AppColors.teacherAccent.withValues(alpha: 0.12),
                    child: Text(
                        '${t['name']}'.trim().isEmpty
                            ? '?'
                            : '${t['name']}'.trim()[0].toUpperCase(),
                        style: const TextStyle(
                            color: AppColors.teacherAccent,
                            fontWeight: FontWeight.w700)),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text('${t['name']}',
                              style:
                                  const TextStyle(fontWeight: FontWeight.w600)),
                          Text(
                              '${_i(t['batches'])} ${_i(t['batches']) == 1 ? 'batch' : 'batches'} · ${_i(t['students'])} students',
                              style: const TextStyle(
                                  fontSize: 11.5,
                                  color: AppColors.textSecondary)),
                        ]),
                  ),
                  Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
                    Row(mainAxisSize: MainAxisSize.min, children: [
                      Text(
                          '${now.classes} ${now.classes == 1 ? 'class' : 'classes'} ',
                          style: const TextStyle(
                              fontSize: 12, fontWeight: FontWeight.w600)),
                      if (then != null)
                        _change(now.classes, then.classes, asCount: true),
                    ]),
                    const SizedBox(height: 3),
                    Text(
                        now.attendance == null
                            ? 'attendance —'
                            : 'attendance ${now.attendance}%'
                                '${then?.attendance == null ? '' : ' (was ${then!.attendance}%)'}',
                        style: const TextStyle(
                            fontSize: 11.5, color: AppColors.textSecondary)),
                  ]),
                ]),
              );
            }),
        ]),
      ),
      _card(
        title: 'Students by course',
        child: Column(children: [
          for (final x in _courses)
            Padding(
              padding: const EdgeInsets.only(bottom: 10),
              child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(children: [
                      Expanded(
                          child: Text('${x['name']}',
                              style: const TextStyle(fontSize: 13))),
                      Text('${_i(x['students'])}',
                          style: const TextStyle(fontWeight: FontWeight.w700)),
                    ]),
                    const SizedBox(height: 4),
                    ClipRRect(
                      borderRadius: BorderRadius.circular(6),
                      child: LinearProgressIndicator(
                        value: _i(x['students']) / maxCourse,
                        minHeight: 7,
                        backgroundColor: AppColors.divider,
                        color: const Color(0xFF6366F1),
                      ),
                    ),
                  ]),
            ),
        ]),
      ),
      _card(
        title: 'Reports',
        child: GridView.count(
          crossAxisCount: 2,
          shrinkWrap: true,
          physics: const NeverScrollableScrollPhysics(),
          mainAxisSpacing: 10,
          crossAxisSpacing: 10,
          childAspectRatio: 2.6,
          children: [
            _report(Icons.payments_outlined, 'Fees', '/admin/fees'),
            _report(
                Icons.account_balance_outlined, 'Accounts', '/admin/accounts'),
            _report(Icons.assessment_outlined, 'Reports', '/admin/reports'),
            _report(Icons.receipt_long_outlined, 'Expenses', '/admin/expenses'),
          ],
        ),
      ),
    ]);
  }

  Widget _report(IconData icon, String title, String route) => Material(
        color: AppColors.primary.withValues(alpha: 0.05),
        borderRadius: BorderRadius.circular(14),
        child: InkWell(
          borderRadius: BorderRadius.circular(14),
          onTap: () => context.push(route),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 12),
            child: Row(children: [
              Icon(icon, color: AppColors.primary, size: 20),
              const SizedBox(width: 8),
              Text(title,
                  style: const TextStyle(
                      fontWeight: FontWeight.w600, color: AppColors.primary)),
            ]),
          ),
        ),
      );
}
