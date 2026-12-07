import React, { useEffect, useMemo, useState } from 'react';
import { Repeat, Sparkles, Users } from 'lucide-react';
import { useTheme } from '../../contexts/ThemeContext';
import { makeupDay, makeupTime } from './MakeupsPanel';
import { toast, toastError, confirmDialog } from '../common/feedback';

// Student make-ups, planned per student (not per day):
//  - one row per student who owes make-ups, with all their missed classes;
//  - "Plan" a student's missed classes in one go (Auto-pick suggests a class
//    for each; any pick can be changed), one confirm, one message to the family;
//  - tick several students and "Arrange together" into one class;
//  - arranged make-ups listed by date.

interface Missed { session_id: number; date: string; batch_id: number; batch_name: string; course_id: number | null; course_name: string | null; teacher_id: number | null; teacher_name: string | null }
interface Owed { student_id: number; student_name: string; user_id: string | null; phone: string | null; missed: Missed[]; courses: string[]; batches: string[]; missed_count: number; arranged_count: number }
interface Opt { batch_id: number; batch_name: string; course_id: number | null; course_name: string | null; teacher_id: number | null; teacher_name: string | null; mode: string | null; date: string; day: string; start_time: string; end_time: string; students: number; makeup_guests: number; same_course: boolean; same_teacher: boolean }
interface Arranged { id: number; student_id: number; student_name: string; status: string; missed_date: string | null; missed_batch: string | null; batch_name: string; makeup_date: string; start_time: string | null; end_time: string | null; teacher_name: string | null; note: string | null }

const api = async (url: string, init?: RequestInit) => {
    const r = await fetch(url, { credentials: 'include', ...init, headers: init?.body ? { 'Content-Type': 'application/json' } : undefined });
    const body = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(body.message || `Request failed (${r.status})`);
    return body;
};
const optKey = (o: { batch_id: number; date: string }) => `${o.batch_id}|${o.date}`;
const optLabel = (o: Opt) => `${makeupDay(o.date)} · ${makeupTime(o.start_time)}${o.end_time ? `–${makeupTime(o.end_time)}` : ''} · ${o.batch_name}${o.teacher_name ? ` (${o.teacher_name})` : ''}`;

// Auto-pick: for each missed class (oldest first) the nearest class of the
// same course not already picked, the same teacher preferred on equal dates.
const autoPick = (missed: Missed[], opts: Opt[]): Record<number, string> => {
    const used = new Set<string>();
    const out: Record<number, string> = {};
    const pool = [...opts].sort((a, b) => Number(b.same_course) - Number(a.same_course) || a.date.localeCompare(b.date) || Number(b.same_teacher) - Number(a.same_teacher) || a.start_time.localeCompare(b.start_time));
    for (const m of [...missed].sort((a, b) => a.date.localeCompare(b.date))) {
        const pick = pool.find(o => !used.has(optKey(o)) && (!m.course_id || o.course_id === m.course_id))
            || pool.find(o => !used.has(optKey(o)));
        if (pick) { used.add(optKey(pick)); out[m.session_id] = optKey(pick); }
    }
    return out;
};

const StudentMakeupPlanner: React.FC<{ onAnyStudent: () => void; refreshKey?: number }> = ({ onAnyStudent, refreshKey }) => {
    const { theme } = useTheme();
    const dark = theme === 'dark';
    const card = `rounded-xl border p-4 ${dark ? 'bg-gray-800 border-gray-700' : 'bg-white border-gray-200'}`;
    const muted = dark ? 'text-gray-400' : 'text-gray-500';
    const strong = dark ? 'text-white' : 'text-gray-900';
    const outline = `rounded-md border px-3 py-1.5 text-sm font-medium ${dark ? 'border-gray-600 text-gray-200 hover:bg-gray-700' : 'border-gray-300 text-gray-700 hover:bg-gray-50'}`;
    const primary = 'rounded-md bg-brand-primary px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-dark disabled:opacity-50';

    const [owed, setOwed] = useState<Owed[] | null>(null);
    const [arranged, setArranged] = useState<Arranged[] | null>(null);
    const [q, setQ] = useState('');
    const [course, setCourse] = useState('');
    const [picked, setPicked] = useState<Set<number>>(new Set());
    const [plan, setPlan] = useState<Owed | null>(null);
    const [group, setGroup] = useState<Owed[] | null>(null);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [busy, setBusy] = useState<number | null>(null);

    const load = async () => {
        try {
            const [o, a] = await Promise.all([api('/api/student-makeups/owed'), api('/api/student-makeups?state=open')]);
            setOwed(o); setArranged(a); setError('');
        } catch (e) { setError(e instanceof Error ? e.message : 'Could not load make-ups'); }
    };
    useEffect(() => { load(); }, [refreshKey]);

    const courses = useMemo(() => [...new Set((owed || []).flatMap(o => o.courses))].sort(), [owed]);
    const list = useMemo(() => (owed || []).filter(o => {
        if (course && !o.courses.includes(course)) return false;
        const n = q.trim().toLowerCase();
        return !n || `${o.student_name} ${o.user_id || ''} ${o.phone || ''} ${o.batches.join(' ')}`.toLowerCase().includes(n);
    }), [owed, q, course]);
    const byDate = useMemo(() => {
        const m = new Map<string, Arranged[]>();
        for (const a of arranged || []) { if (!m.has(a.makeup_date)) m.set(a.makeup_date, []); m.get(a.makeup_date)!.push(a); }
        return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
    }, [arranged]);

    const toggle = (id: number) => setPicked(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; });
    const cancel = async (m: Arranged) => {
        if (!(await confirmDialog({ title: 'Cancel make-up?', message: `${m.student_name}'s make-up in ${m.batch_name} on ${makeupDay(m.makeup_date)} will be cancelled. The missed class goes back to the list.`, confirmText: 'Cancel make-up', cancelText: 'Keep', danger: true }))) return;
        setBusy(m.id); setNotice('');
        try { await api(`/api/student-makeups/${m.id}`, { method: 'DELETE' }); setNotice('Make-up cancelled.'); toast.success('Make-up cancelled'); await load(); }
        catch (e) { setError(e instanceof Error ? e.message : 'Could not cancel'); toastError(e, 'Could not cancel'); }
        finally { setBusy(null); }
    };
    const done = (msg: string) => { setPlan(null); setGroup(null); setPicked(new Set()); setNotice(msg); toast.success(msg); load(); };

    return (
        <div className="space-y-4">
            {error && <div className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</div>}
            {notice && <div className="rounded-lg bg-green-50 p-3 text-sm text-green-800">{notice}</div>}

            <section className={card}>
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div>
                        <h2 className={`font-semibold ${strong}`}>Students who need make-ups</h2>
                        <p className={`text-xs ${muted}`}>One row per student with all their missed classes. Plan them in one go, or tick several and arrange them together.</p>
                    </div>
                    <div className="flex gap-2">
                        {picked.size >= 2 && (
                            <button className={primary} onClick={() => setGroup((owed || []).filter(o => picked.has(o.student_id)))}>
                                <Users className="mr-1 inline h-4 w-4" />Arrange together ({picked.size})
                            </button>
                        )}
                        <button onClick={onAnyStudent} className={outline}>Arrange for any student</button>
                    </div>
                </div>
                <div className="mb-3 flex flex-wrap gap-2">
                    <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search name, ID, phone or batch"
                        className={`h-9 flex-1 min-w-[12rem] rounded-lg border px-3 text-sm ${dark ? 'border-gray-600 bg-gray-900 text-white' : 'border-gray-300'}`} />
                    <select value={course} onChange={e => setCourse(e.target.value)} className={`h-9 rounded-lg border px-2 text-sm ${dark ? 'border-gray-600 bg-gray-900 text-white' : 'border-gray-300'}`}>
                        <option value="">All courses</option>
                        {courses.map(c => <option key={c} value={c}>{c}</option>)}
                    </select>
                </div>
                {owed === null ? <p className={`text-sm ${muted}`}>Loading…</p>
                    : list.length === 0 ? <p className={`text-sm ${muted}`}>{owed.length ? 'Nobody matches.' : 'No missed classes waiting for a make-up.'}</p> : (
                    <ul className={`divide-y ${dark ? 'divide-gray-700' : 'divide-gray-100'}`}>
                        {list.map(o => (
                            <li key={o.student_id} className="flex flex-wrap items-center gap-3 py-2.5">
                                <input type="checkbox" checked={picked.has(o.student_id)} onChange={() => toggle(o.student_id)} aria-label={`Select ${o.student_name}`} className="h-4 w-4" />
                                <div className="min-w-0 flex-1">
                                    <p className={`font-medium ${strong}`}>{o.student_name}
                                        <span className={`ml-2 text-xs font-normal ${muted}`}>{o.user_id}{o.phone ? ` · ${o.phone}` : ''}</span></p>
                                    <p className={`text-xs ${muted}`}>{o.courses.join(', ')} · {o.batches.join(', ')}</p>
                                    <div className="mt-1 flex flex-wrap gap-1">
                                        {o.missed.map(m => <span key={m.session_id} className="rounded bg-red-50 px-1.5 py-0.5 text-[11px] font-medium text-red-700">{makeupDay(m.date)}</span>)}
                                        {o.arranged_count > 0 && <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[11px] font-medium text-indigo-700">{o.arranged_count} already arranged</span>}
                                    </div>
                                </div>
                                <span className="rounded-full bg-red-100 px-2.5 py-0.5 text-sm font-bold text-red-700">{o.missed_count} missed</span>
                                <button className={primary} onClick={() => { setNotice(''); setPlan(o); }}>Plan make-ups</button>
                            </li>
                        ))}
                    </ul>
                )}
            </section>

            <section className={card}>
                <h2 className={`mb-3 font-semibold ${strong}`}>Arranged — coming up</h2>
                {arranged === null ? <p className={`text-sm ${muted}`}>Loading…</p>
                    : byDate.length === 0 ? <p className={`text-sm ${muted}`}>No make-ups arranged.</p> : (
                    <div className="space-y-3">
                        {byDate.map(([d, items]) => (
                            <div key={d}>
                                <p className={`mb-1 text-xs font-semibold uppercase tracking-wide ${muted}`}>{makeupDay(d)} · {items.length}</p>
                                <ul className={`divide-y rounded-lg border ${dark ? 'divide-gray-700 border-gray-700' : 'divide-gray-100 border-gray-100'}`}>
                                    {items.map(m => (
                                        <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                                            <div className="flex min-w-0 items-center gap-2">
                                                <Repeat className="h-4 w-4 shrink-0 text-indigo-600" />
                                                <div className="min-w-0">
                                                    <p className={`text-sm font-medium ${strong}`}>{m.student_name} → {m.batch_name}{m.start_time ? ` · ${makeupTime(m.start_time)}` : ''}</p>
                                                    <p className={`text-xs ${muted}`}>{m.missed_date ? `For ${makeupDay(m.missed_date)}${m.missed_batch ? ` · ${m.missed_batch}` : ''}` : 'Not tied to a missed class'}{m.teacher_name ? ` · ${m.teacher_name}` : ''}</p>
                                                </div>
                                            </div>
                                            {m.status === 'scheduled' && <button onClick={() => cancel(m)} disabled={busy === m.id} className={outline}>{busy === m.id ? 'Cancelling…' : 'Cancel'}</button>}
                                        </li>
                                    ))}
                                </ul>
                            </div>
                        ))}
                    </div>
                )}
            </section>

            {plan && <PlanDialog owed={plan} onClose={() => setPlan(null)} onDone={done} />}
            {group && <GroupDialog students={group} onClose={() => setGroup(null)} onDone={done} />}
        </div>
    );
};

// Plan one student's missed classes: tick which to make up, Auto-pick fills a
// class for each (change any), confirm once.
const PlanDialog: React.FC<{ owed: Owed; onClose: () => void; onDone: (msg: string) => void }> = ({ owed, onClose, onDone }) => {
    const { theme } = useTheme();
    const dark = theme === 'dark';
    const muted = dark ? 'text-gray-400' : 'text-gray-500';
    const strong = dark ? 'text-white' : 'text-gray-900';
    const first = owed.missed[0];
    const [opts, setOpts] = useState<Opt[] | null>(null);
    const [on, setOn] = useState<Set<number>>(new Set(owed.missed.map(m => m.session_id)));
    const [choice, setChoice] = useState<Record<number, string>>({});
    const [note, setNote] = useState('');
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState('');

    useEffect(() => {
        api(`/api/student-makeups/options?student_ids=${owed.student_id}&course_id=${first?.course_id || ''}&teacher_id=${first?.teacher_id || ''}&days=28`)
            .then((o: Opt[]) => { setOpts(o); setChoice(autoPick(owed.missed, o)); })
            .catch(e => setErr(e instanceof Error ? e.message : 'Could not load classes'));
    }, [owed]);

    const byKey = useMemo(() => new Map((opts || []).map(o => [optKey(o), o])), [opts]);
    const grouped = useMemo(() => {
        const same = (opts || []).filter(o => o.same_course), other = (opts || []).filter(o => !o.same_course);
        return { same, other };
    }, [opts]);
    const chosen = owed.missed.filter(m => on.has(m.session_id) && choice[m.session_id]);

    const save = async () => {
        if (!chosen.length) { setErr('Pick a class for at least one missed class.'); return; }
        setBusy(true); setErr('');
        try {
            const items = chosen.map(m => { const o = byKey.get(choice[m.session_id])!; return { student_id: owed.student_id, student_name: owed.student_name, missed_session_id: m.session_id, batch_id: o.batch_id, date: o.date }; });
            const r = await api('/api/student-makeups/bulk', { method: 'POST', body: JSON.stringify({ items, note: note.trim() || undefined }) });
            const bad = (r.failed || []).map((f: any) => f.message).join(' ');
            onDone(`${owed.student_name}: ${r.arranged} make-up${r.arranged === 1 ? '' : 's'} arranged. The family gets one message with all the dates.${bad ? ` Not arranged: ${bad}` : ''}`);
        } catch (e) { setErr(e instanceof Error ? e.message : 'Could not arrange'); setBusy(false); }
    };

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={onClose}>
            <div className={`max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl p-5 shadow-xl ${dark ? 'bg-gray-800' : 'bg-white'}`} onClick={e => e.stopPropagation()}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                        <h3 className={`text-lg font-semibold ${strong}`}>Plan make-ups · {owed.student_name}</h3>
                        <p className={`text-sm ${muted}`}>{owed.missed_count} missed · classes shown skip holidays, cancelled days, full batches and their own class times.</p>
                    </div>
                    <button type="button" disabled={!opts} onClick={() => opts && setChoice(autoPick(owed.missed.filter(m => on.has(m.session_id)), opts))}
                        className="inline-flex items-center gap-1 rounded-md border border-indigo-300 px-3 py-1.5 text-sm font-semibold text-indigo-700 hover:bg-indigo-50">
                        <Sparkles className="h-4 w-4" />Auto-pick
                    </button>
                </div>
                {!opts && !err && <p className={`mt-4 text-sm ${muted}`}>Finding classes…</p>}
                {opts && (
                    <ul className={`mt-4 divide-y rounded-lg border ${dark ? 'divide-gray-700 border-gray-700' : 'divide-gray-100 border-gray-200'}`}>
                        {owed.missed.map(m => (
                            <li key={m.session_id} className="grid gap-2 px-3 py-2.5 sm:grid-cols-[1fr_1.6fr] sm:items-center">
                                <label className="flex items-center gap-2">
                                    <input type="checkbox" checked={on.has(m.session_id)} onChange={() => setOn(prev => { const n = new Set(prev); n.has(m.session_id) ? n.delete(m.session_id) : n.add(m.session_id); return n; })} className="h-4 w-4" />
                                    <span className={`text-sm ${strong}`}>Missed <b>{makeupDay(m.date)}</b><span className={`block text-xs ${muted}`}>{m.batch_name}</span></span>
                                </label>
                                <select disabled={!on.has(m.session_id)} value={choice[m.session_id] || ''}
                                    onChange={e => setChoice(prev => ({ ...prev, [m.session_id]: e.target.value }))}
                                    className={`w-full rounded-lg border px-2 py-1.5 text-sm ${dark ? 'border-gray-600 bg-gray-900 text-white' : 'border-gray-300'} ${!on.has(m.session_id) ? 'opacity-50' : ''}`}>
                                    <option value="">— choose a class —</option>
                                    {grouped.same.length > 0 && <optgroup label={`Same course (${m.course_name || 'course'})`}>
                                        {grouped.same.map(o => <option key={optKey(o)} value={optKey(o)}>{optLabel(o)}{o.same_teacher ? ' · same teacher' : ''}</option>)}
                                    </optgroup>}
                                    {grouped.other.length > 0 && <optgroup label="Other courses">
                                        {grouped.other.map(o => <option key={optKey(o)} value={optKey(o)}>{optLabel(o)} · {o.course_name}</option>)}
                                    </optgroup>}
                                </select>
                            </li>
                        ))}
                    </ul>
                )}
                <input value={note} onChange={e => setNote(e.target.value)} maxLength={300} placeholder="Note for everyone (optional)"
                    className={`mt-3 w-full rounded-lg border px-3 py-2 text-sm ${dark ? 'border-gray-600 bg-gray-900 text-white' : 'border-gray-300'}`} />
                {err && <p className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{err}</p>}
                <div className="mt-4 flex items-center justify-between gap-2">
                    <span className={`text-sm ${muted}`}>{chosen.length} of {owed.missed.length} will be arranged</span>
                    <div className="flex gap-2">
                        <button type="button" onClick={onClose} className={`rounded-lg border px-4 py-2 text-sm ${dark ? 'border-gray-600 text-gray-200' : 'border-gray-300 text-gray-700'}`}>Close</button>
                        <button type="button" onClick={save} disabled={busy || !chosen.length} className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50">
                            {busy ? 'Arranging…' : `Arrange ${chosen.length}`}
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
};

// Several students into one class (each makes up their oldest missed class).
const GroupDialog: React.FC<{ students: Owed[]; onClose: () => void; onDone: (msg: string) => void }> = ({ students, onClose, onDone }) => {
    const { theme } = useTheme();
    const dark = theme === 'dark';
    const muted = dark ? 'text-gray-400' : 'text-gray-500';
    const strong = dark ? 'text-white' : 'text-gray-900';
    const first = students[0].missed[0];
    const [opts, setOpts] = useState<Opt[] | null>(null);
    const [pick, setPick] = useState('');
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState('');
    useEffect(() => {
        api(`/api/student-makeups/options?student_ids=${students.map(s => s.student_id).join(',')}&course_id=${first?.course_id || ''}&teacher_id=${first?.teacher_id || ''}&days=28`)
            .then((o: Opt[]) => { setOpts(o); const best = o.find(x => x.same_course) || o[0]; if (best) setPick(optKey(best)); })
            .catch(e => setErr(e instanceof Error ? e.message : 'Could not load classes'));
    }, [students]);
    const save = async () => {
        const o = (opts || []).find(x => optKey(x) === pick);
        if (!o) { setErr('Choose the class.'); return; }
        setBusy(true); setErr('');
        try {
            const items = students.map(s => { const m = [...s.missed].sort((a, b) => a.date.localeCompare(b.date))[0]; return { student_id: s.student_id, student_name: s.student_name, missed_session_id: m?.session_id, batch_id: o.batch_id, date: o.date }; });
            const r = await api('/api/student-makeups/bulk', { method: 'POST', body: JSON.stringify({ items }) });
            const bad = (r.failed || []).map((f: any) => f.message).join(' ');
            onDone(`${r.arranged} student${r.arranged === 1 ? '' : 's'} arranged into ${o.batch_name} on ${makeupDay(o.date)}.${bad ? ` Not arranged: ${bad}` : ''}`);
        } catch (e) { setErr(e instanceof Error ? e.message : 'Could not arrange'); setBusy(false); }
    };
    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={onClose}>
            <div className={`w-full max-w-lg rounded-2xl p-5 shadow-xl ${dark ? 'bg-gray-800' : 'bg-white'}`} onClick={e => e.stopPropagation()}>
                <h3 className={`text-lg font-semibold ${strong}`}>Arrange together · {students.length} students</h3>
                <p className={`text-sm ${muted}`}>{students.map(s => s.student_name).join(', ')}. Each makes up their oldest missed class. Only classes that suit everyone are shown.</p>
                {!opts && !err && <p className={`mt-4 text-sm ${muted}`}>Finding classes…</p>}
                {opts && (opts.length === 0 ? <p className={`mt-4 text-sm ${muted}`}>No class suits all of them in the next 4 weeks. Plan them one by one instead.</p> : (
                    <select value={pick} onChange={e => setPick(e.target.value)} className={`mt-4 w-full rounded-lg border px-2 py-2 text-sm ${dark ? 'border-gray-600 bg-gray-900 text-white' : 'border-gray-300'}`}>
                        {opts.filter(o => o.same_course).length > 0 && <optgroup label="Same course">{opts.filter(o => o.same_course).map(o => <option key={optKey(o)} value={optKey(o)}>{optLabel(o)}</option>)}</optgroup>}
                        <optgroup label="Other courses">{opts.filter(o => !o.same_course).map(o => <option key={optKey(o)} value={optKey(o)}>{optLabel(o)} · {o.course_name}</option>)}</optgroup>
                    </select>
                ))}
                {err && <p className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{err}</p>}
                <div className="mt-4 flex justify-end gap-2">
                    <button type="button" onClick={onClose} className={`rounded-lg border px-4 py-2 text-sm ${dark ? 'border-gray-600 text-gray-200' : 'border-gray-300 text-gray-700'}`}>Close</button>
                    <button type="button" onClick={save} disabled={busy || !pick} className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50">{busy ? 'Arranging…' : `Arrange ${students.length}`}</button>
                </div>
            </div>
        </div>
    );
};

export default StudentMakeupPlanner;
