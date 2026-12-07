import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
    ArrowDownRight, ArrowUpRight, BarChart3, BookOpen, CalendarCheck, FileText, IndianRupee, LayoutGrid, LogOut,
    Receipt, TrendingUp, UserMinus, UserPlus, Users, Wallet,
} from 'lucide-react';
import { EyeToggle, HiddenAmount } from './HiddenAmount';
import OwnerDuesDrilldown, { OwnerDues } from './OwnerDues';

// The owners' home: money, students and teachers at a glance, any month
// compared with any other, and twelve-month charts. Everything else is one
// tap away under "Switch to full admin".

export interface OwnerMonth {
    period: string; key: string; billed: number; fee_collected?: number; collected: number;
    unpaid_students?: number; paid_students?: number;
    collected_by_method?: Record<string, number>; received_for?: { label: string; amount: number }[]; expenses: number; profit: number;
    new_students: number; left_students: number; active_students: number; attendance_pct: number | null; classes_marked: number;
    attendance_present?: number; attendance_total?: number;
}
interface OwnerTeacher {
    id: number; name: string; batches: number; students: number; classes_this: number; classes_last: number; attendance_this: number | null; attendance_last: number | null;
    monthly?: { key: string; classes: number; present: number; total: number }[];
}

/** One month, or a whole year added up. */
interface Period { id: string; label: string; short: string; keys: string[] }
interface Stats { unpaid_students: number | null; paid_students: number | null; fee_collected: number; by_method: Record<string, number>; received_for: { label: string; amount: number }[]; collected: number; billed: number; expenses: number; profit: number; new_students: number; left_students: number; active_students: number; attendance_pct: number | null; classes_marked: number }

const statsFor = (months: OwnerMonth[], keys: string[]): Stats => {
    const rows = months.filter(m => keys.includes(m.key));
    const sum = (f: (m: OwnerMonth) => number) => rows.reduce((t, m) => t + (Number(f(m)) || 0), 0);
    const present = sum(m => m.attendance_present ?? 0); const total = sum(m => m.attendance_total ?? 0);
    const last = rows[rows.length - 1];
    return {
        // Student counts only make sense for one month (a year would count people twice).
        unpaid_students: rows.length === 1 ? rows[0].unpaid_students ?? null : null,
        paid_students: rows.length === 1 ? rows[0].paid_students ?? null : null,
        fee_collected: sum(m => m.fee_collected ?? 0),
        by_method: rows.reduce((o, m) => { for (const [k, v] of Object.entries(m.collected_by_method || {})) o[k] = (o[k] || 0) + Number(v || 0); return o; }, {} as Record<string, number>),
        received_for: rows.length === 1 ? (rows[0].received_for || []) : [],
        collected: sum(m => m.collected), billed: sum(m => m.billed), expenses: sum(m => m.expenses), profit: sum(m => m.profit),
        new_students: sum(m => m.new_students), left_students: sum(m => m.left_students), active_students: last?.active_students ?? 0,
        attendance_pct: total ? Math.round((present / total) * 100) : rows.length === 1 ? rows[0].attendance_pct : null,
        classes_marked: sum(m => m.classes_marked),
    };
};
const teacherFor = (t: OwnerTeacher, keys: string[]) => {
    const rows = (t.monthly || []).filter(x => keys.includes(x.key));
    const classes = rows.reduce((a, x) => a + x.classes, 0);
    const present = rows.reduce((a, x) => a + x.present, 0); const total = rows.reduce((a, x) => a + x.total, 0);
    return { classes, attendance: total ? Math.round((present / total) * 100) : null };
};
interface OwnerData { months: OwnerMonth[]; teachers: OwnerTeacher[]; courses: { name: string; students: number }[]; dues: OwnerDues }

const inr = (n: number) => `₹${Math.round(n || 0).toLocaleString('en-IN')}`;
const shortInr = (n: number) => {
    const v = Math.abs(n || 0); const sign = n < 0 ? '−' : '';
    return v >= 100000 ? `${sign}₹${(v / 100000).toFixed(v >= 1000000 ? 0 : 1)}L` : v >= 1000 ? `${sign}₹${Math.round(v / 1000)}k` : `${sign}₹${Math.round(v)}`;
};
const monthShort = (period: string) => period.split(' ')[0].slice(0, 3);

/** "+12%" / "−5%" against the compared month; up is good unless [upIsBad]. */
const Change: React.FC<{ now: number; then: number; upIsBad?: boolean; asCount?: boolean }> = ({ now, then, upIsBad = false, asCount = false }) => {
    const diff = now - then;
    if (!then && !now) return <span className="text-xs text-gray-400">no change</span>;
    const label = asCount ? `${diff > 0 ? '+' : diff < 0 ? '−' : ''}${Math.abs(diff)}` : then ? `${diff >= 0 ? '+' : '−'}${Math.abs(Math.round((diff / Math.abs(then)) * 100))}%` : 'new';
    if (diff === 0) return <span className="text-xs text-gray-400">same</span>;
    const good = upIsBad ? diff < 0 : diff > 0;
    const Arrow = diff > 0 ? ArrowUpRight : ArrowDownRight;
    return (
        <span className={`inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-xs font-semibold ${good ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300' : 'bg-red-50 text-red-700 dark:bg-red-900/30 dark:text-red-300'}`}>
            <Arrow className="h-3 w-3" />{label}
        </span>
    );
};

const Card: React.FC<{ title?: string; action?: React.ReactNode; children: React.ReactNode; className?: string }> = ({ title, action, children, className = '' }) => (
    <section className={`rounded-2xl border border-gray-200 bg-white p-5 shadow-sm dark:border-gray-700 dark:bg-gray-800 ${className}`}>
        {(title || action) && (
            <div className="mb-4 flex items-center justify-between gap-2">
                {title && <h2 className="text-base font-semibold text-gray-900 dark:text-white">{title}</h2>}
                {action}
            </div>
        )}
        {children}
    </section>
);

const Kpi: React.FC<{ icon: React.ElementType; label: string; tint: string; value: React.ReactNode; change: React.ReactNode; sub?: React.ReactNode }> = ({ icon: Icon, label, tint, value, change, sub }) => (
    <div className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm dark:border-gray-700 dark:bg-gray-800">
        <div className="flex items-center gap-2">
            <span className={`flex h-9 w-9 items-center justify-center rounded-xl ${tint}`}><Icon className="h-[18px] w-[18px]" /></span>
            <span className="text-xs font-medium uppercase tracking-wide text-gray-500 dark:text-gray-400">{label}</span>
        </div>
        <div className="mt-3 text-2xl font-bold text-gray-900 dark:text-white">{value}</div>
        <div className="mt-1 flex items-center gap-2">{change}{sub && <span className="min-w-0 text-xs text-gray-400">{sub}</span>}</div>
    </div>
);

const OwnerHome: React.FC<{ name?: string; onFullAdmin: () => void; onSignOut: () => void }> = ({ name, onFullAdmin, onSignOut }) => {
    const [data, setData] = useState<OwnerData | null>(null);
    const [error, setError] = useState('');
    // Owners see the amounts straight away (the eye can still hide them).
    const [show, setShow] = useState(true);
    // Opens on the current month; comparing is a choice.
    const [mode, setMode] = useState<'month' | 'year'>('month');
    const [selId, setSelId] = useState('');
    const [compareOn, setCompareOn] = useState(false);
    const [cmpId, setCmpId] = useState('');
    // The "who hasn't paid" drill-down: undefined = closed, '' = all months.
    const [duesOpen, setDuesOpen] = useState<string | undefined>(undefined);

    useEffect(() => {
        fetch('/api/owner/overview', { credentials: 'include' })
            .then(async r => { const b = await r.json().catch(() => ({})); if (!r.ok) throw new Error(b.message || 'Could not load'); return b; })
            .then((d: OwnerData) => setData(d))
            .catch(e => setError(e.message));
    }, []);

    const allMonths = data?.months || [];
    // Charts and the table show the latest twelve months.
    const months = allMonths.slice(-12);
    const periods: Period[] = useMemo(() => {
        if (mode === 'month') return [...allMonths].reverse().map(x => ({ id: x.key, label: x.period, short: monthShort(x.period), keys: [x.key] }));
        const years = [...new Set(allMonths.map(x => x.key.slice(0, 4)))].sort().reverse();
        return years.map(y => ({ id: y, label: y, short: y, keys: allMonths.filter(x => x.key.startsWith(y)).map(x => x.key) }));
    }, [allMonths, mode]);
    const selP = periods.find(p => p.id === selId) || periods[0];
    const selIdx = selP ? periods.indexOf(selP) : 0;
    const cmpP = compareOn ? (periods.find(p => p.id === cmpId && p.id !== selP?.id) || periods[selIdx + 1]) : undefined;
    const m = selP ? statsFor(allMonths, selP.keys) : undefined;
    const c = cmpP ? statsFor(allMonths, cmpP.keys) : undefined;
    const sel = months.findIndex(x => mode === 'month' && x.key === selP?.id);
    const sameMonthLastYear = mode === 'month' && selP ? periods.find(p => p.id === `${Number(selP.id.slice(0, 4)) - 1}${selP.id.slice(4)}`) : undefined;
    const pickMode = (next: 'month' | 'year') => { setMode(next); setSelId(''); setCmpId(''); };
    const money = (n: number, short = false) => <HiddenAmount show={show}>{short ? shortInr(n) : inr(n)}</HiddenAmount>;
    const maxMoney = useMemo(() => Math.max(1, ...months.map(x => Math.max(x.fee_collected ?? 0, x.expenses))), [months]);
    const maxStudents = useMemo(() => Math.max(1, ...months.map(x => x.active_students)), [months]);
    const maxCourse = Math.max(1, ...(data?.courses || []).map(x => x.students));
    const hour = new Date().getHours();
    const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';

    const PeriodSelect: React.FC<{ value?: string; onChange: (id: string) => void; exclude?: string }> = ({ value, onChange, exclude }) => (
        <select value={value} onChange={e => onChange(e.target.value)}
            className="rounded-lg border border-gray-300 bg-white py-1.5 pl-3 pr-8 text-sm font-medium text-gray-800 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100">
            {periods.filter(p => p.id !== exclude).map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
        </select>
    );
    const chip = (active: boolean) => `rounded-full px-3 py-1 text-xs font-medium transition ${active ? 'bg-indigo-600 text-white' : 'bg-white text-gray-700 ring-1 ring-gray-200 hover:bg-gray-50 dark:bg-gray-800 dark:text-gray-200 dark:ring-gray-700'}`;
    const vs = cmpP ? `vs ${cmpP.short}` : undefined;
    // When comparing, each card also shows the other period's own figure.
    const was = (v: React.ReactNode) => (cmpP ? <span className="inline-flex items-center gap-1">{cmpP.short}: {v}</span> : undefined);
    // "Cash ₹30,200 · UPI ₹1,33,900" — the same split as Fee Management.
    const methodLine = (bm: Record<string, number>) => {
        const names: Record<string, string> = { cash: 'Cash', upi: 'UPI', online: 'Online', other: 'Other' };
        const parts = ['cash', 'upi', 'online', 'other'].filter(k => bm[k]).map(k => <span key={k} className="inline-flex items-center gap-1">{names[k]} {money(bm[k])}</span>);
        return parts.length ? <span className="inline-flex flex-wrap items-center gap-x-1">{parts.flatMap((p, n) => (n ? [<span key={`d${n}`}>·</span>, p] : [p]))}</span> : null;
    };
    // "December fees ₹1.6L · November fees ₹2.0L" — what the money in was for.
    const receivedLine = (rf: { label: string; amount: number }[]) => rf.length
        ? <span className="inline-flex flex-wrap items-center gap-x-1" title={rf.map(x => `${x.label}: ${inr(x.amount)}`).join('\n')}>{rf.flatMap((x, n) => {
            const el = <span key={x.label} className="inline-flex items-center gap-1">{/ \d{4} fees$/.test(x.label) ? `${x.label.slice(0, 3)} fees` : x.label} {money(x.amount)}</span>;
            return n ? [<span key={`d${n}`}>·</span>, el] : [el];
        })}</span>
        : null;
    const ch = (now: number, then: number | undefined, o: { upIsBad?: boolean; asCount?: boolean } = {}) =>
        compareOn && then !== undefined ? <Change now={now} then={then} {...o} /> : null;

    return (
        <div className="min-h-screen bg-gray-50 dark:bg-gray-900">
            {/* Top bar */}
            <header className="sticky top-0 z-20 border-b border-gray-200 bg-white/90 backdrop-blur dark:border-gray-700 dark:bg-gray-900/90">
                <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3">
                    <div className="flex items-center gap-3">
                        <img src="/danceImages/Nadanaloga.png" alt="Nadanaloga" className="h-9 w-auto" />
                        <span className="hidden rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700 sm:inline dark:bg-indigo-900/40 dark:text-indigo-300">Owner view</span>
                    </div>
                    <div className="flex items-center gap-2">
                        <span className="hidden sm:block"><EyeToggle show={show} onToggle={() => setShow(v => !v)} label /></span>
                        <span className="sm:hidden"><EyeToggle show={show} onToggle={() => setShow(v => !v)} /></span>
                        <button type="button" onClick={onFullAdmin}
                            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-gray-300 px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-800">
                            <LayoutGrid className="h-4 w-4" /><span className="hidden sm:inline">Switch to full admin</span><span className="sm:hidden">Full admin</span>
                        </button>
                        <button type="button" onClick={onSignOut} title="Sign out" className="rounded-full p-2 text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-800"><LogOut className="h-4 w-4" /></button>
                    </div>
                </div>
            </header>

            <main className="mx-auto max-w-6xl space-y-5 px-4 py-6">
                <div className="flex flex-wrap items-end justify-between gap-3">
                    <div>
                        <p className="text-sm text-gray-500 dark:text-gray-400">{new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</p>
                        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{greeting}{name ? `, ${name.split(' ')[0]}` : ''}</h1>
                    </div>
                </div>

                {selP && (
                    <div className="flex flex-col gap-3 rounded-2xl border border-gray-200 bg-white p-3 shadow-sm sm:flex-row sm:items-center sm:justify-between dark:border-gray-700 dark:bg-gray-800">
                        <div className="flex flex-wrap items-center gap-2">
                            <div className="inline-flex rounded-full bg-gray-100 p-0.5 dark:bg-gray-700">
                                {(['month', 'year'] as const).map(k => (
                                    <button key={k} type="button" onClick={() => pickMode(k)}
                                        className={`rounded-full px-4 py-1.5 text-sm font-medium transition ${mode === k ? 'bg-white text-indigo-700 shadow-sm dark:bg-gray-900 dark:text-indigo-300' : 'text-gray-600 dark:text-gray-300'}`}>
                                        {k === 'month' ? 'Month' : 'Year'}
                                    </button>
                                ))}
                            </div>
                            <PeriodSelect value={selP.id} onChange={setSelId} />
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                            <button type="button" onClick={() => setCompareOn(v => !v)} className={chip(compareOn)}>{compareOn ? 'Comparing' : 'Compare'}</button>
                            {compareOn && (
                                <>
                                    <span className="text-sm text-gray-500">with</span>
                                    <PeriodSelect value={cmpP?.id} onChange={setCmpId} exclude={selP.id} />
                                    {periods[selIdx + 1] && <button type="button" onClick={() => setCmpId(periods[selIdx + 1].id)} className={chip(cmpP?.id === periods[selIdx + 1].id)}>{mode === 'month' ? 'Previous month' : 'Previous year'}</button>}
                                    {sameMonthLastYear && <button type="button" onClick={() => setCmpId(sameMonthLastYear.id)} className={chip(cmpP?.id === sameMonthLastYear.id)}>Same month last year</button>}
                                </>
                            )}
                        </div>
                    </div>
                )}

                {error && <div className="rounded-xl bg-red-50 p-4 text-sm text-red-700">{error}</div>}
                {!data && !error && <div className="py-20 text-center text-sm text-gray-500">Loading…</div>}

                {m && selP && data && (
                    <>
                        {/* At a glance */}
                        <p className="-mb-2 px-1 text-sm text-gray-500 dark:text-gray-400">
                            Showing <b className="text-gray-900 dark:text-white">{selP.label}</b>
                            {cmpP && <> · compared with <b className="text-gray-700 dark:text-gray-200">{cmpP.label}</b></>}
                        </p>
                        {c && cmpP ? (
                            /* Comparing: both periods side by side, row by row. */
                            <Card>
                                <div className="overflow-x-auto">
                                    <table className="w-full min-w-[30rem] text-sm">
                                        <thead>
                                            <tr className="text-left text-xs uppercase tracking-wide text-gray-500 dark:text-gray-400">
                                                <th className="px-2 py-2 font-medium"></th>
                                                <th className="px-2 py-2 text-right font-semibold text-indigo-700 dark:text-indigo-300">{selP.label}</th>
                                                <th className="px-2 py-2 text-right font-semibold text-gray-600 dark:text-gray-300">{cmpP.label}</th>
                                                <th className="px-2 py-2 text-right font-medium">Change</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                                            {([
                                                ['Billed', m.billed, c.billed, 'money'],
                                                ['Collected', m.fee_collected, c.fee_collected, 'money'],
                                                ['Outstanding', Math.max(0, m.billed - m.fee_collected), Math.max(0, c.billed - c.fee_collected), 'money', true],
                                                ['Expenses', m.expenses, c.expenses, 'money', true],
                                                ['Profit', m.profit, c.profit, 'money'],
                                                ['Students paid', m.paid_students, c.paid_students, 'count'],
                                                ['Students not paid', m.unpaid_students, c.unpaid_students, 'count', true],
                                                ['Active students', m.active_students, c.active_students, 'count'],
                                                ['New students', m.new_students, c.new_students, 'count'],
                                                ['Students left', m.left_students, c.left_students, 'count', true],
                                                ['Attendance', m.attendance_pct, c.attendance_pct, 'pct'],
                                                ['Classes marked', m.classes_marked, c.classes_marked, 'count'],
                                            ] as [string, number | null, number | null, 'money' | 'count' | 'pct', boolean?][]).map(([label, a, b, kind, upIsBad]) => {
                                                const cell = (v: number | null) => v == null ? '—' : kind === 'money' ? money(v) : kind === 'pct' ? `${v}%` : v;
                                                return (
                                                    <tr key={label}>
                                                        <td className="px-2 py-2.5 font-medium text-gray-700 dark:text-gray-200">{label}</td>
                                                        <td className="px-2 py-2.5 text-right text-base font-bold text-gray-900 dark:text-white">{cell(a)}</td>
                                                        <td className="px-2 py-2.5 text-right text-base font-semibold text-gray-600 dark:text-gray-300">{cell(b)}</td>
                                                        <td className="px-2 py-2.5 text-right">{a != null && b != null ? <Change now={a} then={b} upIsBad={!!upIsBad} asCount={kind !== 'money'} /> : <span className="text-xs text-gray-400">—</span>}</td>
                                                    </tr>
                                                );
                                            })}
                                        </tbody>
                                    </table>
                                </div>
                            </Card>
                        ) : (
                        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                            <Kpi icon={Receipt} label="Billed" tint="bg-indigo-50 text-indigo-600 dark:bg-indigo-900/40 dark:text-indigo-300" value={money(m.billed)} change={ch(m.billed, c?.billed)} sub={was(c && money(c.billed)) || <span className="inline-flex flex-wrap items-center gap-x-1">Outstanding {money(Math.max(0, m.billed - m.fee_collected))}{m.unpaid_students != null && <b className="font-semibold text-red-600 dark:text-red-400">· {m.unpaid_students} student{m.unpaid_students === 1 ? "" : "s"} not paid</b>}</span>} />
                            <Kpi icon={IndianRupee} label="Collected" tint="bg-emerald-50 text-emerald-600 dark:bg-emerald-900/40 dark:text-emerald-300" value={money(m.fee_collected)} change={ch(m.fee_collected, c?.fee_collected)} sub={was(c && money(c.fee_collected)) || <span className="inline-flex flex-wrap items-center gap-x-1">{m.paid_students != null && <b className="font-semibold text-emerald-700 dark:text-emerald-400">{m.paid_students} student{m.paid_students === 1 ? "" : "s"} paid</b>}{m.paid_students != null && methodLine(m.by_method) && <span>·</span>}{methodLine(m.by_method) ?? (m.paid_students == null && m.billed ? `${Math.round((m.fee_collected / m.billed) * 100)}% of billed` : null)}</span>} />
                            <Kpi icon={Wallet} label="Expenses" tint="bg-amber-50 text-amber-600 dark:bg-amber-900/40 dark:text-amber-300" value={money(m.expenses)} change={ch(m.expenses, c?.expenses, { upIsBad: true })} sub={was(c && money(c.expenses)) || selP.label} />
                            <Kpi icon={TrendingUp} label="Profit" tint="bg-violet-50 text-violet-600 dark:bg-violet-900/40 dark:text-violet-300" value={money(m.profit)} change={ch(m.profit, c?.profit)} sub={was(c && money(c.profit)) || 'Collected − expenses'} />
                            <Kpi icon={Users} label="Active students" tint="bg-violet-50 text-violet-600 dark:bg-violet-900/40 dark:text-violet-300" value={m.active_students} change={ch(m.active_students, c?.active_students, { asCount: true })} sub={was(c?.active_students) || (mode === 'year' ? 'at the end of the year' : 'this month')} />
                            <Kpi icon={UserPlus} label="New students" tint="bg-emerald-50 text-emerald-600 dark:bg-emerald-900/40 dark:text-emerald-300" value={m.new_students} change={ch(m.new_students, c?.new_students, { asCount: true })} sub={was(c?.new_students) || 'joined'} />
                            <Kpi icon={UserMinus} label="Students left" tint="bg-red-50 text-red-600 dark:bg-red-900/40 dark:text-red-300" value={m.left_students} change={ch(m.left_students, c?.left_students, { upIsBad: true, asCount: true })} sub={was(c?.left_students) || 'removed or inactive'} />
                            <Kpi icon={CalendarCheck} label="Attendance" tint="bg-teal-50 text-teal-600 dark:bg-teal-900/40 dark:text-teal-300" value={m.attendance_pct == null ? '—' : `${m.attendance_pct}%`}
                                change={m.attendance_pct != null && c?.attendance_pct != null ? ch(m.attendance_pct, c.attendance_pct, { asCount: true }) : null} sub={c && m.attendance_pct != null && c.attendance_pct != null ? was(`${c.attendance_pct}%`) : `${m.classes_marked} classes marked`} />
                        </div>
                        )}

                        {/* Charts */}
                        <div className="grid gap-5 lg:grid-cols-2">
                            <Card title="Money, last 12 months" action={<div className="flex gap-3 text-xs text-gray-500"><span className="flex items-center gap-1"><i className="h-2.5 w-2.5 rounded-sm bg-emerald-500" />Collected</span><span className="flex items-center gap-1"><i className="h-2.5 w-2.5 rounded-sm bg-amber-400" />Expenses</span></div>}>
                                <div className="flex h-44 items-end gap-1.5">
                                    {months.map((x, i) => (
                                        <button key={x.key} type="button" onClick={() => { setMode('month'); setSelId(x.key); }} title={show ? `${x.period}: collected ${inr(x.fee_collected ?? 0)}, expenses ${inr(x.expenses)}` : x.period}
                                            className={`group flex h-full flex-1 flex-col justify-end rounded-md px-0.5 ${i === sel ? 'bg-indigo-50 dark:bg-indigo-900/30' : ''}`}>
                                            <div className="flex h-full items-end justify-center gap-0.5">
                                                <div className="w-1/2 rounded-t bg-emerald-500 transition-all group-hover:bg-emerald-600" style={{ height: `${((x.fee_collected ?? 0) / maxMoney) * 100}%`, minHeight: x.fee_collected ? 3 : 0 }} />
                                                <div className="w-1/2 rounded-t bg-amber-400 transition-all group-hover:bg-amber-500" style={{ height: `${(x.expenses / maxMoney) * 100}%`, minHeight: x.expenses ? 3 : 0 }} />
                                            </div>
                                            <span className={`mt-1 text-center text-[10px] ${i === sel ? 'font-semibold text-indigo-700 dark:text-indigo-300' : 'text-gray-400'}`}>{monthShort(x.period)}</span>
                                        </button>
                                    ))}
                                </div>
                            </Card>
                            <Card title="Students, last 12 months" action={<div className="flex gap-3 text-xs text-gray-500"><span className="flex items-center gap-1"><i className="h-2.5 w-2.5 rounded-sm bg-violet-500" />Active</span><span className="flex items-center gap-1"><i className="h-2.5 w-2.5 rounded-full bg-emerald-500" />New</span></div>}>
                                <div className="flex h-44 items-end gap-1.5">
                                    {months.map((x, i) => (
                                        <button key={x.key} type="button" onClick={() => { setMode('month'); setSelId(x.key); }} title={`${x.period}: ${x.active_students} active, ${x.new_students} new, ${x.left_students} left`}
                                            className={`flex h-full flex-1 flex-col justify-end rounded-md px-0.5 ${i === sel ? 'bg-indigo-50 dark:bg-indigo-900/30' : ''}`}>
                                            <span className="mb-0.5 text-center text-[10px] font-semibold text-gray-600 dark:text-gray-300">{x.active_students || ''}</span>
                                            <div className="relative mx-auto w-3/4 rounded-t bg-violet-500" style={{ height: `${(x.active_students / maxStudents) * 85}%`, minHeight: x.active_students ? 3 : 0 }}>
                                                {x.new_students > 0 && <span className="absolute -top-1.5 left-1/2 h-3 w-3 -translate-x-1/2 rounded-full border-2 border-white bg-emerald-500" />}
                                            </div>
                                            <span className={`mt-1 text-center text-[10px] ${i === sel ? 'font-semibold text-indigo-700 dark:text-indigo-300' : 'text-gray-400'}`}>{monthShort(x.period)}</span>
                                        </button>
                                    ))}
                                </div>
                            </Card>
                        </div>

                        {/* Month by month */}
                        <Card title="Month by month">
                            <div className="-mx-2 overflow-x-auto">
                                <table className="w-full min-w-[640px] text-sm">
                                    <thead className="text-xs uppercase text-gray-500 dark:text-gray-400">
                                        <tr>{['Month', 'Billed', 'Collected', 'Expenses', 'Profit', 'Active', 'New', 'Left', 'Attendance'].map(h => <th key={h} className="px-2 py-2 text-left font-medium">{h}</th>)}</tr>
                                    </thead>
                                    <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                                        {[...months].reverse().slice(0, 6).map(x => (
                                            <tr key={x.key} className={selP.keys.includes(x.key) ? 'bg-indigo-50/60 dark:bg-indigo-900/20' : cmpP?.keys.includes(x.key) ? 'bg-gray-50 dark:bg-gray-700/30' : ''}>
                                                <td className="whitespace-nowrap px-2 py-2 font-medium text-gray-900 dark:text-white">{x.period}</td>
                                                <td className="px-2 py-2">{money(x.billed, true)}</td>
                                                <td className="px-2 py-2">{money(x.fee_collected ?? 0, true)}</td>
                                                <td className="px-2 py-2">{money(x.expenses, true)}</td>
                                                <td className={`px-2 py-2 font-semibold ${show ? (x.profit < 0 ? 'text-red-600' : 'text-emerald-700 dark:text-emerald-300') : ''}`}>{money(x.profit, true)}</td>
                                                <td className="px-2 py-2">{x.active_students}</td>
                                                <td className="px-2 py-2 text-emerald-700 dark:text-emerald-300">{x.new_students ? `+${x.new_students}` : '—'}</td>
                                                <td className="px-2 py-2 text-red-600">{x.left_students ? `−${x.left_students}` : '—'}</td>
                                                <td className="px-2 py-2">{x.attendance_pct == null ? '—' : `${x.attendance_pct}%`}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        </Card>

                        <div className="grid gap-5 lg:grid-cols-3">
                            {/* Teachers */}
                            <Card title={`Teachers · ${selP.label}`} className="lg:col-span-2" action={vs ? <span className="text-xs text-gray-400">{vs}</span> : undefined}>
                                <div className="grid gap-3 sm:grid-cols-2">
                                    {data.teachers.filter(t => t.batches > 0).map(t => { const tn = teacherFor(t, selP.keys); const tc = cmpP ? teacherFor(t, cmpP.keys) : undefined; return (
                                        <div key={t.id} className="rounded-xl border border-gray-100 p-3 dark:border-gray-700">
                                            <div className="flex items-center gap-3">
                                                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-teal-50 text-sm font-bold text-teal-700 dark:bg-teal-900/40 dark:text-teal-300">{t.name.trim()[0]?.toUpperCase()}</span>
                                                <div className="min-w-0">
                                                    <p className="truncate font-semibold text-gray-900 dark:text-white">{t.name}</p>
                                                    <p className="text-xs text-gray-500">{t.batches} {t.batches === 1 ? 'batch' : 'batches'} · {t.students} students</p>
                                                </div>
                                            </div>
                                            <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
                                                <div className="rounded-lg bg-gray-50 p-2 dark:bg-gray-700/40">
                                                    <p className="text-gray-500">Classes marked</p>
                                                    <p className="mt-0.5 flex items-center gap-1.5 text-base font-bold text-gray-900 dark:text-white">{tn.classes}{ch(tn.classes, tc?.classes, { asCount: true })}</p>
                                                </div>
                                                <div className="rounded-lg bg-gray-50 p-2 dark:bg-gray-700/40">
                                                    <p className="text-gray-500">Students attending</p>
                                                    <p className="mt-0.5 flex items-center gap-1.5 text-base font-bold text-gray-900 dark:text-white">{tn.attendance == null ? '—' : `${tn.attendance}%`}{tn.attendance != null && tc?.attendance != null && ch(tn.attendance, tc.attendance, { asCount: true })}</p>
                                                </div>
                                            </div>
                                        </div>
                                    ); })}
                                </div>
                            </Card>

                            <div className="space-y-5">
                                {/* Dues */}
                                <Card title="Outstanding, all months" action={<button type="button" onClick={() => setDuesOpen('')} className="text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-300">See who →</button>}>
                                    <button type="button" onClick={() => setDuesOpen('')} className="block w-full text-left">
                                        <p className="text-3xl font-bold text-gray-900 dark:text-white">{money(data.dues.outstanding)}</p>
                                        <p className="mt-1 text-sm text-gray-500">{data.dues.active_students
                                            ? <>{data.dues.active_owing ?? data.dues.students} of {data.dues.active_students} students still owe · <span className="text-emerald-700 dark:text-emerald-400">{data.dues.active_students - (data.dues.active_owing ?? 0)} fully paid</span>{data.dues.students > (data.dues.active_owing ?? data.dues.students) ? ` · plus ${data.dues.students - (data.dues.active_owing ?? 0)} who left` : ''}</>
                                            : <>from {data.dues.students} students</>}</p>
                                        <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-900/20 dark:text-red-300">Overdue: {money(data.dues.overdue)}</p>
                                    </button>
                                    {(data.dues.by_month || []).length > 0 && (
                                        <div className="mt-3 divide-y divide-gray-100 dark:divide-gray-700">
                                            {(data.dues.by_month || []).slice(0, 4).map(x => (
                                                <button key={x.period} type="button" onClick={() => setDuesOpen(x.period)}
                                                    className="flex w-full items-center justify-between gap-2 py-2 text-left text-sm hover:text-indigo-700 dark:hover:text-indigo-300">
                                                    <span className="text-gray-700 dark:text-gray-200">{x.period} <span className="block text-xs text-gray-400">{x.students} not paid{x.paid_students != null ? ` · ${x.paid_students} paid` : ''}</span></span>
                                                    <span className={`font-semibold ${x.overdue > 0 ? 'text-red-600 dark:text-red-400' : 'text-gray-900 dark:text-white'}`}>{money(x.amount)}</span>
                                                </button>
                                            ))}
                                        </div>
                                    )}
                                </Card>
                                {/* Money received — overall, not tied to the month picked above */}
                                <Card title="Money received">
                                    <p className="-mt-2 mb-3 text-xs text-gray-500 dark:text-gray-400">All payments that came in each month, for any month's fees or extra bills.</p>
                                    <div className="divide-y divide-gray-100 dark:divide-gray-700">
                                        {[...allMonths].reverse().slice(0, 4).map(x => (
                                            <div key={x.key} className="py-2">
                                                <div className="flex items-center justify-between gap-2 text-sm">
                                                    <span className="font-medium text-gray-800 dark:text-gray-100">{x.period}</span>
                                                    <span className="font-semibold text-gray-900 dark:text-white">{money(x.collected)}</span>
                                                </div>
                                                {(x.received_for || []).length > 0 && <div className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">{receivedLine(x.received_for || [])}</div>}
                                            </div>
                                        ))}
                                    </div>
                                </Card>
                                {/* Courses */}
                                <Card title="Students by course">
                                    <div className="space-y-3">
                                        {data.courses.map(x => (
                                            <div key={x.name}>
                                                <div className="mb-1 flex justify-between text-sm"><span className="text-gray-700 dark:text-gray-200">{x.name}</span><span className="font-semibold text-gray-900 dark:text-white">{x.students}</span></div>
                                                <div className="h-2 rounded-full bg-gray-100 dark:bg-gray-700"><div className="h-2 rounded-full bg-gradient-to-r from-indigo-500 to-violet-500" style={{ width: `${(x.students / maxCourse) * 100}%` }} /></div>
                                            </div>
                                        ))}
                                    </div>
                                </Card>
                            </div>
                        </div>

                        {/* Reports */}
                        <Card title="Reports">
                            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                                {([
                                    ['/admin/fees', 'Fees', 'Bills and collections', Receipt],
                                    ['/admin/accounts', 'Accounts', 'Profit and loss', BarChart3],
                                    ['/admin/reports', 'Reports', 'Dues and rosters', FileText],
                                    ['/admin/expenses', 'Expenses', 'Spending', BookOpen],
                                ] as [string, string, string, React.ElementType][]).map(([to, title, sub, Icon]) => (
                                    <Link key={to} to={to} onClick={onFullAdmin}
                                        className="flex items-center gap-3 rounded-xl border border-gray-200 p-3 transition hover:border-indigo-200 hover:bg-indigo-50/40 dark:border-gray-700 dark:hover:bg-gray-700/40">
                                        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 dark:bg-indigo-900/40 dark:text-indigo-300"><Icon className="h-4 w-4" /></span>
                                        <span className="min-w-0"><span className="block text-sm font-semibold text-gray-900 dark:text-white">{title}</span><span className="block truncate text-xs text-gray-500">{sub}</span></span>
                                    </Link>
                                ))}
                            </div>
                        </Card>
                    </>
                )}
            </main>
            {duesOpen !== undefined && data && (
                <OwnerDuesDrilldown dues={data.dues} show={show} initialMonth={duesOpen || undefined} onClose={() => setDuesOpen(undefined)} />
            )}
        </div>
    );
};

export default OwnerHome;
