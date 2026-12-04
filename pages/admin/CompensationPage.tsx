import React, { useEffect, useMemo, useState } from 'react';
import { Repeat } from 'lucide-react';
import AdminLayout from '../../components/admin/AdminLayout';
import AdminPageHeader from '../../components/admin/AdminPageHeader';
import MakeupsPanel, { makeupDay, makeupTime } from '../../components/attendance/MakeupsPanel';
import { useTheme } from '../../contexts/ThemeContext';
import { cancelClass, scheduleMakeup } from '../../api';
import { listBatches, listStudents, type AdminBatch, type AdminStudent } from '../../services/batchAdminApi';

// Compensation: giving back classes.
// - Student make-ups: one absent student joins another batch's class on a later
//   day (any batch; same course offered first). The family and that batch's
//   teacher are told.
// - Batch make-ups: the academy calls a whole class off and owes (or fixes
//   straight away) a make-up for the batch. Families are told.

interface Absence { student_id: number; student_name: string; user_id?: string; phone?: string; session_id: number; date: string; batch_id: number; batch_name: string; course_name?: string | null; course_id?: number | null }
interface StudentMakeup {
    id: number; student_id: number; student_name: string; status: 'scheduled' | 'attended' | 'absent'; note?: string | null; created_by_name?: string | null;
    missed_session_id?: number | null; missed_date?: string | null; missed_batch?: string | null;
    batch_id: number; batch_name: string; course_name?: string | null; teacher_name?: string | null; makeup_date: string; start_time?: string | null; end_time?: string | null;
}
interface MakeupOption { batch_id: number; batch_name: string; course_id: number | null; course_name: string | null; teacher_name: string | null; mode: string | null; date: string; day: string; start_time: string; end_time: string; students: number; same_course: boolean }

const api = async (url: string, init?: RequestInit) => {
    const r = await fetch(url, { credentials: 'include', ...init, headers: init?.body ? { 'Content-Type': 'application/json' } : undefined });
    const body = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(body.message || body.error || `Request failed (${r.status})`);
    return body;
};

const localToday = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const timeRange = (s?: string | null, e?: string | null) => s ? `${makeupTime(s)}${e ? `–${makeupTime(e)}` : ''}` : '';

const STATUS_STYLE: Record<string, string> = {
    scheduled: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/30 dark:text-indigo-300',
    attended: 'bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300',
    absent: 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-300',
};
const STATUS_LABEL: Record<string, string> = { scheduled: 'Scheduled', attended: 'Attended', absent: 'Absent' };

// Who the make-up is for: from a recorded absence, or any student picked by name.
type Target = { student_id: number; student_name: string; course_id: number | null; course_name?: string | null; missed_session_id?: number; missed_date?: string; missed_batch?: string };

const ArrangeDialog: React.FC<{ target: Target | null; onClose: () => void; onSaved: (msg: string) => void }> = ({ target, onClose, onSaved }) => {
    const { theme } = useTheme();
    const dark = theme === 'dark';
    const muted = dark ? 'text-gray-400' : 'text-gray-500';
    const strong = dark ? 'text-white' : 'text-gray-900';
    const outline = `rounded-md border px-4 py-2 text-sm ${dark ? 'border-gray-600 text-gray-200' : 'border-gray-300 text-gray-700'}`;

    // Free arrangement: pick the student first.
    const [students, setStudents] = useState<AdminStudent[] | null>(null);
    const [batches, setBatches] = useState<AdminBatch[]>([]);
    const [query, setQuery] = useState('');
    const [picked, setPicked] = useState<Target | null>(target);
    const [missedDate, setMissedDate] = useState('');

    const [options, setOptions] = useState<MakeupOption[] | null>(null);
    const [sameOnly, setSameOnly] = useState(true);
    const [choice, setChoice] = useState<string>('');
    const [note, setNote] = useState('');
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');

    useEffect(() => {
        if (target) return;
        listStudents().then(setStudents).catch(e => setError(e.message));
        listBatches().then(setBatches).catch(() => {});
    }, [target]);

    useEffect(() => {
        if (!picked) return;
        setOptions(null); setChoice(''); setError('');
        const q = new URLSearchParams({ student_id: String(picked.student_id) });
        if (picked.course_id) q.set('course_id', String(picked.course_id));
        api(`/api/student-makeups/options?${q}`)
            .then((list: MakeupOption[]) => { setOptions(list); setSameOnly(list.some(o => o.same_course)); })
            .catch(e => setError(e.message));
    }, [picked?.student_id, picked?.course_id]);

    // The courses a student is in (from the batches they belong to).
    const coursesOf = (id: number) => {
        const seen = new Map<number, string>();
        batches.filter(b => b.studentIds.includes(id) && b.courseId).forEach(b => seen.set(b.courseId!, b.courseName));
        return [...seen.entries()];
    };
    const pickStudent = (s: AdminStudent) => {
        const courses = coursesOf(s.id);
        setPicked({ student_id: s.id, student_name: s.name, course_id: courses[0]?.[0] ?? null, course_name: courses[0]?.[1] ?? null });
    };

    const matches = useMemo(() => {
        const q = query.trim().toLowerCase();
        if (!students || q.length < 2) return [];
        return students.filter(s => s.name.toLowerCase().includes(q) || s.userId.toLowerCase().includes(q) || s.phone.includes(q)).slice(0, 8);
    }, [students, query]);

    const shown = (options || []).filter(o => !sameOnly || o.same_course);
    const byDate = useMemo(() => {
        const groups: { date: string; day: string; rows: MakeupOption[] }[] = [];
        [...shown].sort((a, b) => a.date.localeCompare(b.date) || Number(b.same_course) - Number(a.same_course) || a.start_time.localeCompare(b.start_time))
            .forEach(o => {
                const g = groups.find(x => x.date === o.date);
                if (g) g.rows.push(o); else groups.push({ date: o.date, day: o.day, rows: [o] });
            });
        return groups;
    }, [shown]);
    const keyOf = (o: MakeupOption) => `${o.batch_id}|${o.date}`;
    const selected = shown.find(o => keyOf(o) === choice);

    const save = async () => {
        if (!picked || !selected) return;
        setSaving(true); setError('');
        try {
            await api('/api/student-makeups', {
                method: 'POST',
                body: JSON.stringify({
                    student_id: picked.student_id, batch_id: selected.batch_id, date: selected.date,
                    ...(picked.missed_session_id ? { missed_session_id: picked.missed_session_id } : missedDate ? { missed_date: missedDate } : {}),
                    ...(note.trim() ? { note: note.trim() } : {}),
                }),
            });
            onSaved(`Make-up arranged for ${picked.student_name}: ${selected.batch_name}, ${makeupDay(selected.date)}. The family and the teacher have been told.`);
        } catch (e) {
            setError(e instanceof Error ? e.message : 'Could not arrange the make-up');
        } finally { setSaving(false); }
    };

    const courses = picked && !target ? coursesOf(picked.student_id) : [];

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={onClose}>
            <div className={`flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl ${dark ? 'bg-gray-800' : 'bg-white'}`} onClick={e => e.stopPropagation()}>
                <div className={`border-b p-4 ${dark ? 'border-gray-700' : 'border-gray-200'}`}>
                    <h3 className={`font-semibold ${strong}`}>Arrange a make-up{picked ? ` · ${picked.student_name}` : ''}</h3>
                    <p className={`text-xs ${muted}`}>
                        {picked?.missed_date ? `Missed ${makeupDay(picked.missed_date)}${picked.missed_batch ? ` · ${picked.missed_batch}` : ''}. ` : ''}
                        The student joins another batch's class. The family and that batch's teacher are told.
                    </p>
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto p-4">
                    {error && <div className="mb-3 rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-900/20 dark:text-red-300">{error}</div>}

                    {!target && (
                        <div className="mb-4 space-y-2">
                            {!picked ? (
                                <>
                                    <label className={`block text-xs font-medium ${muted}`}>Student
                                        <input autoFocus value={query} onChange={e => setQuery(e.target.value)} placeholder={students ? 'Type a name, ID or phone…' : 'Loading students…'} className="form-input mt-1 w-full text-sm" />
                                    </label>
                                    {matches.map(s => (
                                        <button key={s.id} type="button" onClick={() => pickStudent(s)} className={`block w-full rounded-lg border px-3 py-2 text-left text-sm ${dark ? 'border-gray-700 hover:bg-gray-700' : 'border-gray-200 hover:bg-gray-50'}`}>
                                            <span className={`font-medium ${strong}`}>{s.name}</span>
                                            <span className={`ml-2 text-xs ${muted}`}>{[s.userId, s.courses.join(', ')].filter(Boolean).join(' · ')}</span>
                                        </button>
                                    ))}
                                    {students && query.trim().length >= 2 && matches.length === 0 && <p className={`text-sm ${muted}`}>No student matches.</p>}
                                </>
                            ) : (
                                <div className="flex flex-wrap items-end gap-3">
                                    <div className={`text-sm ${strong}`}>
                                        <span className="font-medium">{picked.student_name}</span>
                                        <button type="button" onClick={() => { setPicked(null); setOptions(null); }} className={`ml-2 text-xs underline ${muted}`}>change</button>
                                    </div>
                                    {courses.length > 1 && (
                                        <label className={`text-xs font-medium ${muted}`}>Course
                                            <select value={picked.course_id ?? ''} onChange={e => setPicked(p => p && ({ ...p, course_id: Number(e.target.value) || null, course_name: courses.find(c => String(c[0]) === e.target.value)?.[1] }))} className="form-select mt-1 block text-sm">
                                                {courses.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                                            </select>
                                        </label>
                                    )}
                                    <label className={`text-xs font-medium ${muted}`}>Missed class date (optional)
                                        <input type="date" max={localToday()} value={missedDate} onChange={e => setMissedDate(e.target.value)} className="form-input mt-1 block text-sm" />
                                    </label>
                                </div>
                            )}
                        </div>
                    )}

                    {picked && (
                        options === null ? <p className={`text-sm ${muted}`}>Loading classes…</p> : (
                            <>
                                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                                    <p className={`text-sm font-medium ${strong}`}>Pick the class to join (next 14 days)</p>
                                    {options.some(o => o.same_course) && (
                                        <label className={`flex items-center gap-2 text-xs ${muted}`}>
                                            <input type="checkbox" checked={sameOnly} onChange={e => setSameOnly(e.target.checked)} className="form-checkbox" />
                                            Only {picked.course_name || options.find(o => o.same_course)?.course_name || 'same course'} classes
                                        </label>
                                    )}
                                </div>
                                {byDate.length === 0 && <p className={`text-sm ${muted}`}>No classes to join in the next 14 days.</p>}
                                <div className="space-y-3">
                                    {byDate.map(g => (
                                        <div key={g.date}>
                                            <p className={`mb-1 text-xs font-semibold uppercase tracking-wide ${muted}`}>{makeupDay(g.date)}</p>
                                            <div className="space-y-1">
                                                {g.rows.map(o => (
                                                    <label key={keyOf(o)} className={`flex cursor-pointer items-center gap-3 rounded-lg border px-3 py-2 text-sm ${choice === keyOf(o) ? 'border-brand-primary ring-1 ring-brand-primary' : dark ? 'border-gray-700' : 'border-gray-200'}`}>
                                                        <input type="radio" name="makeup-option" checked={choice === keyOf(o)} onChange={() => setChoice(keyOf(o))} className="form-radio" />
                                                        <span className="min-w-0 flex-1">
                                                            <span className={`font-medium ${strong}`}>{o.batch_name}</span>
                                                            {o.same_course && <span className="ml-2 rounded-full bg-green-100 px-2 py-0.5 text-xs font-medium text-green-800 dark:bg-green-900/30 dark:text-green-300">Same course</span>}
                                                            <span className={`block text-xs ${muted}`}>
                                                                {[timeRange(o.start_time, o.end_time), o.course_name, o.teacher_name, o.mode, `${o.students} students`].filter(Boolean).join(' · ')}
                                                            </span>
                                                        </span>
                                                    </label>
                                                ))}
                                            </div>
                                        </div>
                                    ))}
                                </div>
                                <label className={`mt-4 block text-xs font-medium ${muted}`}>Note (optional)
                                    <input value={note} maxLength={300} onChange={e => setNote(e.target.value)} placeholder="e.g. Please come 10 minutes early" className="form-input mt-1 w-full text-sm" />
                                </label>
                            </>
                        )
                    )}
                </div>
                <div className={`flex justify-end gap-2 border-t p-4 ${dark ? 'border-gray-700' : 'border-gray-200'}`}>
                    <button onClick={onClose} className={outline}>Close</button>
                    <button onClick={save} disabled={saving || !selected} className="rounded-md bg-brand-primary px-4 py-2 text-sm font-medium text-white hover:bg-brand-dark disabled:opacity-50">
                        {saving ? 'Saving…' : 'Save make-up'}
                    </button>
                </div>
            </div>
        </div>
    );
};

const StudentMakeupsTab: React.FC = () => {
    const { theme } = useTheme();
    const dark = theme === 'dark';
    const card = `rounded-xl border p-4 ${dark ? 'bg-gray-800 border-gray-700' : 'bg-white border-gray-200'}`;
    const muted = dark ? 'text-gray-400' : 'text-gray-500';
    const strong = dark ? 'text-white' : 'text-gray-900';
    const outline = `rounded-md border px-3 py-1.5 text-sm font-medium ${dark ? 'border-gray-600 text-gray-200 hover:bg-gray-700' : 'border-gray-300 text-gray-700 hover:bg-gray-50'}`;

    const [absences, setAbsences] = useState<Absence[] | null>(null);
    const [arranged, setArranged] = useState<StudentMakeup[] | null>(null);
    const [dialog, setDialog] = useState<{ target: Target | null } | null>(null);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [busy, setBusy] = useState<number | null>(null);

    const load = async () => {
        try {
            const [a, m] = await Promise.all([api('/api/student-makeups/absences'), api('/api/student-makeups?state=open')]);
            setAbsences(a); setArranged(m);
        } catch (e) { setError(e instanceof Error ? e.message : 'Could not load make-ups'); }
    };
    useEffect(() => { load(); }, []);

    const cancel = async (m: StudentMakeup) => {
        if (!window.confirm(`Cancel ${m.student_name}'s make-up in ${m.batch_name} on ${makeupDay(m.makeup_date)}?`)) return;
        setBusy(m.id); setError(''); setNotice('');
        try { await api(`/api/student-makeups/${m.id}`, { method: 'DELETE' }); setNotice('Make-up cancelled.'); await load(); }
        catch (e) { setError(e instanceof Error ? e.message : 'Could not cancel the make-up'); }
        finally { setBusy(null); }
    };

    return (
        <div className="space-y-4">
            {error && <div className="rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-900/20 dark:text-red-300">{error}</div>}
            {notice && <div className="rounded-lg bg-green-50 p-3 text-sm text-green-800 dark:bg-green-900/20 dark:text-green-300">{notice}</div>}

            <section className={card}>
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div>
                        <h2 className={`font-semibold ${strong}`}>Absent — needs a make-up</h2>
                        <p className={`text-xs ${muted}`}>Absences in the last 30 days with no make-up arranged yet.</p>
                    </div>
                    <button onClick={() => { setNotice(''); setDialog({ target: null }); }} className={outline}>Arrange for any student</button>
                </div>
                {absences === null ? <p className={`text-sm ${muted}`}>Loading…</p>
                    : absences.length === 0 ? <p className={`text-sm ${muted}`}>No absences waiting for a make-up.</p> : (
                    <ul className={`divide-y ${dark ? 'divide-gray-700' : 'divide-gray-100'}`}>
                        {absences.map(a => (
                            <li key={`${a.session_id}-${a.student_id}`} className="flex flex-wrap items-center justify-between gap-3 py-2">
                                <div className="min-w-0">
                                    <p className={`font-medium ${strong}`}>{a.student_name}{a.user_id && <span className={`ml-2 text-xs font-normal ${muted}`}>{a.user_id}</span>}</p>
                                    <p className={`text-xs ${muted}`}>Missed {makeupDay(a.date)} · {a.batch_name}{a.course_name ? ` · ${a.course_name}` : ''}</p>
                                </div>
                                <button onClick={() => { setNotice(''); setDialog({ target: { student_id: a.student_id, student_name: a.student_name, course_id: a.course_id ?? null, course_name: a.course_name, missed_session_id: a.session_id, missed_date: a.date, missed_batch: a.batch_name } }); }}
                                    className="rounded-md bg-brand-primary px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-dark">Arrange</button>
                            </li>
                        ))}
                    </ul>
                )}
            </section>

            <section className={card}>
                <h2 className={`mb-3 font-semibold ${strong}`}>Arranged</h2>
                {arranged === null ? <p className={`text-sm ${muted}`}>Loading…</p>
                    : arranged.length === 0 ? <p className={`text-sm ${muted}`}>No make-ups arranged.</p> : (
                    <ul className={`divide-y ${dark ? 'divide-gray-700' : 'divide-gray-100'}`}>
                        {arranged.map(m => (
                            <li key={m.id} className="flex flex-wrap items-start justify-between gap-3 py-2">
                                <div className="flex min-w-0 gap-3">
                                    <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-indigo-100 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300"><Repeat className="h-4 w-4" /></span>
                                    <div className="min-w-0">
                                        <div className="flex flex-wrap items-center gap-2">
                                            <p className={`font-medium ${strong}`}>{m.student_name}</p>
                                            <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_STYLE[m.status] || STATUS_STYLE.scheduled}`}>{STATUS_LABEL[m.status] || m.status}</span>
                                        </div>
                                        <p className={`text-sm ${strong}`}>Joins {m.batch_name} · {makeupDay(m.makeup_date)}{m.start_time ? `, ${timeRange(m.start_time, m.end_time)}` : ''}</p>
                                        <p className={`text-xs ${muted}`}>
                                            {m.missed_date ? `For ${makeupDay(m.missed_date)}${m.missed_batch ? ` · ${m.missed_batch}` : ''}` : 'Not tied to a recorded absence'}
                                            {m.teacher_name ? ` · Teacher ${m.teacher_name}` : ''}
                                            {m.created_by_name ? ` · by ${m.created_by_name}` : ''}
                                        </p>
                                        {m.note && <p className={`text-xs ${muted}`}>Note: {m.note}</p>}
                                    </div>
                                </div>
                                {m.status === 'scheduled' && (
                                    <button onClick={() => cancel(m)} disabled={busy === m.id} className={outline}>{busy === m.id ? 'Cancelling…' : 'Cancel'}</button>
                                )}
                            </li>
                        ))}
                    </ul>
                )}
            </section>

            {dialog && (
                <ArrangeDialog target={dialog.target} onClose={() => setDialog(null)}
                    onSaved={msg => { setDialog(null); setNotice(msg); load(); }} />
            )}
        </div>
    );
};

const BatchOffForm: React.FC<{ onDone: () => void }> = ({ onDone }) => {
    const { theme } = useTheme();
    const dark = theme === 'dark';
    const card = `rounded-xl border p-4 ${dark ? 'bg-gray-800 border-gray-700' : 'bg-white border-gray-200'}`;
    const muted = dark ? 'text-gray-400' : 'text-gray-500';
    const strong = dark ? 'text-white' : 'text-gray-900';

    const [batches, setBatches] = useState<AdminBatch[]>([]);
    const [batchId, setBatchId] = useState('');
    const [date, setDate] = useState(localToday());
    const [reason, setReason] = useState('');
    const [withMakeup, setWithMakeup] = useState(false);
    const [mDate, setMDate] = useState('');
    const [mStart, setMStart] = useState('');
    const [mEnd, setMEnd] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');

    useEffect(() => { listBatches().then(l => setBatches([...l].sort((a, b) => a.name.localeCompare(b.name)))).catch(e => setError(e.message)); }, []);

    const submit = async (e: React.FormEvent) => {
        e.preventDefault();
        setError(''); setNotice('');
        const batch = batches.find(b => String(b.id) === batchId);
        if (!batch || !date) { setError('Choose the batch and the date.'); return; }
        if (withMakeup) {
            if (!mDate) { setError('Pick the date of the make-up class, or untick "Schedule the make-up now".'); return; }
            if (!!mStart !== !!mEnd) { setError('Set both the start and end time, or leave both empty for the usual timing.'); return; }
            if (mStart && mEnd && mEnd <= mStart) { setError('The end time must be after the start time.'); return; }
        }
        if (!window.confirm(`Call off "${batch.name}" on ${makeupDay(date)}?\n\nEvery family in the batch is told${withMakeup ? ' and given the make-up date' : ' a make-up is owed'}.`)) return;
        setBusy(true);
        try {
            const res = await cancelClass(String(batch.id), date, reason.trim());
            let msg = `${batch.name} is off on ${makeupDay(date)}. Families have been told.`;
            if (withMakeup) {
                try {
                    await scheduleMakeup(Number(res.session_id), mDate, mStart || undefined, mEnd || undefined);
                    msg = `${batch.name} is off on ${makeupDay(date)}; make-up on ${makeupDay(mDate)}. Families have been told.`;
                } catch (err) {
                    setError(`The class was called off, but the make-up could not be scheduled: ${err instanceof Error ? err.message : 'error'}. Fix the date from the list below.`);
                }
            }
            setNotice(msg);
            setReason(''); setWithMakeup(false); setMDate(''); setMStart(''); setMEnd('');
            onDone();
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Could not call off the class');
        } finally { setBusy(false); }
    };

    return (
        <form onSubmit={submit} className={card}>
            <h2 className={`font-semibold ${strong}`}>Batch off now</h2>
            <p className={`mb-3 text-xs ${muted}`}>Calls off one class for the whole batch. <span className="font-medium text-amber-700 dark:text-amber-300">Every family in the batch is notified straight away</span>, and a make-up is owed until it is scheduled.</p>
            {error && <div className="mb-3 rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-900/20 dark:text-red-300">{error}</div>}
            {notice && <div className="mb-3 rounded-lg bg-green-50 p-3 text-sm text-green-800 dark:bg-green-900/20 dark:text-green-300">{notice}</div>}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <label className={`text-xs font-medium ${muted}`}>Batch
                    <select value={batchId} onChange={e => setBatchId(e.target.value)} className="form-select mt-1 w-full text-sm">
                        <option value="">Choose a batch…</option>
                        {batches.map(b => <option key={b.id} value={b.id}>{b.name}{b.courseName ? ` · ${b.courseName}` : ''}</option>)}
                    </select>
                </label>
                <label className={`text-xs font-medium ${muted}`}>Date
                    <input type="date" value={date} onChange={e => setDate(e.target.value)} className="form-input mt-1 w-full text-sm" />
                </label>
                <label className={`text-xs font-medium ${muted}`}>Reason (shown to parents)
                    <input value={reason} maxLength={200} onChange={e => setReason(e.target.value)} placeholder="e.g. Teacher unwell" className="form-input mt-1 w-full text-sm" />
                </label>
            </div>
            <label className={`mt-3 flex items-center gap-2 text-sm ${strong}`}>
                <input type="checkbox" checked={withMakeup} onChange={e => setWithMakeup(e.target.checked)} className="form-checkbox" />
                Schedule the make-up now
            </label>
            {withMakeup && (
                <div className={`mt-2 rounded-lg p-3 ${dark ? 'bg-gray-900/50' : 'bg-gray-50'}`}>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                        <label className={`text-xs font-medium ${muted}`}>Make-up date
                            <input type="date" min={localToday()} value={mDate} onChange={e => setMDate(e.target.value)} className="form-input mt-1 w-full text-sm" />
                        </label>
                        <label className={`text-xs font-medium ${muted}`}>Starts (optional)
                            <input type="time" value={mStart} onChange={e => setMStart(e.target.value)} className="form-input mt-1 w-full text-sm" />
                        </label>
                        <label className={`text-xs font-medium ${muted}`}>Ends (optional)
                            <input type="time" value={mEnd} onChange={e => setMEnd(e.target.value)} className="form-input mt-1 w-full text-sm" />
                        </label>
                    </div>
                    <p className={`mt-2 text-xs ${muted}`}>Leave both times empty to keep the batch's usual timing.</p>
                </div>
            )}
            <div className="mt-3 flex justify-end">
                <button type="submit" disabled={busy} className="rounded-md bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-50">
                    {busy ? 'Working…' : withMakeup ? 'Call off & schedule make-up' : 'Call off the class'}
                </button>
            </div>
        </form>
    );
};

type Tab = 'students' | 'batches';

const CompensationPage: React.FC = () => {
    const { theme } = useTheme();
    const dark = theme === 'dark';
    const muted = dark ? 'text-gray-400' : 'text-gray-500';
    const strong = dark ? 'text-white' : 'text-gray-900';
    const [tab, setTab] = useState<Tab>(() => new URLSearchParams(window.location.search).get('tab') === 'batches' ? 'batches' : 'students');
    const [panelKey, setPanelKey] = useState(0);

    return (
        <AdminLayout>
            <AdminPageHeader title="Compensation" subtitle="Make-up classes for absent students and for classes the academy called off." />
            <div className={`mb-4 flex gap-4 border-b ${dark ? 'border-gray-700' : 'border-gray-200'}`}>
                {([['students', 'Student make-ups'], ['batches', 'Batch make-ups']] as [Tab, string][]).map(([id, label]) => (
                    <button key={id} onClick={() => setTab(id)}
                        className={`-mb-px border-b-2 px-1 py-2 text-sm font-medium transition-colors ${tab === id
                            ? 'border-brand-primary text-brand-primary dark:border-indigo-400 dark:text-indigo-300'
                            : `border-transparent ${muted} hover:${strong}`}`}>
                        {label}
                    </button>
                ))}
            </div>
            {tab === 'students' && <StudentMakeupsTab />}
            {tab === 'batches' && (
                <div className="space-y-4">
                    <BatchOffForm onDone={() => setPanelKey(k => k + 1)} />
                    <MakeupsPanel key={panelKey} canUndo canSchedule />
                </div>
            )}
        </AdminLayout>
    );
};

export default CompensationPage;
