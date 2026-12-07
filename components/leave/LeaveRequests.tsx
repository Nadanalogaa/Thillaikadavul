import React, { useCallback, useEffect, useState } from 'react';
import { CalendarDays, Check, X } from 'lucide-react';
import { useTheme } from '../../contexts/ThemeContext';
import { cancelLeaveRequest, createLeaveRequest, decideLeaveRequest, getLeaveRequests, type LeaveRow } from '../../api';
import { toast, toastError, confirmDialog, promptDialog } from '../common/feedback';

// Leave requests, shared by the family, teacher and admin pages: a form to ask
// for leave, and a list where the people who decide can approve or decline.
// A family asks for a child; a teacher for herself. The admin decides any
// request; a teacher decides her own students'.

const localToday = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
export const leaveDay = (iso: string) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
    if (!m) return iso || '';
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
};
export const leaveWhen = (r: Pick<LeaveRow, 'from_date' | 'to_date' | 'days'>) =>
    r.from_date === r.to_date ? leaveDay(r.from_date) : `${leaveDay(r.from_date)} – ${leaveDay(r.to_date)} · ${r.days} days`;

const STATUS: Record<LeaveRow['status'], [string, string]> = {
    pending: ['Waiting', 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200'],
    approved: ['Approved', 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-200'],
    rejected: ['Declined', 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-200'],
    cancelled: ['Cancelled', 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300'],
};

export const useLeaveRequests = (status: string = '') => {
    const [rows, setRows] = useState<LeaveRow[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const load = useCallback(async () => {
        try { setRows(await getLeaveRequests(status)); setError(null); }
        catch (e) { setError(e instanceof Error ? e.message : 'Could not load leave requests.'); }
    }, [status]);
    useEffect(() => { load(); }, [load]);
    return { rows, error, load };
};

/** Ask for leave: for one of the family's students (pass `students`), or for yourself (a teacher). */
export const LeaveRequestForm: React.FC<{ students?: { id: number; name: string }[]; onDone: () => void }> = ({ students, onDone }) => {
    const { theme } = useTheme();
    const dark = theme === 'dark';
    const [studentId, setStudentId] = useState(students && students.length === 1 ? String(students[0].id) : '');
    const [from, setFrom] = useState('');
    const [to, setTo] = useState('');
    const [reason, setReason] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [done, setDone] = useState<string | null>(null);
    const input = `w-full rounded-xl border px-3 py-2 text-sm ${dark ? 'border-gray-600 bg-gray-900 text-white' : 'border-gray-300 bg-white text-gray-900'}`;
    const label = `mb-1 block text-xs font-semibold uppercase tracking-wide ${dark ? 'text-gray-400' : 'text-gray-500'}`;

    useEffect(() => { if (students && students.length === 1) setStudentId(String(students[0].id)); }, [students]);

    const submit = async (e: React.FormEvent) => {
        e.preventDefault();
        setError(null); setDone(null);
        if (students && !studentId) { setError('Choose who the leave is for.'); return; }
        if (!from) { setError('Choose the first day of leave.'); return; }
        const last = to || from;
        if (last < from) { setError('The last day cannot be before the first day.'); return; }
        if (reason.trim().length < 3) { setError('Please give a reason.'); return; }
        setBusy(true);
        try {
            await createLeaveRequest({ student_id: students ? Number(studentId) : undefined, from_date: from, to_date: last, reason: reason.trim() });
            setDone('Leave request sent. You will be told once it is approved.');
            toast.success('You will be told once it is approved.', 'Leave request sent');
            setFrom(''); setTo(''); setReason('');
            onDone();
        } catch (err) { setError(err instanceof Error ? err.message : 'Could not send the request.'); toastError(err, 'Could not send the request.'); }
        finally { setBusy(false); }
    };

    return (
        <form onSubmit={submit} className={`rounded-2xl border p-4 sm:p-5 ${dark ? 'border-gray-700 bg-gray-800' : 'border-gray-200 bg-white'}`}>
            <h3 className={`text-base font-semibold ${dark ? 'text-white' : 'text-gray-900'}`}>Request leave</h3>
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-4">
                {students && students.length > 1 && (
                    <div className="sm:col-span-4">
                        <label className={label} htmlFor="lv-who">For</label>
                        <select id="lv-who" value={studentId} onChange={e => setStudentId(e.target.value)} className={input}>
                            <option value="">Choose…</option>
                            {students.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                        </select>
                    </div>
                )}
                <div>
                    <label className={label} htmlFor="lv-from">First day</label>
                    <input id="lv-from" type="date" min={localToday()} value={from} onChange={e => setFrom(e.target.value)} className={input} />
                </div>
                <div>
                    <label className={label} htmlFor="lv-to">Last day</label>
                    <input id="lv-to" type="date" min={from || localToday()} value={to} onChange={e => setTo(e.target.value)} className={input} />
                </div>
                <div className="sm:col-span-2">
                    <label className={label} htmlFor="lv-reason">Reason</label>
                    <input id="lv-reason" value={reason} onChange={e => setReason(e.target.value)} maxLength={300} placeholder="e.g. Travelling to native place" className={input} />
                </div>
            </div>
            {error && <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
            {done && <p className="mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-700">{done}</p>}
            <div className="mt-3 flex items-center justify-between gap-3">
                <p className={`text-xs ${dark ? 'text-gray-400' : 'text-gray-500'}`}>One day: leave the last day empty. Fees for a long leave are adjusted by the academy.</p>
                <button type="submit" disabled={busy} className="rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50">{busy ? 'Sending…' : 'Send request'}</button>
            </div>
        </form>
    );
};

/** The list; approve/decline where allowed, cancel one's own. */
export const LeaveRequestList: React.FC<{ rows: LeaveRow[] | null; error?: string | null; onChanged: () => void; empty?: string }> = ({ rows, error, onChanged, empty = 'No leave requests.' }) => {
    const { theme } = useTheme();
    const dark = theme === 'dark';
    const [busy, setBusy] = useState<number | null>(null);
    const [err, setErr] = useState<string | null>(null);
    const muted = dark ? 'text-gray-400' : 'text-gray-500';
    const strong = dark ? 'text-white' : 'text-gray-900';

    const act = async (id: number, fn: () => Promise<unknown>, success: string) => {
        setBusy(id); setErr(null);
        try { await fn(); toast.success(success); onChanged(); } catch (e) { setErr(e instanceof Error ? e.message : 'Something went wrong.'); toastError(e); }
        finally { setBusy(null); }
    };
    const decide = async (r: LeaveRow, action: 'approve' | 'reject') => {
        const note = await promptDialog(action === 'approve'
            ? { title: 'Approve leave?', message: `Approve ${r.person_name}'s leave (${leaveWhen(r)}).`, label: 'Note to the family (optional)', defaultValue: '', multiline: true, confirmText: 'Approve' }
            : { title: 'Decline leave?', message: `Decline ${r.person_name}'s leave (${leaveWhen(r)}).`, label: 'Reason (optional)', defaultValue: '', multiline: true, confirmText: 'Decline' });
        if (note === null) return;
        act(r.id, () => decideLeaveRequest(r.id, action, note.trim()), action === 'approve' ? 'Leave approved' : 'Leave declined');
    };

    if (error) return <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>;
    if (!rows) return <p className={`py-6 text-center text-sm ${muted}`}>Loading…</p>;
    if (!rows.length) return <p className={`py-6 text-center text-sm ${muted}`}>{empty}</p>;
    return (
        <div className="space-y-2">
            {err && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{err}</p>}
            {rows.map(r => {
                const [label, cls] = STATUS[r.status] || STATUS.pending;
                return (
                    <div key={r.id} className={`rounded-xl border p-3 sm:p-4 ${dark ? 'border-gray-700 bg-gray-800' : 'border-gray-200 bg-white'}`}>
                        <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="flex min-w-0 gap-3">
                                <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${r.kind === 'teacher' ? 'bg-teal-100 text-teal-700 dark:bg-teal-900/40 dark:text-teal-200' : 'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-200'}`}><CalendarDays className="h-5 w-5" /></span>
                                <div className="min-w-0">
                                    <p className={`font-semibold ${strong}`}>{r.person_name} <span className={`text-xs font-normal ${muted}`}>{r.kind === 'teacher' ? '· teacher' : r.batch_names ? `· ${r.batch_names}` : ''}</span></p>
                                    <p className={`text-sm ${strong}`}>{leaveWhen(r)}</p>
                                    <p className={`text-sm ${muted}`}>{r.reason}</p>
                                    <p className={`mt-0.5 text-xs ${muted}`}>
                                        Asked by {r.requested_by_name}{r.decided_by_name ? ` · ${label.toLowerCase()} by ${r.decided_by_name}` : ''}{r.decision_note ? ` — ${r.decision_note}` : ''}
                                    </p>
                                </div>
                            </div>
                            <div className="flex shrink-0 flex-wrap items-center gap-2">
                                <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${cls}`}>{label}</span>
                                {r.can_decide && (
                                    <>
                                        <button type="button" disabled={busy === r.id} onClick={() => decide(r, 'approve')} className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"><Check className="h-3.5 w-3.5" /> Approve</button>
                                        <button type="button" disabled={busy === r.id} onClick={() => decide(r, 'reject')} className="inline-flex items-center gap-1 rounded-lg border border-red-300 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50 dark:border-red-800 dark:text-red-300"><X className="h-3.5 w-3.5" /> Decline</button>
                                    </>
                                )}
                                {r.mine && (r.status === 'pending' || r.status === 'approved') && (
                                    <button type="button" disabled={busy === r.id} onClick={async () => { if (await confirmDialog({ title: 'Cancel leave request?', message: `${r.person_name}'s leave (${leaveWhen(r)}) will be cancelled.`, confirmText: 'Cancel leave', cancelText: 'Keep', danger: true })) act(r.id, () => cancelLeaveRequest(r.id), 'Leave request cancelled'); }}
                                        className={`rounded-lg border px-3 py-1.5 text-xs font-medium ${dark ? 'border-gray-600 text-gray-200' : 'border-gray-300 text-gray-700'}`}>Cancel</button>
                                )}
                            </div>
                        </div>
                    </div>
                );
            })}
        </div>
    );
};
