import React, { useEffect, useState } from 'react';
import { IndianRupee, ImageIcon, ShieldCheck, UserCog } from 'lucide-react';
import AdminLayout from '../../components/admin/AdminLayout';
import AdminPageHeader from '../../components/admin/AdminPageHeader';
import { useTheme } from '../../contexts/ThemeContext';

// Super admin only. Top: staff activity for a period — one card per admin
// (the super admin included): cash collected, screenshots approved, bills
// adjusted, sign-ups approved, people edited… Click a card to see that
// admin's full trail below. Bottom: the audit log itself, newest first.

interface Row { id: number; at: string; actor_id: number | null; actor_name: string | null; actor_role: string | null; method: string; route: string; action: string; target: string | null; status: number; ip: string | null; client: string | null; details: Record<string, unknown> | null }
interface AdminSummary { actor_id: number; actor_name: string; super_admin: boolean; active: boolean; actions: Record<string, number>; total_actions: number; failed: number; sign_ins: number; last_active: string | null; cash_total: number; cash_receipts: number; upi_total: number; upi_receipts: number }

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const when = (s: string) => new Date(s).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
const rupees = (n: number) => `₹${Math.round(n || 0).toLocaleString('en-IN')}`;
const CLIENT: Record<string, string> = { android: 'Android app', iphone: 'iPhone app', website: 'Website' };
const KEY_ACTIONS = ['Checked a payment screenshot', 'Adjusted a bill', 'Reversed a receipt', 'Approved a sign-up', 'Edited a person', 'Deleted a person', 'Password reset to default', 'Registered', 'Cancelled a class', 'Scheduled a make-up', 'Decided a leave request', 'Generated monthly bills', 'Added an expense', 'Changed staff admins'];

const AuditLogPage: React.FC = () => {
    const { theme } = useTheme();
    const dark = theme === 'dark';
    const now = new Date();
    const [from, setFrom] = useState(iso(new Date(now.getFullYear(), now.getMonth(), 1)));
    const [to, setTo] = useState(iso(now));
    const [summary, setSummary] = useState<AdminSummary[] | null>(null);
    const [rows, setRows] = useState<Row[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [q, setQ] = useState('');
    const [actor, setActor] = useState('');
    const [failed, setFailed] = useState(false);
    const [offset, setOffset] = useState(0);
    const [openId, setOpenId] = useState<number | null>(null);
    const limit = 100;

    const loadSummary = async () => {
        try {
            const r = await fetch(`/api/admin/audit/summary?from=${from}&to=${to}`, { credentials: 'include' });
            const d = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(d.message || 'Could not load staff activity.');
            setSummary(d.admins);
        } catch (e) { setError(e instanceof Error ? e.message : 'Could not load staff activity.'); }
    };
    const loadRows = async () => {
        const p = new URLSearchParams({ limit: String(limit), offset: String(offset), from, to });
        if (q.trim()) p.set('q', q.trim());
        if (actor) p.set('actor_id', actor);
        if (failed) p.set('failed', '1');
        try {
            const r = await fetch(`/api/admin/audit?${p}`, { credentials: 'include' });
            const d = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(d.message || 'Could not load the audit log.');
            setRows(d.rows); setError(null);
        } catch (e) { setError(e instanceof Error ? e.message : 'Could not load the audit log.'); }
    };
    useEffect(() => { loadSummary(); }, [from, to]); // eslint-disable-line react-hooks/exhaustive-deps
    useEffect(() => { loadRows(); }, [offset, from, to, actor, failed]); // eslint-disable-line react-hooks/exhaustive-deps

    const card = `rounded-xl border ${dark ? 'border-gray-700 bg-gray-800' : 'border-gray-200 bg-white'}`;
    const muted = dark ? 'text-gray-400' : 'text-gray-500';
    const strong = dark ? 'text-white' : 'text-gray-900';
    const input = 'form-input h-9 rounded-lg border-gray-300 py-1 text-sm dark:border-gray-600 dark:bg-gray-900 dark:text-white';
    const select = 'form-select h-9 rounded-lg border-gray-300 py-1 pl-3 pr-8 text-sm dark:border-gray-600 dark:bg-gray-900 dark:text-white';
    const chip = (on: boolean) => `rounded-full px-3 py-1 text-sm font-medium ${on ? 'bg-brand-primary text-white' : dark ? 'bg-gray-700 text-gray-200' : 'bg-gray-100 text-gray-700'}`;
    const statusCls = (s: number) => s >= 500 ? 'bg-red-100 text-red-700' : s >= 400 ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-700';
    const preset = (k: 'this' | 'last' | 'week') => {
        const n = new Date();
        if (k === 'this') { setFrom(iso(new Date(n.getFullYear(), n.getMonth(), 1))); setTo(iso(n)); }
        if (k === 'last') { setFrom(iso(new Date(n.getFullYear(), n.getMonth() - 1, 1))); setTo(iso(new Date(n.getFullYear(), n.getMonth(), 0))); }
        if (k === 'week') { const d = new Date(n); d.setDate(n.getDate() - 6); setFrom(iso(d)); setTo(iso(n)); }
        setOffset(0);
    };

    return (
        <AdminLayout>
            <AdminPageHeader title="Audit log" subtitle="Who did what, when, from where — every admin, the super admin included. Times in IST." />

            <div className={`${card} mb-4 flex flex-wrap items-center gap-2 p-3`}>
                <button type="button" className={chip(false)} onClick={() => preset('week')}>Last 7 days</button>
                <button type="button" className={chip(false)} onClick={() => preset('this')}>This month</button>
                <button type="button" className={chip(false)} onClick={() => preset('last')}>Last month</button>
                <input type="date" value={from} onChange={e => { setOffset(0); setFrom(e.target.value); }} className={input} aria-label="From" />
                <span className={muted}>to</span>
                <input type="date" value={to} min={from} onChange={e => { setOffset(0); setTo(e.target.value); }} className={input} aria-label="To" />
            </div>

            {error && <p className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

            {/* Staff activity */}
            <h2 className={`mb-2 text-base font-semibold ${strong}`}>Staff activity</h2>
            <div className="mb-6 grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
                {summary === null && <p className={muted}>Loading…</p>}
                {summary?.map(a => {
                    const on = actor === String(a.actor_id);
                    const screenshots = a.actions['Checked a payment screenshot'] || 0;
                    const others = KEY_ACTIONS.filter(k => a.actions[k]).map(k => `${a.actions[k]} × ${k.toLowerCase()}`);
                    return (
                        <button type="button" key={a.actor_id} onClick={() => { setOffset(0); setActor(on ? '' : String(a.actor_id)); }}
                            className={`${card} p-4 text-left transition hover:shadow ${on ? 'ring-2 ring-brand-primary' : ''} ${!a.active ? 'opacity-70' : ''}`}>
                            <div className="flex items-center justify-between gap-2">
                                <span className={`flex items-center gap-2 font-semibold ${strong}`}>
                                    {a.super_admin ? <ShieldCheck className="h-4 w-4 text-indigo-600" /> : <UserCog className="h-4 w-4 text-gray-400" />}
                                    {a.actor_name}
                                </span>
                                <span className={`text-xs ${muted}`}>{a.super_admin ? 'Super admin' : a.active ? 'Staff admin' : 'Turned off'}</span>
                            </div>
                            <div className="mt-3 grid grid-cols-2 gap-2">
                                <div className={`rounded-lg px-2.5 py-2 ${dark ? 'bg-gray-900/50' : 'bg-emerald-50'}`}>
                                    <p className={`flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide ${muted}`}><IndianRupee className="h-3 w-3" /> Cash collected</p>
                                    <p className="text-lg font-semibold text-emerald-700 dark:text-emerald-300">{rupees(a.cash_total)}</p>
                                    <p className={`text-xs ${muted}`}>{a.cash_receipts} receipt{a.cash_receipts === 1 ? '' : 's'}</p>
                                </div>
                                <div className={`rounded-lg px-2.5 py-2 ${dark ? 'bg-gray-900/50' : 'bg-indigo-50'}`}>
                                    <p className={`flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide ${muted}`}><ImageIcon className="h-3 w-3" /> UPI approved</p>
                                    <p className="text-lg font-semibold text-indigo-700 dark:text-indigo-300">{rupees(a.upi_total)}</p>
                                    <p className={`text-xs ${muted}`}>{a.upi_receipts} receipt{a.upi_receipts === 1 ? '' : 's'}{screenshots ? ` · ${screenshots} checked` : ''}</p>
                                </div>
                            </div>
                            <p className={`mt-2 text-xs ${muted}`}>
                                {a.total_actions} action{a.total_actions === 1 ? '' : 's'} · {a.sign_ins} sign-in{a.sign_ins === 1 ? '' : 's'}{a.failed ? ` · ${a.failed} refused` : ''}{a.last_active ? ` · last active ${when(a.last_active)}` : ' · no activity in this period'}
                            </p>
                            {others.length > 0 && <p className={`mt-1 text-xs ${strong}`}>{others.slice(0, 4).join(' · ')}{others.length > 4 ? ` · +${others.length - 4} more` : ''}</p>}
                        </button>
                    );
                })}
            </div>

            {/* The trail */}
            <div className="mb-2 flex flex-wrap items-center gap-2">
                <h2 className={`text-base font-semibold ${strong}`}>{actor ? `${summary?.find(a => String(a.actor_id) === actor)?.actor_name || 'This admin'}'s trail` : 'Everything'}</h2>
                {actor && <button type="button" onClick={() => { setActor(''); setOffset(0); }} className={`text-xs ${muted} underline`}>show everyone</button>}
            </div>
            <div className={`${card} mb-3 flex flex-wrap items-center gap-2 p-3`}>
                <input value={q} onChange={e => setQ(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { setOffset(0); loadRows(); } }} placeholder="Search name, action, target…" className={`${input} w-64`} />
                <button type="button" onClick={() => { setOffset(0); loadRows(); }} className="rounded-md bg-brand-primary px-3 py-2 text-sm font-semibold text-white">Search</button>
                <select value={actor} onChange={e => { setOffset(0); setActor(e.target.value); }} className={select} aria-label="Admin">
                    <option value="">All admins and families</option>
                    {summary?.map(a => <option key={a.actor_id} value={a.actor_id}>{a.actor_name}</option>)}
                </select>
                <label className={`flex items-center gap-1 text-sm ${muted}`}><input type="checkbox" checked={failed} onChange={e => { setOffset(0); setFailed(e.target.checked); }} /> Refused / failed only</label>
            </div>
            <div className={`${card} overflow-x-auto`}>
                <table className="w-full text-sm">
                    <thead className={dark ? 'bg-gray-900/40' : 'bg-gray-50'}>
                        <tr>{['When', 'Who', 'Did what', 'To whom / what', 'From', 'Result'].map(h => <th key={h} className={`px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide ${muted}`}>{h}</th>)}</tr>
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
