import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import AdminLayout from '../../components/admin/AdminLayout';
import AdminPageHeader from '../../components/admin/AdminPageHeader';
import { useTheme } from '../../contexts/ThemeContext';
import { toast, toastError, confirmDialog } from '../../components/common/feedback';

interface Dup { id: number; user_id: string; name: string; phone: string | null; dob: string | null; status: string }
interface Signup {
    id: number; user_id: string; name: string; phone: string | null; email: string | null; dob: string | null;
    father_name: string | null; mother_name: string | null; courses: string[]; class_preference: string | null;
    registered_via: string | null; created_at: string; parent_name: string | null; duplicates: Dup[];
}
const day = (iso: string | null) => iso ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';

// Families who registered themselves wait here until the office approves
// them (or rejects a duplicate / wrong entry). Look-alike students are shown.
const SignupsPage: React.FC = () => {
    const { theme } = useTheme();
    const dark = theme === 'dark';
    const [rows, setRows] = useState<Signup[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    const [busy, setBusy] = useState<number | null>(null);

    const load = useCallback(async () => {
        try {
            const r = await fetch('/api/admin/signups', { credentials: 'include' });
            const d = await r.json().catch(() => ([]));
            if (!r.ok) throw new Error((d as any).message || 'Could not load sign-ups.');
            setRows(d); setError(null);
        } catch (e) { setError(e instanceof Error ? e.message : 'Could not load sign-ups.'); }
    }, []);
    useEffect(() => { load(); }, [load]);

    const act = async (s: Signup, what: 'approve' | 'reject') => {
        const q = what === 'approve'
            ? `Approve ${s.name}? They become an active student and the family is told they can sign in.`
            : `Reject ${s.name}'s sign-up? It is removed. Use this for duplicates or wrong entries.`;
        if (!(await confirmDialog({
            title: what === 'approve' ? 'Approve sign-up?' : 'Reject sign-up?',
            message: q,
            confirmText: what === 'approve' ? 'Approve' : 'Reject',
            danger: what === 'reject',
        }))) return;
        setBusy(s.id); setNotice(null); setError(null);
        try {
            const r = await fetch(`/api/users/${s.id}/${what}`, { method: 'POST', credentials: 'include' });
            const d = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(d.message || 'Could not do that.');
            toast.success(what === 'approve' ? `${s.name}: approved. They can sign in now — set their grade and batch next.` : `${s.name}: rejected and removed.`);
            await load();
        } catch (e) { toastError(e, 'Could not do that.'); }
        finally { setBusy(null); }
    };

    const card = `rounded-xl border p-4 ${dark ? 'border-gray-700 bg-gray-800' : 'border-gray-200 bg-white'}`;
    return (
        <AdminLayout>
            <AdminPageHeader title="Sign-ups to review" subtitle="Families who registered themselves. They cannot sign in until approved. Reject duplicates (the same child registered again, often with another phone number)." />
            {notice && <div className="mb-3 rounded-lg bg-emerald-50 px-4 py-2 text-sm text-emerald-800">{notice}</div>}
            {error && <div className="mb-3 rounded-lg bg-red-50 px-4 py-2 text-sm text-red-700">{error}</div>}
            {!rows && !error && <div className="text-sm text-gray-500">Loading…</div>}
            {rows && rows.length === 0 && <div className={`${card} text-sm text-gray-500`}>No sign-ups waiting.</div>}
            <div className="space-y-3">
                {(rows || []).map(s => (
                    <div key={s.id} className={card}>
                        <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="min-w-0">
                                <Link to={`/admin/student/${s.id}`} className="text-lg font-semibold text-indigo-700 hover:underline dark:text-indigo-300">{s.name}</Link>
                                <span className="ml-2 text-xs text-gray-500">{s.user_id}</span>
                                <div className="mt-1 text-sm text-gray-600 dark:text-gray-300">
                                    {[s.phone && `📞 ${s.phone}`, s.dob ? `Born ${day(s.dob)}` : 'No date of birth', s.email].filter(Boolean).join(' · ')}
                                </div>
                                <div className="text-sm text-gray-600 dark:text-gray-300">
                                    {[s.father_name && `Father: ${s.father_name}`, s.mother_name && `Mother: ${s.mother_name}`, s.parent_name && !s.father_name && `Parent: ${s.parent_name}`].filter(Boolean).join(' · ') || '—'}
                                </div>
                                <div className="text-sm text-gray-600 dark:text-gray-300">
                                    {(s.courses.length ? s.courses.join(', ') : 'No course chosen')}{s.class_preference ? ` · ${s.class_preference}` : ''}
                                </div>
                                <div className="mt-1 text-xs text-gray-400">Registered on the {s.registered_via || 'app'} · {day(s.created_at)}</div>
                            </div>
                            <div className="flex gap-2">
                                <button type="button" disabled={busy === s.id} onClick={() => act(s, 'approve')}
                                    className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">Approve</button>
                                <button type="button" disabled={busy === s.id} onClick={() => act(s, 'reject')}
                                    className="rounded-lg border border-red-300 px-4 py-2 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50">Reject</button>
                            </div>
                        </div>
                        {s.duplicates.length > 0 && (
                            <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                                <div className="font-semibold">Possible duplicate of an existing student:</div>
                                {s.duplicates.map(d => (
                                    <div key={d.id}>
                                        <Link to={`/admin/student/${d.id}`} className="font-medium underline">{d.name}</Link> ({d.user_id}{d.phone ? `, ${d.phone}` : ''}{d.dob ? `, born ${day(d.dob)}` : ''}{d.status && d.status !== 'active' ? `, ${d.status}` : ''})
                                    </div>
                                ))}
                                <div className="mt-1 text-xs">If it is the same child, Reject this sign-up and give the family the existing login.</div>
                            </div>
                        )}
                    </div>
                ))}
            </div>
        </AdminLayout>
    );
};

export default SignupsPage;
