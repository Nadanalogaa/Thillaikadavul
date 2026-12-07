import 'dart:math' as math;
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../../../../config/theme/app_colors.dart';
import '../../../../core/network/api_client.dart';
import '../../../../di/injection_container.dart';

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
  final double billed, collected, expenses, profit;
  final int newStudents, leftStudents, activeStudents, classesMarked;
  final int? attendance;

  _Month(Map m)
      : period = '${m['period']}',
        billed = _d(m['billed']),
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
  bool _show = false;
  int _sel = 0;
  int _cmp = 0;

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
        _sel = math.max(0, months.length - 1);
        _cmp = math.max(0, months.length - 2);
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
      bool labels = false}) {
    final maxV = math.max(
        1.0,
        _months.fold<double>(
            0, (m, x) => math.max(m, math.max(a(x), b?.call(x) ?? 0))));
    return SizedBox(
      height: 150,
      child: Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
        for (var i = 0; i < _months.length; i++)
          Expanded(
            child: GestureDetector(
              onTap: () => setState(() => _sel = i),
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 1.5),
                decoration: BoxDecoration(
                  color: i == _sel
                      ? AppColors.primary.withValues(alpha: 0.06)
                      : Colors.transparent,
                  borderRadius: BorderRadius.circular(6),
                ),
                child:
                    Column(mainAxisAlignment: MainAxisAlignment.end, children: [
                  if (labels && a(_months[i]) > 0)
                    Text('${a(_months[i]).round()}',
                        style: const TextStyle(
                            fontSize: 8.5,
                            fontWeight: FontWeight.w600,
                            color: AppColors.textSecondary)),
                  Expanded(
                    child: Row(
                        crossAxisAlignment: CrossAxisAlignment.end,
                        children: [
                          Expanded(child: _bar(a(_months[i]) / maxV, ca)),
                          if (b != null) ...[
                            const SizedBox(width: 1),
                            Expanded(child: _bar(b(_months[i]) / maxV, cb!))
                          ],
                        ]),
                  ),
                  const SizedBox(height: 4),
                  Text(_months[i].short,
                      style: TextStyle(
                          fontSize: 9,
                          fontWeight:
                              i == _sel ? FontWeight.w700 : FontWeight.w400,
                          color: i == _sel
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

  Widget _monthPicker(int value, ValueChanged<int> onChanged) => Container(
        padding: const EdgeInsets.only(left: 12, right: 4),
        decoration: BoxDecoration(
            color: Colors.white.withValues(alpha: 0.16),
            borderRadius: BorderRadius.circular(10)),
        child: DropdownButtonHideUnderline(
          child: DropdownButton<int>(
            value: value,
            dropdownColor: AppColors.primary,
            iconEnabledColor: Colors.white,
            style: const TextStyle(
                color: Colors.white, fontSize: 13, fontWeight: FontWeight.w600),
            items: [
              for (var i = 0; i < _months.length; i++)
                DropdownMenuItem(value: i, child: Text(_months[i].period))
            ],
            onChanged: (v) => v == null ? null : onChanged(v),
          ),
        ),
      );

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
    final m = _months.isEmpty ? null : _months[_sel];
    final c = _months.isEmpty ? null : _months[_cmp];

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
                    if (_months.length > 1) ...[
                      const SizedBox(height: 12),
                      Wrap(
                          crossAxisAlignment: WrapCrossAlignment.center,
                          spacing: 8,
                          runSpacing: 6,
                          children: [
                            _monthPicker(_sel, (v) => setState(() => _sel = v)),
                            const Text('vs',
                                style: TextStyle(color: Colors.white70)),
                            _monthPicker(_cmp, (v) => setState(() => _cmp = v)),
                          ]),
                    ],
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
                      : m == null || c == null
                          ? const SizedBox()
                          : _body(m, c),
            ),
          ],
        ),
      ),
    );
  }

  Widget _body(_Month m, _Month c) {
    final vs = 'vs ${c.short}';
    final kpis = [
      _kpi(Icons.currency_rupee, AppColors.success, 'Money received',
          _money(m.collected), _change(m.collected, c.collected)),
      _kpi(Icons.receipt_long_outlined, AppColors.primary, 'Fees billed',
          _money(m.billed), _change(m.billed, c.billed)),
      _kpi(Icons.account_balance_wallet_outlined, AppColors.warning, 'Expenses',
          _money(m.expenses), _change(m.expenses, c.expenses, upIsBad: true)),
      _kpi(Icons.trending_up, const Color(0xFF0284C7), 'Profit',
          _money(m.profit), _change(m.profit, c.profit)),
      _kpi(
          Icons.people_outline,
          const Color(0xFF7C3AED),
          'Active students',
          Text('${m.activeStudents}',
              style:
                  const TextStyle(fontSize: 22, fontWeight: FontWeight.w700)),
          _change(m.activeStudents, c.activeStudents, asCount: true)),
      _kpi(
          Icons.person_add_alt,
          AppColors.success,
          'New students',
          Text('${m.newStudents}',
              style:
                  const TextStyle(fontSize: 22, fontWeight: FontWeight.w700)),
          _change(m.newStudents, c.newStudents, asCount: true)),
      _kpi(
          Icons.person_remove_outlined,
          AppColors.error,
          'Students left',
          Text('${m.leftStudents}',
              style:
                  const TextStyle(fontSize: 22, fontWeight: FontWeight.w700)),
          _change(m.leftStudents, c.leftStudents,
              upIsBad: true, asCount: true)),
      _kpi(
          Icons.fact_check_outlined,
          const Color(0xFF0D9488),
          'Attendance',
          Text(m.attendance == null ? '—' : '${m.attendance}%',
              style:
                  const TextStyle(fontSize: 22, fontWeight: FontWeight.w700)),
          m.attendance != null && c.attendance != null
              ? _change(m.attendance!, c.attendance!, asCount: true)
              : Text('${m.classesMarked} classes marked',
                  style: const TextStyle(
                      fontSize: 11, color: AppColors.textSecondary))),
    ];
    final maxCourse = math.max(
        1, _courses.fold<int>(0, (a, x) => math.max(a, _i(x['students']))));

    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Padding(
        padding: const EdgeInsets.only(left: 4, bottom: 8),
        child: Text('${m.period} · $vs',
            style: const TextStyle(
                fontSize: 12,
                fontWeight: FontWeight.w600,
                color: AppColors.textSecondary)),
      ),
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
            _legend(AppColors.success, 'Received'),
            _legend(AppColors.warning, 'Expenses')
          ]),
          const SizedBox(height: 10),
          _bars(
              a: (x) => x.collected,
              b: (x) => x.expenses,
              ca: AppColors.success,
              cb: AppColors.warning),
        ]),
      ),
      _card(
        title: 'Students, last 12 months',
        child: _bars(
            a: (x) => x.activeStudents.toDouble(),
            ca: const Color(0xFF7C3AED),
            labels: true),
      ),
      _card(
        title: 'Month by month',
        child: Column(children: [
          for (final x in _months.reversed.take(6))
            Container(
              padding: const EdgeInsets.symmetric(vertical: 10, horizontal: 8),
              decoration: BoxDecoration(
                color: x.period == m.period
                    ? AppColors.primary.withValues(alpha: 0.05)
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
                          const Text('Received',
                              style: TextStyle(
                                  fontSize: 10,
                                  color: AppColors.textSecondary)),
                          _money(x.collected, size: 13, short: true),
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
        title: 'Still to collect',
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          _money(_d(_dues['outstanding']), size: 26),
          const SizedBox(height: 2),
          Text('from ${_i(_dues['students'])} students',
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
        ]),
      ),
      _card(
        title: 'Teachers this month',
        action: const Text('vs last month',
            style: TextStyle(fontSize: 11, color: AppColors.textSecondary)),
        child: Column(children: [
          for (final t in _teachers)
            Padding(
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
                    Text('${_i(t['classes_this'])} classes ',
                        style: const TextStyle(
                            fontSize: 12, fontWeight: FontWeight.w600)),
                    _change(_i(t['classes_this']), _i(t['classes_last']),
                        asCount: true),
                  ]),
                  const SizedBox(height: 3),
                  Text(
                      t['attendance_this'] == null
                          ? 'attendance —'
                          : 'attendance ${_i(t['attendance_this'])}%',
                      style: const TextStyle(
                          fontSize: 11.5, color: AppColors.textSecondary)),
                ]),
              ]),
            ),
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
