import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useTheme } from '../../contexts/ThemeContext';
import AdminLayout from '../../components/admin/AdminLayout';
import AdminPageHeader from '../../components/admin/AdminPageHeader';
import { toast, toastError, promptDialog } from '../../components/common/feedback';
import {
    getAttendanceClasses, getAttendanceRoster, markAttendance, cancelClass,
    getMakeups, getAttendanceReport, getBatches,
    type AttendanceClass, type AttendanceRoster, type AttendanceReport, type AttendanceReportBatch,
} from '../../api';
import MakeupsPanel from '../../components/attendance/MakeupsPanel';
import AttendanceOverview from '../../components/attendance/AttendanceOverview';
import AttendanceByDay, { MakeupBadge } from '../../components/attendance/AttendanceByDay';
import type { Batch } from '../../types';

// Teachers mark their own classes in the app; this page is for the office:
// correcting a day, seeing the month, and giving back classes the academy
// cancelled.

// Local date (the admin is in India). toISOString() is UTC: before 05:30 it
// was still yesterday.
const todayIso = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const monthIso = () => todayIso().slice(0, 7);

const formatDate = (iso: string) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
    if (!m) return iso || '';
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
};

const formatTime = (value?: string) => {
    const m = /^(\d{1,2}):(\d{2})/.exec(value || '');
    if (!m) return '';
    const h = Number(m[1]);
    return `${h % 12 === 0 ? 12 : h % 12}:${m[2]} ${h < 12 ? 'AM' : 'PM'}`;
};

const STATUS_LABEL: Record<string, string> = {
    present: 'Present', absent: 'Absent', late: 'Late', excused: 'Excused',
};

type Tab = 'overview' | 'day' | 'summary' | 'month' | 'makeups';

const TeacherFrame: React.FC<{ children: React.ReactNode }> = ({ children }) => <div className="p-4 sm:p-6">{children}</div>;

// Also the teacher's "Mark attendance" page (teacher): only her own classes,
// the day view only, without the admin frame. ?batch=<id> opens that class.
const AttendancePage: React.FC<{ teacher?: boolean }> = ({ teacher = false }) => {
    const { theme } = useTheme();
    const dark = theme === 'dark';
    // ?tab=makeups opens the make-up list (the dashboards link to it).
    const [tab, setTab] = useState<Tab>(() => { const q = new URLSearchParams(window.location.search).get('tab'); return q === 'makeups' || q === 'overview' || q === 'summary' ? q : 'day'; });
    // ?date=YYYY-MM-DD opens that day (the dashboard links to missed days).
    const [date, setDate] = useState(() => {
        const q = new URLSearchParams(window.location.search).get('date');
        return q && /^\d{4}-\d{2}-\d{2}$/.test(q) ? q : todayIso();
    });
    const [classes, setClasses] = useState<AttendanceClass[]>([]);
    const autoOpened = useRef(false);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');

    const [roster, setRoster] = useState<AttendanceRoster | null>(null);
    const [marks, setMarks] = useState<Record<string, string>>({});
    // What the teacher taught today; families see it in the app.
    const [classNote, setClassNote] = useState('');
    const [saving, setSaving] = useState(false);

    const [batches, setBatches] = useState<Batch[]>([]);
    const [reportBatch, setReportBatch] = useState('');
    const [month, setMonth] = useState(monthIso());
    const [report, setReport] = useState<AttendanceReport | null>(null);
    // Monthly report: a calendar month, or any from–to range.
    const [rangeMode, setRangeMode] = useState<'month' | 'range'>('month');
    const [rangeFrom, setRangeFrom] = useState(() => `${monthIso()}-01`);
    const [rangeTo, setRangeTo] = useState(todayIso());

    const [openMakeups, setOpenMakeups] = useState(0);

    const card = `rounded-xl border p-4 ${dark ? 'bg-gray-800 border-gray-700' : 'bg-white border-gray-200'}`;
    const muted = dark ? 'text-gray-400' : 'text-gray-500';
    const strong = dark ? 'text-white' : 'text-gray-900';

    useEffect(() => { getBatches().then(setBatches).catch(() => {}); }, []);

    useEffect(() => {
        if (tab !== 'day') return;
        setLoading(true);
        setError('');
        getAttendanceClasses(date, !teacher)
            .then(list => {
                setClasses(list);
                const want = Number(new URLSearchParams(window.location.search).get('batch'));
                if (want && !autoOpened.current && list.some(c => Number(c.batch_id) === want)) {
                    autoOpened.current = true;
                    openRoster(want);
                }
            })
            .catch(e => setError(e.message))
            .finally(() => setLoading(false));
    }, [tab, date]);

    useEffect(() => {
        getMakeups().then(l => setOpenMakeups(l.filter(r => r.state !== 'done').length)).catch(() => {});
    }, []);

    const openRoster = async (batchId: number) => {
        setError('');
        try {
            const data = await getAttendanceRoster(String(batchId), date);
            setRoster(data);
            setClassNote(data.class_note || '');
            setMarks(Object.fromEntries(data.students.map(s => [s.id, s.status])));
        } catch (e) {
            setError(e instanceof Error ? e.message : 'Could not open the class');
        }
    };

    const save = async () => {
        if (!roster) return;
        setSaving(true);
        try {
            const result = await markAttendance(
                String(roster.batch.id), date,
                roster.students.map(s => ({ student_id: s.id, status: marks[s.id] || 'present' })),
                classNote.trim()
            );
            setRoster(null);
            setClasses(await getAttendanceClasses(date, !teacher));
            toast.success(result.notified ? `Attendance saved successfully. ${result.notified} parent(s) notified.` : 'Attendance saved successfully');
        } catch (e) {
            toastError(e, 'Could not save attendance');
        } finally {
            setSaving(false);
        }
    };

    const cancel = async (batchId: number, batchName: string) => {
        const reason = await promptDialog({
            title: `Cancel ${batchName} on ${formatDate(date)}?`,
            message: 'Every family in the batch is told the class is cancelled and that a make-up is owed.',
            label: 'Reason (shown to parents)',
            placeholder: 'e.g. Teacher unwell',
            defaultValue: '',
            multiline: true,
            confirmText: 'Yes, cancel class',
        });
        if (reason === null) return;
        try {
            await cancelClass(String(batchId), date, reason);
            setRoster(null);
            setClasses(await getAttendanceClasses(date, !teacher));
            setOpenMakeups(n => n + 1);
            toast.success(`${batchName} on ${formatDate(date)} cancelled. Families have been told.`);
        } catch (e) {
            toastError(e, 'Could not cancel the class');
        }
    };

    const runReport = async () => {
        if (!reportBatch) return;
        if (rangeMode === 'range' && (!rangeFrom || !rangeTo || rangeTo < rangeFrom)) { setError('Choose a valid from and to date.'); return; }
        setLoading(true);
        setError('');
        try {
            setReport(await getAttendanceReport(reportBatch, month, rangeMode === 'range' ? { from: rangeFrom, to: rangeTo } : undefined));
        } catch (e) {
            setError(e instanceof Error ? e.message : 'Could not build the report');
        } finally {
            setLoading(false);
        }
    };
    // Every batch section of the report (one for a single batch).
    const reportSections = useMemo<AttendanceReportBatch[]>(() => {
        if (!report) return [];
        if (report.batches) return report.batches;
        return [{ batch_id: Number(reportBatch), batch_name: batches.find(b => String(b.id) === String(reportBatch))?.name || 'Batch',
            sessions: report.sessions || [], students: report.students || [] }];
    }, [report, reportBatch, batches]);

    const csv = useMemo(() => {
        if (!report) return '';
        const head = ['Batch', 'Student', 'Classes', 'Present', 'Absent', 'Late', 'Excused', 'Attendance %'];
        const rows = reportSections.flatMap(sec => sec.students.map(s => [sec.batch_name, s.name, s.classes, s.present, s.absent, s.late, s.excused ?? 0, s.percentage ?? '']));
        const esc = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
        return [head, ...rows].map(r => r.map(esc).join(',')).join('\n');
    }, [report, reportSections]);

    const downloadCsv = () => {
        const blob = new Blob([csv], { type: 'text/csv' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `attendance-${report?.from || month}-${report?.to || ''}.csv`;
        a.click();
        URL.revokeObjectURL(url);
    };

    const statusPill = (status: string) => {
        const map: Record<string, string> = {
            held: 'bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300',
            cancelled: 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-300',
            makeup: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/30 dark:text-indigo-300',
            makeup_done: 'bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300',
            not_marked: 'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300',
        };
        const label: Record<string, string> = {
            held: 'Marked', cancelled: 'Cancelled', makeup: 'Make-up class', makeup_done: 'Make-up · marked', not_marked: 'Not marked',
        };
        return <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${map[status] || map.not_marked}`}>{label[status] || status}</span>;
    };

    const Frame = teacher ? TeacherFrame : AdminLayout;
    return (
        <Frame>
            {teacher
                ? <div className="mb-4"><h1 className={`text-2xl font-bold ${strong}`}>Mark attendance</h1><p className={`text-sm ${muted}`}>Your classes for the day. Parents are told when their child is absent.</p></div>
                : <AdminPageHeader title="Attendance" subtitle="Teachers mark their classes in the app; correct and review them here." />}

            <div className={`mb-4 flex gap-4 border-b ${dark ? 'border-gray-700' : 'border-gray-200'}`}>
                {((teacher
                    ? [['day', 'My classes'], ['makeups', 'Make-up classes']]
                    : [['day', 'Mark attendance'], ['summary', 'By day'], ['overview', 'Overview'], ['month', 'Monthly report'], ['makeups', 'Make-up classes']]) as [Tab, string][]).map(([id, label]) => (
                    <button
                        key={id}
                        onClick={() => setTab(id)}
                        className={`-mb-px border-b-2 px-1 py-2 text-sm font-medium transition-colors ${
                            tab === id
                                ? 'border-brand-primary text-brand-primary dark:border-indigo-400 dark:text-indigo-300'
                                : `border-transparent ${muted} hover:${strong}`
                        }`}
                    >
                        {label}
                        {id === 'makeups' && openMakeups > 0 && (
                            <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-800">{openMakeups}</span>
                        )}
                    </button>
                ))}
            </div>

            {error && <div className="mb-4 rounded-lg bg-red-50 p-3 text-red-700 dark:bg-red-900/20 dark:text-red-300">{error}</div>}

            {tab === 'day' && (
                <div className="space-y-4">
                    <div className={`${card} flex flex-wrap items-center gap-3`}>
                        <label className={`text-sm font-medium ${strong}`}>Date</label>
                        <input type="date" value={date} onChange={e => setDate(e.target.value)} className="form-input text-sm" />
                        <button onClick={() => setDate(todayIso())} className={`text-sm ${muted} underline`}>Today</button>
                        <span className={`text-sm ${muted}`}>{formatDate(date)}</span>
                    </div>

                    {loading ? (
                        <p className={muted}>Loading…</p>
                    ) : classes.length === 0 ? (
                        <p className={muted}>No classes scheduled on this day.</p>
                    ) : (
                        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                            {classes.map(c => (
                                <div key={c.batch_id} className={card}>
                                    <div className="flex items-start justify-between gap-2">
                                        <div className="min-w-0">
                                            <p className={`truncate font-medium ${strong}`}>{c.batch_name}</p>
                                            <p className={`text-xs ${muted}`}>
                                                {[formatTime(c.start_time), formatTime(c.end_time)].filter(Boolean).join(' – ')}
                                                {c.teacher_name ? ` · ${c.teacher_name}` : ''}
                                            </p>
                                            <p className={`text-xs ${muted}`}>{c.student_count} students</p>
                                        </div>
                                        {statusPill(c.status === 'makeup' && c.marked_at ? 'makeup_done' : c.status)}
                                    </div>
                                    {c.cancel_reason && <p className="mt-2 text-xs text-red-600 dark:text-red-400">{c.cancel_reason}</p>}
                                    {c.status === 'cancelled' ? (
                                        <button onClick={() => setTab('makeups')} className="mt-3 text-xs font-semibold text-indigo-600 hover:underline dark:text-indigo-300">
                                            Class off · see the make-up →
                                        </button>
                                    ) : (
                                    <div className="mt-3 flex gap-2">
                                        <button onClick={() => openRoster(c.batch_id)} className="rounded-md bg-brand-primary px-3 py-1.5 text-xs font-medium text-white hover:bg-brand-dark">
                                            {c.status === 'held' || c.marked_at && c.status === 'makeup' ? 'Edit attendance' : 'Mark attendance'}
                                        </button>
                                        {!teacher && c.status === 'not_marked' && (
                                            <button onClick={() => cancel(c.batch_id, c.batch_name)} className={`rounded-md border px-3 py-1.5 text-xs font-medium ${dark ? 'border-gray-600 text-gray-200' : 'border-gray-300 text-gray-700'}`}>
                                                Class off
                                            </button>
                                        )}
                                    </div>
                                    )}
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            )}

            {tab === 'summary' && !teacher && <AttendanceByDay />}

            {tab === 'overview' && !teacher && (
                <AttendanceOverview onOpenBatch={(batchId, month) => { setReportBatch(String(batchId)); setMonth(month); setTab('month'); }} />
            )}

            {tab === 'month' && (
                <div className="space-y-4">
                    <div className={`${card} flex flex-wrap items-end gap-3`}>
                        <div>
                            <label className={`mb-1 block text-xs font-medium ${muted}`}>Batch</label>
                            <select value={reportBatch} onChange={e => setReportBatch(e.target.value)} className="form-select text-sm">
                                <option value="">Choose a batch…</option>
                                <option value="all">All batches</option>
                                {batches.map(b => <option key={b.id} value={b.id}>{b.name} · {b.courseName}</option>)}
                            </select>
                        </div>
                        <div>
                            <label className={`mb-1 block text-xs font-medium ${muted}`}>Period</label>
                            <div className={`flex rounded-lg border p-0.5 ${dark ? 'border-gray-600' : 'border-gray-300'}`}>
                                {([['month', 'Month'], ['range', 'Date range']] as const).map(([k, l]) => (
                                    <button key={k} type="button" onClick={() => setRangeMode(k)} className={`rounded-md px-3 py-1.5 text-sm font-medium ${rangeMode === k ? 'bg-brand-primary text-white' : muted}`}>{l}</button>
                                ))}
                            </div>
                        </div>
                        {rangeMode === 'month' ? (
                            <div>
                                <label className={`mb-1 block text-xs font-medium ${muted}`}>Month</label>
                                <input type="month" value={month} onChange={e => setMonth(e.target.value)} className="form-input text-sm" />
                            </div>
                        ) : (
                            <>
                                <div>
                                    <label className={`mb-1 block text-xs font-medium ${muted}`}>From</label>
                                    <input type="date" value={rangeFrom} onChange={e => setRangeFrom(e.target.value)} className="form-input text-sm" />
                                </div>
                                <div>
                                    <label className={`mb-1 block text-xs font-medium ${muted}`}>To</label>
                                    <input type="date" value={rangeTo} min={rangeFrom} onChange={e => setRangeTo(e.target.value)} className="form-input text-sm" />
                                </div>
                            </>
                        )}
                        <button onClick={runReport} disabled={!reportBatch || loading} className="rounded-md bg-brand-primary px-4 py-2 text-sm font-medium text-white hover:bg-brand-dark disabled:opacity-50">
                            {loading ? 'Loading…' : 'Show'}
                        </button>
                        {report && <button onClick={downloadCsv} className={`rounded-md border px-3 py-2 text-sm ${dark ? 'border-gray-600 text-gray-200' : 'border-gray-300 text-gray-700'}`}>Download CSV</button>}
                    </div>

                    {report && reportSections.length === 0 && <p className={muted}>No classes or students in this period.</p>}
                    {report && reportSections.map(sec => (
                        <div key={sec.batch_id} className={`${card} overflow-x-auto`}>
                            <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
                                <p className={`font-semibold ${strong}`}>{sec.batch_name}{sec.course_name ? ` · ${sec.course_name}` : ''}{sec.teacher_name ? ` · ${sec.teacher_name}` : ''}</p>
                                <p className={`text-sm ${muted}`}>
                                    {formatDate(report.from)} – {formatDate(report.to)} · {sec.sessions.filter(s => s.status !== 'cancelled').length} classes held
                                    {sec.sessions.some(s => s.status === 'cancelled') && `, ${sec.sessions.filter(s => s.status === 'cancelled').length} cancelled`}
                                </p>
                            </div>
                            <table className="min-w-full text-sm">
                                <thead>
                                    <tr className={`text-left text-xs uppercase ${muted}`}>
                                        <th className="py-2 pr-4">Student</th>
                                        <th className="py-2 pr-4">Classes</th>
                                        <th className="py-2 pr-4">Present</th>
                                        <th className="py-2 pr-4">Absent</th>
                                        <th className="py-2 pr-4">Late</th>
                                        <th className="py-2 pr-4">Excused</th>
                                        <th className="py-2">Attendance</th>
                                    </tr>
                                </thead>
                                <tbody className={`divide-y ${dark ? 'divide-gray-700' : 'divide-gray-200'}`}>
                                    {sec.students.map(s => (
                                        <tr key={s.id}>
                                            <td className={`py-2 pr-4 font-medium ${strong}`}>{s.name}</td>
                                            <td className="py-2 pr-4">{s.classes}</td>
                                            <td className="py-2 pr-4 text-green-600 dark:text-green-400">{s.present}</td>
                                            <td className="py-2 pr-4 text-red-600 dark:text-red-400">{s.absent}</td>
                                            <td className="py-2 pr-4 text-amber-600 dark:text-amber-400">{s.late}</td>
                                            <td className={`py-2 pr-4 ${muted}`}>{s.excused || 0}</td>
                                            <td className={`py-2 font-medium ${s.percentage !== null && s.percentage < 75 ? 'text-amber-600 dark:text-amber-400' : strong}`}>
                                                {s.percentage === null ? '—' : `${s.percentage}%`}
                                            </td>
                                        </tr>
                                    ))}
                                    {sec.students.length === 0 && (
                                        <tr><td colSpan={7} className={`py-4 ${muted}`}>No students in this batch.</td></tr>
                                    )}
                                </tbody>
                            </table>
                        </div>
                    ))}
                </div>
            )}

            {tab === 'makeups' && (
                <MakeupsPanel canUndo={!teacher} canSchedule={!teacher} onCount={setOpenMakeups}
                    onChanged={() => { getAttendanceClasses(date, !teacher).then(setClasses).catch(() => {}); }} />
            )}

            {roster && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={() => setRoster(null)}>
                    <div className={`max-h-[85vh] w-full max-w-lg overflow-hidden rounded-2xl ${dark ? 'bg-gray-800' : 'bg-white'}`} onClick={e => e.stopPropagation()}>
                        <div className={`border-b p-4 ${dark ? 'border-gray-700' : 'border-gray-200'}`}>
                            <h3 className={`font-semibold ${strong}`}>{roster.batch.batch_name}</h3>
                            <p className={`text-xs ${muted}`}>{formatDate(date)} · {roster.students.length} students</p>
                        </div>
                        <div className="max-h-[55vh] overflow-y-auto p-4">
                            <label className={`mb-1 block text-xs font-medium ${muted}`} htmlFor="class-note">
                                Today's class
                            </label>
                            <textarea
                                id="class-note"
                                rows={2}
                                maxLength={1000}
                                value={classNote}
                                onChange={e => setClassNote(e.target.value)}
                                placeholder="What was taught today? e.g. Adavu practice — tatta adavu 1 to 5"
                                className="form-textarea mb-1 w-full text-sm"
                            />
                            <p className={`mb-3 text-xs ${muted}`}>Parents see this in the app.</p>
                            {roster.students.length === 0 && <p className={muted}>No students in this batch.</p>}
                            {roster.students.map(s => (
                                <div key={s.id} className={`flex items-center justify-between gap-3 border-b py-2 ${dark ? 'border-gray-700' : 'border-gray-100'}`}>
                                    <span className="min-w-0">
                                        <span className={strong}>{s.name}</span>
                                        {s.makeup && <MakeupBadge />}
                                        {s.makeup && s.makeup_for && <span className={`block text-xs ${muted}`}>for {s.makeup_for}</span>}
                                    </span>
                                    <div className="flex gap-1">
                                        {['present', 'late', 'absent'].map(status => (
                                            <button
                                                key={status}
                                                onClick={() => setMarks(prev => ({ ...prev, [s.id]: status }))}
                                                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                                                    (marks[s.id] || 'present') === status
                                                        ? status === 'present' ? 'bg-green-600 text-white'
                                                            : status === 'late' ? 'bg-amber-500 text-white' : 'bg-red-600 text-white'
                                                        : dark ? 'bg-gray-700 text-gray-300' : 'bg-gray-100 text-gray-600'
                                                }`}
                                            >
                                                {STATUS_LABEL[status]}
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            ))}
                        </div>
                        <div className={`flex justify-end gap-2 border-t p-4 ${dark ? 'border-gray-700' : 'border-gray-200'}`}>
                            <button onClick={() => setRoster(null)} className={`rounded-md border px-4 py-2 text-sm ${dark ? 'border-gray-600 text-gray-200' : 'border-gray-300 text-gray-700'}`}>Close</button>
                            <button onClick={save} disabled={saving || roster.students.length === 0} className="rounded-md bg-brand-primary px-4 py-2 text-sm font-medium text-white hover:bg-brand-dark disabled:opacity-50">
                                {saving ? 'Saving…' : 'Save attendance'}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </Frame>
    );
};

export default AttendancePage;
