import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../../../config/theme/app_colors.dart';

/// Who still owes, from any month — by month, and the students behind it.
class OwnerDuesScreen extends StatefulWidget {
  final Map dues;
  final bool show;
  final String? initialMonth;

  const OwnerDuesScreen(
      {super.key, required this.dues, required this.show, this.initialMonth});

  @override
  State<OwnerDuesScreen> createState() => _OwnerDuesScreenState();
}

double _d(dynamic v) => v is num ? v.toDouble() : double.tryParse('$v') ?? 0;
int _i(dynamic v) => v is num ? v.toInt() : int.tryParse('$v') ?? 0;

String _inr(double n) {
  var s = n.round().abs().toString();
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
  return '₹$s';
}

String _shortMonth(String p) {
  final bits = p.split(' ');
  return bits.length == 2 && bits[0].length >= 3
      ? '${bits[0].substring(0, 3)} ${bits[1].length == 4 ? bits[1].substring(2) : bits[1]}'
      : p;
}

class _OwnerDuesScreenState extends State<OwnerDuesScreen> {
  late bool _byStudent = widget.initialMonth != null;
  late String? _month = widget.initialMonth;
  bool _onlyLate = false;
  String _q = '';

  List<Map> get _months =>
      ((widget.dues['by_month'] as List?) ?? []).whereType<Map>().toList();

  List<Map> get _students {
    final needle = _q.trim().toLowerCase();
    final digits = needle.replaceAll(RegExp(r'\D'), '');
    return ((widget.dues['by_student'] as List?) ?? [])
        .whereType<Map>()
        .where((s) {
      final months = ((s['months'] as List?) ?? []).map((e) => '$e');
      if (_month != null && !months.contains(_month)) return false;
      if (_onlyLate && _d(s['overdue']) <= 0) return false;
      if (needle.isEmpty) return true;
      final hay = '${s['name']} ${s['user_id'] ?? ''} ${s['parent_name'] ?? ''}'
          .toLowerCase();
      return hay.contains(needle) ||
          (digits.length >= 4 && '${s['phone'] ?? ''}'.contains(digits));
    }).toList();
  }

  String _money(double n) => widget.show ? _inr(n) : '₹•••';

  Widget _stat(String label, String value, Color color, Color bg) => Expanded(
        child: Container(
          padding: const EdgeInsets.all(10),
          decoration:
              BoxDecoration(color: bg, borderRadius: BorderRadius.circular(12)),
          child:
              Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(label, style: TextStyle(fontSize: 11, color: color)),
            const SizedBox(height: 2),
            FittedBox(
              fit: BoxFit.scaleDown,
              alignment: Alignment.centerLeft,
              child: Text(value,
                  style: TextStyle(
                      fontSize: 16, fontWeight: FontWeight.w700, color: color)),
            ),
          ]),
        ),
      );

  @override
  Widget build(BuildContext context) {
    final d = widget.dues;
    return Scaffold(
      backgroundColor: AppColors.background,
      appBar: AppBar(title: const Text('Outstanding, all months')),
      body: Column(children: [
        Container(
          color: AppColors.surface,
          padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
          child: Column(children: [
            Row(children: [
              _stat('Outstanding', _money(_d(d['outstanding'])),
                  AppColors.textPrimary, AppColors.background),
              const SizedBox(width: 8),
              _stat('Overdue', _money(_d(d['overdue'])), AppColors.error,
                  AppColors.error.withValues(alpha: 0.08)),
              const SizedBox(width: 8),
              _stat(
                  'Students who owe',
                  d['active_students'] != null
                      ? '${_i(d['students'])} of ${_i(d['active_students'])}'
                      : '${_i(d['students'])}',
                  AppColors.textPrimary,
                  AppColors.background),
            ]),
            const SizedBox(height: 10),
            SegmentedButton<bool>(
              segments: const [
                ButtonSegment(value: false, label: Text('By month')),
                ButtonSegment(value: true, label: Text('By student')),
              ],
              selected: {_byStudent},
              showSelectedIcon: false,
              onSelectionChanged: (v) => setState(() => _byStudent = v.first),
            ),
          ]),
        ),
        Expanded(child: _byStudent ? _studentList() : _monthList()),
      ]),
    );
  }

  Widget _monthList() {
    final months = _months;
    if (months.isEmpty) {
      return const Center(child: Text('Nothing outstanding.'));
    }
    return ListView.separated(
      padding: const EdgeInsets.all(14),
      itemCount: months.length,
      separatorBuilder: (_, __) => const SizedBox(height: 8),
      itemBuilder: (_, i) {
        final m = months[i];
        final late = _d(m['overdue']) > 0;
        return Material(
          color: AppColors.surface,
          borderRadius: BorderRadius.circular(14),
          child: InkWell(
            borderRadius: BorderRadius.circular(14),
            onTap: () => setState(() {
              _month = '${m['period']}';
              _byStudent = true;
            }),
            child: Padding(
              padding: const EdgeInsets.all(14),
              child: Row(children: [
                Expanded(
                  child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text('${m['period']}',
                            style: const TextStyle(
                                fontWeight: FontWeight.w700, fontSize: 15)),
                        const SizedBox(height: 2),
                        Text(
                            '${_i(m['students'])} not paid${m['paid_students'] != null ? ' · ${_i(m['paid_students'])} paid' : ''} · ${_i(m['bills'])} bills',
                            style: const TextStyle(
                                fontSize: 12, color: AppColors.textSecondary)),
                      ]),
                ),
                Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
                  Text(_money(_d(m['amount'])),
                      style: TextStyle(
                          fontWeight: FontWeight.w700,
                          color:
                              late ? AppColors.error : AppColors.textPrimary)),
                  Text(late ? 'overdue' : 'not yet due',
                      style: const TextStyle(
                          fontSize: 11, color: AppColors.textSecondary)),
                ]),
                const SizedBox(width: 4),
                const Icon(Icons.chevron_right, color: AppColors.textSecondary),
              ]),
            ),
          ),
        );
      },
    );
  }

  Widget _studentList() {
    final list = _students;
    return Column(children: [
      Padding(
        padding: const EdgeInsets.fromLTRB(14, 12, 14, 4),
        child: TextField(
          onChanged: (v) => setState(() => _q = v),
          decoration: InputDecoration(
            isDense: true,
            prefixIcon: const Icon(Icons.search, size: 20),
            hintText: 'Search name, ID, parent, phone',
            filled: true,
            fillColor: AppColors.surface,
            border: OutlineInputBorder(
                borderRadius: BorderRadius.circular(12),
                borderSide: const BorderSide(color: AppColors.divider)),
          ),
        ),
      ),
      SizedBox(
        height: 44,
        child: ListView(
          scrollDirection: Axis.horizontal,
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
          children: [
            _chip('All months', _month == null,
                () => setState(() => _month = null)),
            for (final m in _months)
              _chip(_shortMonth('${m['period']}'), _month == '${m['period']}',
                  () => setState(() => _month = '${m['period']}')),
            const SizedBox(width: 6),
            _chip('Overdue only', _onlyLate,
                () => setState(() => _onlyLate = !_onlyLate),
                danger: true),
          ],
        ),
      ),
      Padding(
        padding: const EdgeInsets.fromLTRB(16, 2, 16, 6),
        child: Align(
          alignment: Alignment.centerLeft,
          child: Text(
              '${list.length} student${list.length == 1 ? '' : 's'}${_month != null ? " who haven't paid $_month" : ''}',
              style: const TextStyle(
                  fontSize: 12, color: AppColors.textSecondary)),
        ),
      ),
      Expanded(
        child: list.isEmpty
            ? const Center(child: Text('No one matches.'))
            : ListView.separated(
                padding: const EdgeInsets.fromLTRB(14, 0, 14, 20),
                itemCount: list.length,
                separatorBuilder: (_, __) => const SizedBox(height: 8),
                itemBuilder: (_, i) => _studentTile(list[i]),
              ),
      ),
    ]);
  }

  Widget _chip(String text, bool on, VoidCallback onTap,
          {bool danger = false}) =>
      Padding(
        padding: const EdgeInsets.only(right: 6),
        child: ChoiceChip(
          label: Text(text),
          selected: on,
          showCheckmark: false,
          onSelected: (_) => onTap(),
          selectedColor: danger ? AppColors.error : AppColors.primary,
          labelStyle: TextStyle(
              fontSize: 12,
              fontWeight: FontWeight.w600,
              color: on ? Colors.white : AppColors.textSecondary),
        ),
      );

  Widget _studentTile(Map s) {
    final months = ((s['months'] as List?) ?? []).map((e) => '$e').toList();
    final overdue = _d(s['overdue']);
    final phone = '${s['phone'] ?? ''}'.trim();
    final sub = [
      if (s['user_id'] != null) '${s['user_id']}',
      if ((s['parent_name'] ?? '').toString().isNotEmpty)
        'Parent: ${s['parent_name']}',
    ].join(' · ');
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
          color: AppColors.surface, borderRadius: BorderRadius.circular(14)),
      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Expanded(
          child:
              Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text('${s['name']}',
                style: const TextStyle(fontWeight: FontWeight.w700)),
            if (sub.isNotEmpty)
              Text(sub,
                  style: const TextStyle(
                      fontSize: 11.5, color: AppColors.textSecondary)),
            const SizedBox(height: 6),
            Wrap(spacing: 4, runSpacing: 4, children: [
              for (final p in months)
                Container(
                  padding:
                      const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
                  decoration: BoxDecoration(
                      color: p == _month
                          ? AppColors.primary.withValues(alpha: 0.12)
                          : AppColors.background,
                      borderRadius: BorderRadius.circular(20)),
                  child: Text(_shortMonth(p),
                      style: TextStyle(
                          fontSize: 10.5,
                          fontWeight: FontWeight.w600,
                          color: p == _month
                              ? AppColors.primary
                              : AppColors.textSecondary)),
                ),
            ]),
          ]),
        ),
        Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
          Text(_money(_d(s['amount'])),
              style: const TextStyle(fontWeight: FontWeight.w700)),
          if (overdue > 0)
            Text('${_money(overdue)} overdue',
                style: const TextStyle(
                    fontSize: 11,
                    fontWeight: FontWeight.w600,
                    color: AppColors.error)),
          Text('${months.length} month${months.length == 1 ? '' : 's'}',
              style: const TextStyle(
                  fontSize: 11, color: AppColors.textSecondary)),
          if (phone.isNotEmpty)
            InkWell(
              onTap: () => launchUrl(Uri(
                  scheme: 'tel',
                  path: phone.replaceAll(RegExp(r'[^\d+]'), ''))),
              child: Padding(
                padding: const EdgeInsets.only(top: 4),
                child: Row(mainAxisSize: MainAxisSize.min, children: [
                  const Icon(Icons.call, size: 13, color: AppColors.primary),
                  const SizedBox(width: 3),
                  Text(phone,
                      style: const TextStyle(
                          fontSize: 11.5,
                          fontWeight: FontWeight.w600,
                          color: AppColors.primary)),
                ]),
              ),
            ),
        ]),
      ]),
    );
  }
}
