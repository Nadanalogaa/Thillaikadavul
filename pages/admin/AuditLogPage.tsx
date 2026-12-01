import React, { useEffect, useState } from 'react';
import AdminLayout from '../../components/admin/AdminLayout';
import AdminPageHeader from '../../components/admin/AdminPageHeader';
import { useTheme } from '../../contexts/ThemeContext';

// Everything changed through the system, newest first: who did it, from
// which client, what it was, whether it succeeded. Super admin only.

interface Row { id: number; at: string; actor_id: number | null; actor_name: string | null; actor_role: string | null; method: string; route: string; action: string; target: string | null; status: number; ip: string | null; client: string | null; details: Record<string, unknown> | null }

const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
const CLIENT: Record<string, string> = { android: 'Android app', iphone: 'iPhone app', website: 'Website' };

const AuditLogPage: React.FC = () => {
    const { theme } = useTheme();
    const dark = theme === 'dark';
    const [rows, setRows] = useState<Row[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [q, setQ] = useState('');
    const [from, setFrom] = useState('');
    const [to, setTo] = useState('');
    const [failed, setFailed] = useState(false);
    const [offset, setOffset] = useState(0);
    const [openId, setOpenId] = useState<number | null>(null);
    const limit = 100;

    const load = async () => {
        const p = new URLSearchParams({ limit: String(limit), offset: String(offset) });
        if (q.trim()) p.set('q', q.trim());
        if (from) p.set('from', from);
        if (to) p.set('to', to);
        if (failed) p.set('failed', '1');
        try {
            const r = await fetch(`/api/admin/audit?${p}`, { credentials: 'include' });
            const d = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(d.message || 'Could not load the audit log.');
            setRows(d.rows); setError(null);
        } catch (e) { setError(e instanceof Error ? e.message : 'Could not load the audit log.'); }
    };
    useEffect(() => { load(); }, [offset, from, to, failed]); // eslint-disable-line react-hooks/exhaustive-deps

    const card = `rounded-xl border ${dark ? 'border-gray-700 bg-gray-800' : 'border-gray-200 bg-white'}`;
    const muted = dark ? 'text-gray-400' : 'text-gray-500';
    const strong = dark ? 'text-white' : 'text-gray-900';
    const input = 'form-input h-9 rounded-lg border-gray-300 py-1 text-sm dark:border-gray-600 dark:bg-gray-900 dark:text-white';
    const statusCls = (s: number) => s >= 500 ? 'bg-red-100 text-red-700' : s >= 400 ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-700';

    return (
        <AdminLayout>
            <AdminPageHeader title="Audit log" subtitle="Every change made through the system: who, when, what, from where. Sign-ins included." />
            <div className={`${card} mb-4 flex flex-wrap items-center gap-2 p-3`}>
                <input value={q} onChange={e => setQ(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { setOffset(0); load(); } }} placeholder="Search name, action, target…" className={`${input} w-64`} />
                <button type="button" onClick={() => { setOffset(0); load(); }} className="rounded-md bg-brand-primary px-3 py-2 text-sm font-semibold text-white">Search</button>
                <input type="date" value={from} onChange={e => { setOffset(0); setFrom(e.target.value); }} className={input} aria-label="From" />
                <span className={muted}>to</span>
                <input type="date" value={to} onChange={e => { setOffset(0); setTo(e.target.value); }} className={input} aria-label="To" />
                <label className={`flex items-center gap-1 text-sm ${muted}`}><input type="checkbox" checked={failed} onChange={e => { setOffset(0); setFailed(e.target.checked); }} /> Failed only</label>
                <span className={`ml-auto text-xs ${muted}`}>Times in IST</span>
            </div>
            {error && <p className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
            <div className={`${card} overflow-x-auto`}>
                <table className="w-full text-sm">
                    <thead className={dark ? 'bg-gray-900/40' : 'bg-gray-50'}>
                        <tr>{['When', 'Who', 'Did', 'Target', 'From', 'Result'].map(h => <th key={h} className={`px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide ${muted}`}>{h}</th>)}</tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                        {!rows && <tr><td colSpan={6} className={`px-3 py-8 text-center ${muted}`}>Loading…</td></tr>}
                        {rows && rows.length === 0 && <tr><td colSpan={6} className={`px-3 py-8 text-center ${muted}`}>Nothing recorded for this filter.</td></tr>}
                        {rows?.map(r => (
                            <React.Fragment key={r.id}>
                                <tr className={`cursor-pointer ${dark ? 'hover:bg-gray-700/40' : 'hover:bg-gray-50'}`} onClick={() => setOpenId(openId === r.id ? null : r.id)}>
                                    <td className={`px-3 py-2 whitespace-nowrap ${muted}`}>{when(r.at)}</td>
                                    <td className="px-3 py-2"><span className={`font-medium ${strong}`}>{r.actor_name || '—'}</span>{r.actor_role && <span className={`block text-xs ${muted}`}>{r.actor_role}</span>}</td>
                                    <td className={`px-3 py-2 ${strong}`}>{r.action}</td>
                                    <td className={`px-3 py-2 ${muted}`}>{r.target || ''}</td>
                                    <td className={`px-3 py-2 whitespace-nowrap ${muted}`}>{CLIENT[r.client || ''] || r.client || ''}{r.ip ? <span className="block text-xs">{r.ip}</span> : null}</td>
                                    <td className="px-3 py-2"><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${statusCls(r.status)}`}>{r.status < 400 ? 'OK' : r.status === 401 || r.status === 403 ? 'Refused' : r.status < 500 ? 'Rejected' : 'Error'}</span></td>
                                </tr>
                                {openId === r.id && (
                                    <tr><td colSpan={6} className={`px-3 py-2 text-xs ${muted}`}>
                                        <span className="font-mono">{r.method} {r.route}</span>
                                        {r.details && <pre className="mt-1 whitespace-pre-wrap font-mono">{JSON.stringify(r.details, null, 1)}</pre>}
                                    </td></tr>
                                )}
                            </React.Fragment>
                        ))}
                    </tbody>
                </table>
            </div>
            <div className="mt-3 flex justify-between">
                <button type="button" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - limit))} className={`rounded-md border px-3 py-1.5 text-sm disabled:opacity-40 ${dark ? 'border-gray-600 text-gray-200' : 'border-gray-300 text-gray-700'}`}>Newer</button>
                <button type="button" disabled={!rows || rows.length < limit} onClick={() => setOffset(offset + limit)} className={`rounded-md border px-3 py-1.5 text-sm disabled:opacity-40 ${dark ? 'border-gray-600 text-gray-200' : 'border-gray-300 text-gray-700'}`}>Older</button>
            </div>
        </AdminLayout>
    );
};

export default AuditLogPage;
