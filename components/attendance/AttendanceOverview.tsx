import React, { useEffect, useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import { useTheme } from '../../contexts/ThemeContext';
import { getCourses, getLocations } from '../../api';
import type { Course, Location } from '../../types';

// Attendance across the academy for any period: the headline numbers, then
// the same figures per teacher, per batch and the students below the
// threshold. Built from the batch timetable (classes expected) and the
// sessions actually held, cancelled or left unmarked.

interface Tally { scheduled: number; held: number; cancelled: number; not_marked: number; upcoming: number; present: number; late: number; absent: number; excused: number; attendance_pct: number | null; marked_on_time_pct: number | null }
interface TeacherRow extends Tally { teacher_id: number | null; teacher_name: string; batches: number; students: number; low_students: number; makeups_owed: number }
interface BatchRow extends Tally { batch_id: number; batch_name: string; course_name: string | null; teacher_name: string | null; location_name: string | null; students: number; makeups_owed: number }
interface StudentRow { student_id: number; name: string; user_id: string | null; phone: string | null; parent_name: string | null; batches: string; teachers: string; classes: number; attended: number; absent: number; late: number; excused: number; percentage: number | null; missed_in_a_row: number }
interface Overview { from: string; to: string; threshold: number; today: string; totals: Tally; teachers: TeacherRow[]; batches: BatchRow[]; students: StudentRow[]; low: StudentRow[]; teacher_options: { id: number; name: string }[] }

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const presets = (): Record<string, [string, string]> => {
    const now = new Date();
    const first = (y: number, m: number) => iso(new Date(y, m, 1));
    const last = (y: number, m: number) => iso(new Date(y, m + 1, 0));
    return {
        this: [first(now.getFullYear(), now.getMonth()), iso(now)],
        last: [first(now.getFullYear(), now.getMonth() - 1), last(now.getFullYear(), now.getMonth() - 1)],
        three: [first(now.getFullYear(), now.getMonth() - 2), iso(now)],
    };
};
const pctClass = (p: number | null) => p == null ? 'text-gray-400' : p < 75 ? 'text-red-600 font-semibold' : p < 85 ? 'text-amber-600 font-semibold' : 'text-emerald-600 font-semibold';
const show = (p: number | null) => (p == null ? '—' : `${p}%`);
const toCsv = (name: string, head: string[], rows: (string | number | null)[][]) => {
    const esc = (v: string | number | null) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const blob = new Blob([[head, ...rows].map(r => r.map(esc).join(',')).join('\n')], { type: 'text/csv' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); URL.revokeObjectURL(a.href);
};

const AttendanceOverview: React.FC<{ onOpenBatch?: (batchId: number, month: string) => void }> = ({ onOpenBatch }) => {
    const { theme } = useTheme();
    const dark = theme === 'dark';
    const P = useMemo(presets, []);
    const [preset, setPreset] = useState<'this' | 'last' | 'three' | 'custom'>('this');
    const [from, setFrom] = useState(P.this[0]);
    const [to, setTo] = useState(P.this[1]);
    const [courseId, setCourseId] = useState('');
    const [locationId, setLocationId] = useState('');
    const [teacherId, setTeacherId] = useState('');
    const [threshold, setThreshold] = useState(75);
    const [courses, setCourses] = useState<Course[]>([]);
    const [locations, setLocations] = useState<Location[]>([]);
    const [data, setData] = useState<Overview | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const [tab, setTab] = useState<'teachers' | 'batches' | 'students'>('teachers');

    useEffect(() => {
        getCourses().then(list => setCourses(list.filter((c, i, a) => a.findIndex(x => x.name === c.name) === i))).catch(() => {});
        getLocations().then(setLocations).catch(() => {});
    }, []);
    const pick = (k: 'this' | 'last' | 'three') => { setPreset(k); setFrom(P[k][0]); setTo(P[k][1]); };

    useEffect(() => {
        if (!from || !to || to < from) return;
        setLoading(true); setError(null);
        const q = new URLSearchParams({ from, to, threshold: String(threshold) });
        if (courseId) q.set('course_id', courseId);
        if (locationId) q.set('location_id', locationId);
        if (teacherId) q.set('teacher_id', teacherId);
        fetch(`/api/attendance/overview?${q}`, { credentials: 'include' })
            .then(async r => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.message || 'Could not load.'); setData(d); })
            .catch(e => setError(e instanceof Error ? e.message : 'Could not load.'))
            .finally(() => setLoading(false));
    }, [from, to, courseId, locationId, teacherId, threshold]);

    const card = `rounded-xl border ${dark ? 'border-gray-700 bg-gray-800' : 'border-gray-200 bg-white'}`;
    const muted = dark ? 'text-gray-400' : 'text-gray-500';
    const strong = dark ? 'text-white' : 'text-gray-900';
    const select = 'form-select h-9 rounded-lg border-gray-300 py-1 pl-3 pr-8 text-sm dark:border-gray-600 dark:bg-gray-900 dark:text-white';
    const input = 'form-input h-9 rounded-lg border-gray-300 py-1 text-sm dark:border-gray-600 dark:bg-gray-900 dark:text-white';
    const chip = (on: boolean) => `rounded-full px-3 py-1 text-sm font-medium ${on ? 'bg-brand-primary text-white' : dark ? 'bg-gray-700 text-gray-200' : 'bg-gray-100 text-gray-700'}`;
    const th = `px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide ${muted}`;
    const td = 'px-3 py-2 align-top';
    const monthOf = (d: string) => d.slice(0, 7);
    const t = data?.totals;

    const exportBtn = (onClick: () => void) => (
        <button type="button" onClick={onClick} className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs ${dark ? 'border-gray-600 text-gray-200' : 'border-gray-300 text-gray-700'}`}><Download className="h-3.5 w-3.5" /> CSV</button>
    );

    return (
        <div className="space-y-4">
            <div className={`${card} flex flex-wrap items-center gap-2 p-3`}>
                {([['this', 'This month'], ['last', 'Last month'], ['three', 'Last 3 months']] as const).map(([k, l]) => <button key={k} type="button" className={chip(preset === k)} onClick={() => pick(k)}>{l}</button>)}
                <button type="button" className={chip(preset === 'custom')} onClick={() => setPreset('custom')}>Custom</button>
                {preset === 'custom' && (
                    <>
                        <input type="date" value={from} onChange={e => setFrom(e.target.value)} className={input} aria-label="From" />
                        <span className={muted}>to</span>
                        <input type="date" value={to} min={from} onChange={e => setTo(e.target.value)} className={input} aria-label="To" />
                    </>
                )}
                <span className="mx-1 hidden h-6 w-px bg-gray-300 sm:block dark:bg-gray-600" />
                <select value={courseId} onChange={e => setCourseId(e.target.value)} className={select} aria-label="Course"><option value="">All courses</option>{courses.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
                {locations.length > 0 && <select value={locationId} onChange={e => setLocationId(e.target.value)} className={select} aria-label="Location"><option value="">All locations</option>{locations.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}</select>}
                <select value={teacherId} onChange={e => setTeacherId(e.target.value)} className={select} aria-label="Teacher"><option value="">All teachers</option>{data?.teacher_options.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}</select>
                <label className={`ml-auto flex items-center gap-1 text-xs ${muted}`}>Low below
                    <select value={threshold} onChange={e => setThreshold(Number(e.target.value))} className={`${select} h-8`}>{[60, 70, 75, 80, 90].map(v => <option key={v} value={v}>{v}%</option>)}</select>
                </label>
            </div>

            {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
                {[
                    ['Classes scheduled', t?.scheduled, strong], ['Held', t?.held, 'text-emerald-600'], ['Cancelled', t?.cancelled, 'text-amber-600'],
                    ['Not marked', t?.not_marked, (t?.not_marked || 0) > 0 ? 'text-red-600' : strong],
                    ['Attendance', t ? show(t.attendance_pct) : '—', t ? pctClass(t.attendance_pct) : muted],
                    ['Marked on time', t ? show(t.marked_on_time_pct) : '—', strong],
                ].map(([label, value, cls]) => (
                    <div key={label as string} className={`${card} px-3 py-3`}>
                        <p className={`text-xs font-medium uppercase tracking-wide ${muted}`}>{label as string}</p>
                        <p className={`mt-1 text-2xl font-semibold tabular-nums ${cls as string}`}>{loading && !data ? '…' : (value as React.ReactNode) ?? '—'}</p>
                    </div>
                ))}
            </div>
            {t && <p className={`text-xs ${muted}`}>{data!.from} to {data!.to} · excused (approved leave) is counted as neither present nor absent · "marked on time" = marked on the day of the class.</p>}

            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex gap-2">
                    {([['teachers', `By teacher${data ? ` · ${data.teachers.length}` : ''}`], ['batches', `By batch${data ? ` · ${data.batches.length}` : ''}`], ['students', `Below ${threshold}%${data ? ` · ${data.low.length}` : ''}`]] as const)
                        .map(([k, l]) => <button key={k} type="button" className={chip(tab === k)} onClick={() => setTab(k)}>{l}</button>)}
                </div>
                {data && tab === 'teachers' && exportBtn(() => toCsv(`attendance-by-teacher-${data.from}-${data.to}.csv`, ['Teacher', 'Batches', 'Students', 'Scheduled', 'Held', 'Cancelled', 'Not marked', 'Marked on time %', 'Attendance %', 'Below threshold', 'Make-ups owed'], data.teachers.map(r => [r.teacher_name, r.batches, r.students, r.scheduled, r.held, r.cancelled, r.not_marked, r.marked_on_time_pct, r.attendance_pct, r.low_students, r.makeups_owed])))}
                {data && tab === 'batches' && exportBtn(() => toCsv(`attendance-by-batch-${data.from}-${data.to}.csv`, ['Batch', 'Course', 'Teacher', 'Students', 'Scheduled', 'Held', 'Cancelled', 'Not marked', 'Attendance %', 'Make-ups owed'], data.batches.map(r => [r.batch_name, r.course_name, r.teacher_name, r.students, r.scheduled, r.held, r.cancelled, r.not_marked, r.attendance_pct, r.makeups_owed])))}
                {data && tab === 'students' && exportBtn(() => toCsv(`attendance-low-${data.from}-${data.to}.csv`, ['Student', 'ID', 'Batches', 'Teachers', 'Classes', 'Attended', 'Absent', 'Late', 'Excused', 'Attendance %', 'Missed in a row', 'Phone', 'Parent'], data.low.map(r => [r.name, r.user_id, r.batches, r.teachers, r.classes, r.attended, r.absent, r.late, r.excused, r.percentage, r.missed_in_a_row, r.phone, r.parent_name])))}
            </div>

            {data && (
                <div className={`${card} overflow-x-auto`}>
                    <table className="w-full text-sm">
                        {tab === 'teachers' && (
                            <>
                                <thead className={dark ? 'bg-gray-900/40' : 'bg-gray-50'}><tr>{['Teacher', 'Batches', 'Students', 'Scheduled', 'Held', 'Cancelled', 'Not marked', 'Marked on time', 'Attendance', `Below ${threshold}%`, 'Make-ups owed'].map(h => <th key={h} className={th}>{h}</th>)}</tr></thead>
                                <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                                    {data.teachers.map(r => (
                                        <tr key={r.teacher_id ?? 'none'} className={`${dark ? 'hover:bg-gray-700/40' : 'hover:bg-gray-50'} cursor-pointer`} onClick={() => setTeacherId(r.teacher_id ? String(r.teacher_id) : '')}>
                                            <td className={`${td} font-medium ${strong}`}>{r.teacher_name}</td>
                                            <td className={td}>{r.batches}</td><td className={td}>{r.students}</td><td className={td}>{r.scheduled}</td>
                                            <td className={`${td} text-emerald-600`}>{r.held}</td><td className={`${td} ${r.cancelled ? 'text-amber-600' : ''}`}>{r.cancelled}</td>
                                            <td className={`${td} ${r.not_marked ? 'text-red-600 font-semibold' : ''}`}>{r.not_marked}</td>
                                            <td className={`${td} ${pctClass(r.marked_on_time_pct)}`}>{show(r.marked_on_time_pct)}</td>
                                            <td className={`${td} ${pctClass(r.attendance_pct)}`}>{show(r.attendance_pct)}</td>
                                            <td className={`${td} ${r.low_students ? 'text-amber-600' : ''}`}>{r.low_students}</td>
                                            <td className={`${td} ${r.makeups_owed ? 'text-amber-600' : ''}`}>{r.makeups_owed}</td>
                                        </tr>
                                    ))}
                                    {data.teachers.length === 0 && <tr><td colSpan={11} className={`px-3 py-8 text-center ${muted}`}>No classes in this period.</td></tr>}
                                </tbody>
                            </>
                        )}
                        {tab === 'batches' && (
                            <>
                                <thead className={dark ? 'bg-gray-900/40' : 'bg-gray-50'}><tr>{['Batch', 'Course', 'Teacher', 'Students', 'Scheduled', 'Held', 'Cancelled', 'Not marked', 'Attendance', 'Make-ups owed'].map(h => <th key={h} className={th}>{h}</th>)}</tr></thead>
                                <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                                    {data.batches.map(r => (
                                        <tr key={r.batch_id} className={`${dark ? 'hover:bg-gray-700/40' : 'hover:bg-gray-50'} ${onOpenBatch ? 'cursor-pointer' : ''}`} onClick={() => onOpenBatch?.(r.batch_id, monthOf(data.to))} title="Open the monthly report">
                                            <td className={`${td} font-medium ${strong}`}>{r.batch_name}</td>
                                            <td className={td}>{r.course_name}</td><td className={td}>{r.teacher_name || '—'}</td><td className={td}>{r.students}</td>
                                            <td className={td}>{r.scheduled}</td><td className={`${td} text-emerald-600`}>{r.held}</td>
                                            <td className={`${td} ${r.cancelled ? 'text-amber-600' : ''}`}>{r.cancelled}</td>
                                            <td className={`${td} ${r.not_marked ? 'text-red-600 font-semibold' : ''}`}>{r.not_marked}</td>
                                            <td className={`${td} ${pctClass(r.attendance_pct)}`}>{show(r.attendance_pct)}</td>
                                            <td className={`${td} ${r.makeups_owed ? 'text-amber-600' : ''}`}>{r.makeups_owed}</td>
                                        </tr>
                                    ))}
                                    {data.batches.length === 0 && <tr><td colSpan={10} className={`px-3 py-8 text-center ${muted}`}>No classes in this period.</td></tr>}
                                </tbody>
                            </>
                        )}
                        {tab === 'students' && (
                            <>
                                <thead className={dark ? 'bg-gray-900/40' : 'bg-gray-50'}><tr>{['Student', 'Batch · teacher', 'Classes', 'Attended', 'Absent', 'Attendance', 'Missed in a row', 'Phone'].map(h => <th key={h} className={th}>{h}</th>)}</tr></thead>
                                <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                                    {data.low.map(r => (
                                        <tr key={r.student_id}>
                                            <td className={td}><span className={`block font-medium ${strong}`}>{r.name}</span><span className={`block text-xs ${muted}`}>{r.user_id}{r.parent_name ? ` · ${r.parent_name}` : ''}</span></td>
                                            <td className={td}><span className="block">{r.batches}</span><span className={`block text-xs ${muted}`}>{r.teachers}</span></td>
                                            <td className={td}>{r.classes}{r.excused ? <span className={`block text-xs ${muted}`}>+{r.excused} excused</span> : null}</td>
                                            <td className={td}>{r.attended}</td><td className={`${td} text-red-600`}>{r.absent}</td>
                                            <td className={`${td} ${pctClass(r.percentage)}`}>{show(r.percentage)}</td>
                                            <td className={`${td} ${r.missed_in_a_row >= 3 ? 'text-red-600 font-semibold' : ''}`}>{r.missed_in_a_row || '—'}</td>
                                            <td className={td}>{r.phone ? <a href={`tel:${r.phone}`} className="text-indigo-600 hover:underline">{r.phone}</a> : '—'}</td>
                                        </tr>
                                    ))}
                                    {data.low.length === 0 && <tr><td colSpan={8} className={`px-3 py-8 text-center ${muted}`}>Nobody below {threshold}% in this period.</td></tr>}
                                </tbody>
                            </>
                        )}
                    </table>
                </div>
            )}
        </div>
    );
};

export default AttendanceOverview;
