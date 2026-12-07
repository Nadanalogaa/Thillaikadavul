import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import AdminLayout from '../../components/admin/AdminLayout';
import AdminPageHeader from '../../components/admin/AdminPageHeader';
import { useTheme } from '../../contexts/ThemeContext';
import { toast, toastError, confirmDialog } from '../../components/common/feedback';

interface LoginRow {
    key: string;
    kind: 'family' | 'teacher' | 'teacher_family';
    phone: string | null;
    login_name: string;
    students: { id: number; user_id: string; name: string; status: string }[];
    teachers: { id: number; user_id: string; name: string }[];
    password: 'default' | 'own';
    teacher_password: 'default' | 'own' | null;
    pending: boolean;
    inactive: boolean;
    signed_in: boolean;
    last_login_at: string | null;
    last_login_client: string | null;
    login_count: number;
    registered_via: string | null;
    reset_id: number;
    teacher_reset_id: number | null;
    approve_id: number | null;
}
interface Counts {
    families: number; students: number; signed_in: number; never_signed_in: number;
    default_password: number; own_password: number; pending: number; teachers: number; teachers_signed_in: number;
}
type Filter = 'all' | 'signed_in' | 'never' | 'default' | 'own' | 'pending';

const DEVICE: Record<string, string> = { android: 'Android', iphone: 'iPhone', website: 'website' };
const when = (iso: string | null) => iso ? new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '';

// Admin: every family's sign-in at a glance — the number they sign in with,
// default or own password (a password the family set can never be read back),
// signed in or never, awaiting approval — with reset to default and approve.
const LoginsPage: React.FC = () => {
    const { theme } = useTheme();
    const dark = theme === 'dark';
    const [data, setData] = useState<{ default_password: string; counts: Counts; rows: LoginRow[] } | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    const [busy, setBusy] = useState<string | null>(null);
    const [filter, setFilter] = useState<Filter>('all');
    const [who, setWho] = useState<'families' | 'teachers'>('families');
    const [q, setQ] = useState('');

    const load = useCallback(async () => {
        try {
            const r = await fetch('/api/admin/logins', { credentials: 'include' });
            const d = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(d.message || 'Could not load the logins.');
            setData(d); setError(null);
        } catch (e) { setError(e instanceof Error ? e.message : 'Could not load the logins.'); }
    }, []);
    useEffect(() => { load(); }, [load]);

    const post = async (url: string, label: string, okText: string) => {
        setBusy(label); setNotice(null); setError(null);
        try {
            const r = await fetch(url, { method: 'POST', credentials: 'include' });
            const d = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(d.message || 'Could not do that.');
            toast.success(okText);
            await load();
        } catch (e) { toastError(e, 'Could not do that.'); }
        finally { setBusy(null); }
    };

    const rows = useMemo(() => {
        if (!data) return [];
        const needle = q.trim().toLowerCase();
        const digits = needle.replace(/\D/g, '');
        return data.rows.filter(r => {
            if (who === 'families' ? r.kind === 'teacher' : r.kind === 'family') return false;
            if (who === 'families' && r.inactive) return false;
            if (filter === 'signed_in' && !r.signed_in) return false;
            if (filter === 'never' && (r.signed_in || r.pending)) return false;
            if (filter === 'default' && (r.password !== 'default' || r.pending)) return false;
            if (filter === 'own' && r.password !== 'own') return false;
            if (filter === 'pending' && !r.pending) return false;
            if (needle) {
                const hay = [r.login_name, ...r.students.map(s => `${s.name} ${s.user_id}`), ...r.teachers.map(t => `${t.name} ${t.user_id}`)].join(' ').toLowerCase();
                const phone = String(r.phone || '').replace(/\D/g, '');
                if (!hay.includes(needle) && !(digits.length >= 4 && phone.includes(digits))) return false;
            }
            return true;
        });
    }, [data, filter, who, q]);

    const c = data?.counts;
    const card = (key: Filter, label: string, value: number | undefined, tone: string) => (
        <button type="button" onClick={() => setFilter(filter === key ? 'all' : key)}
            className={`rounded-xl border p-3 text-left transition ${filter === key ? 'border-indigo-500 ring-2 ring-indigo-200' : dark ? 'border-gray-700 bg-gray-800' : 'border-gray-200 bg-white hover:border-indigo-300'}`}>
            <div className={`text-2xl font-bold ${tone}`}>{value ?? '—'}</div>
            <div className="text-xs text-gray-500">{label}</div>
        </button>
    );
    const muted = 'text-xs text-gray-500';

    return (
        <AdminLayout>
            <AdminPageHeader title="Family logins"
                subtitle={`Who signs in with which number, and with which password. The default password is ${data?.default_password || 'nadanaloga123'}; a password a family sets is private and cannot be seen — reset it to the default if they forget.`} />

            {notice && <div className="mb-3 rounded-lg bg-emerald-50 px-4 py-2 text-sm text-emerald-800">{notice}</div>}
            {error && <div className="mb-3 rounded-lg bg-red-50 px-4 py-2 text-sm text-red-700">{error}</div>}

            <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
                {card('all', `Families · ${c?.students ?? '—'} students`, c?.families, dark ? 'text-white' : 'text-gray-900')}
                {card('signed_in', 'Have signed in', c?.signed_in, 'text-emerald-600')}
                {card('never', 'Never signed in', c?.never_signed_in, 'text-amber-600')}
                {card('default', 'Default password', c?.default_password, 'text-indigo-600')}
                {card('own', 'Own password set', c?.own_password, 'text-gray-700 dark:text-gray-200')}
                {card('pending', 'Awaiting approval', c?.pending, 'text-red-600')}
            </div>

            <div className="mb-3 flex flex-wrap items-center gap-2">
                <div className={`inline-flex rounded-lg border p-0.5 ${dark ? 'border-gray-700' : 'border-gray-200'}`}>
                    {(['families', 'teachers'] as const).map(k => (
                        <button key={k} type="button" onClick={() => setWho(k)}
                            className={`rounded-md px-3 py-1.5 text-sm font-medium ${who === k ? 'bg-indigo-600 text-white' : 'text-gray-600 dark:text-gray-300'}`}>
                            {k === 'families' ? 'Families' : `Teachers · ${c?.teachers_signed_in ?? 0}/${c?.teachers ?? 0} signed in`}
                        </button>
                    ))}
                </div>
                <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search name, ID or phone"
                    className={`h-9 flex-1 min-w-[12rem] rounded-lg border px-3 text-sm ${dark ? 'border-gray-600 bg-gray-900 text-white' : 'border-gray-300'}`} />
                <span className={muted}>{rows.length} shown</span>
            </div>

            <div className={`overflow-x-auto rounded-xl border ${dark ? 'border-gray-700 bg-gray-800' : 'border-gray-200 bg-white'}`}>
                <table className="min-w-full text-sm">
                    <thead className={dark ? 'text-gray-400' : 'text-gray-500'}>
                        <tr className="text-left text-xs uppercase tracking-wide">
                            <th className="px-3 py-2">{who === 'families' ? 'Family / students' : 'Teacher'}</th>
                            <th className="px-3 py-2">Signs in with</th>
                            <th className="px-3 py-2">Password</th>
                            <th className="px-3 py-2">Sign-in</th>
                            <th className="px-3 py-2"></th>
                        </tr>
                    </thead>
                    <tbody className={`divide-y ${dark ? 'divide-gray-700' : 'divide-gray-100'}`}>
                        {!data && !error && <tr><td colSpan={5} className="px-3 py-6 text-center text-gray-500">Loading…</td></tr>}
                        {data && rows.length === 0 && <tr><td colSpan={5} className="px-3 py-6 text-center text-gray-500">Nobody matches.</td></tr>}
                        {rows.map(r => {
                            const isTeacherView = who === 'teachers';
                            const pw = isTeacherView ? r.teacher_password : r.password;
                            return (
                                <tr key={r.key} className="align-top">
                                    <td className="px-3 py-2.5">
                                        {(isTeacherView ? r.teachers : r.students).map(p => (
                                            <div key={p.id}>
                                                <Link to={isTeacherView ? '/admin/teachers' : `/admin/student/${p.id}`} className="font-medium text-indigo-700 hover:underline dark:text-indigo-300">{p.name}</Link>
                                                <span className={`ml-1.5 ${muted}`}>{p.user_id}</span>
                                                {'status' in p && (p as any).status === 'pending' && <span className="ml-1.5 rounded bg-red-50 px-1.5 py-0.5 text-[11px] font-semibold text-red-700">Awaiting approval</span>}
                                            </div>
                                        ))}
                                        {!isTeacherView && r.kind === 'teacher_family' && <div className={muted}>Also a teacher: {r.teachers.map(t => t.name).join(', ')}</div>}
                                        {r.registered_via && r.registered_via !== 'admin' && r.registered_via !== 'import' && <div className={muted}>Registered on the {r.registered_via}</div>}
                                    </td>
                                    <td className="px-3 py-2.5 whitespace-nowrap">
                                        {r.phone ? <a href={`tel:${r.phone}`} className="font-medium">{r.phone}</a> : <span className="text-red-600">No phone</span>}
                                    </td>
                                    <td className="px-3 py-2.5 whitespace-nowrap">
                                        {pw === 'own'
                                            ? <span className={muted}>Own password set <span className="text-gray-400">(private)</span></span>
                                            : <span className="font-mono text-sm">{data?.default_password || 'nadanaloga123'} <span className="font-sans text-xs text-indigo-600">default</span></span>}
                                    </td>
                                    <td className="px-3 py-2.5 whitespace-nowrap">
                                        {r.pending ? <span className="text-xs font-semibold text-red-600">Cannot sign in until approved</span>
                                            : r.signed_in
                                                ? <span className="text-xs text-emerald-700">Signed in {when(r.last_login_at)}{r.last_login_client ? ` · ${DEVICE[r.last_login_client] || r.last_login_client}` : ''}{r.login_count ? ` · ${r.login_count}×` : ''}</span>
                                                : <span className="text-xs font-semibold text-amber-600">Never signed in</span>}
                                    </td>
                                    <td className="px-3 py-2.5 whitespace-nowrap text-right">
                                        {r.approve_id && !isTeacherView && (
                                            <button type="button" disabled={!!busy}
                                                onClick={async () => {
                                                    if (!(await confirmDialog({
                                                        title: 'Approve sign-up?',
                                                        message: `Approve ${r.login_name}? They become active and can sign in.`,
                                                        confirmText: 'Approve',
                                                        danger: false,
                                                    }))) return;
                                                    post(`/api/users/${r.approve_id}/approve`, `a${r.key}`, `${r.login_name}: approved. They can sign in now.`);
                                                }}
                                                className="mr-2 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
                                                {busy === `a${r.key}` ? 'Approving…' : 'Approve'}
                                            </button>
                                        )}
                                        {(isTeacherView ? r.teacher_reset_id : r.reset_id) && (
                                            <button type="button" disabled={!!busy}
                                                onClick={async () => {
                                                    const id = isTeacherView ? r.teacher_reset_id : r.reset_id;
                                                    if (!(await confirmDialog({
                                                        title: 'Reset password?',
                                                        message: `Reset ${isTeacherView ? 'this teacher\'s' : 'this family\'s'} password to "${data?.default_password || 'nadanaloga123'}"? They sign in with ${r.phone || 'their number'} and are asked to set their own.`,
                                                        confirmText: 'Reset password',
                                                        danger: true,
                                                    }))) return;
                                                    post(`/api/users/${id}/reset-password`, `r${r.key}`, `${r.login_name}: password reset to ${data?.default_password || 'nadanaloga123'}.`);
                                                }}
                                                className={`rounded-lg border px-3 py-1.5 text-xs font-semibold ${dark ? 'border-gray-600 text-gray-200' : 'border-gray-300 text-gray-700 hover:bg-gray-50'} disabled:opacity-50`}>
                                                {busy === `r${r.key}` ? 'Resetting…' : 'Reset to default'}
                                            </button>
                                        )}
                                    </td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>
        </AdminLayout>
    );
};

export default LoginsPage;
