import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
    ArrowDownRight, ArrowUpRight, BarChart3, BookOpen, CalendarCheck, FileText, IndianRupee, LayoutGrid, LogOut,
    Receipt, TrendingUp, UserMinus, UserPlus, Users, Wallet,
} from 'lucide-react';
import { EyeToggle, HiddenAmount } from './HiddenAmount';

// The owners' home: money, students and teachers at a glance, any month
// compared with any other, and twelve-month charts. Everything else is one
// tap away under "Switch to full admin".

export interface OwnerMonth {
    period: string; key: string; billed: number; collected: number; expenses: number; profit: number;
    new_students: number; left_students: number; active_students: number; attendance_pct: number | null; classes_marked: number;
}
interface OwnerTeacher { id: number; name: string; batches: number; students: number; classes_this: number; classes_last: number; attendance_this: number | null; attendance_last: number | null }
interface OwnerData { months: OwnerMonth[]; teachers: OwnerTeacher[]; courses: { name: string; students: number }[]; dues: { outstanding: number; students: number; overdue: number } }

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

const Kpi: React.FC<{ icon: React.ElementType; label: string; tint: string; value: React.ReactNode; change: React.ReactNode; sub?: string }> = ({ icon: Icon, label, tint, value, change, sub }) => (
    <div className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm dark:border-gray-700 dark:bg-gray-800">
        <div className="flex items-center gap-2">
            <span className={`flex h-9 w-9 items-center justify-center rounded-xl ${tint}`}><Icon className="h-[18px] w-[18px]" /></span>
            <span className="text-xs font-medium uppercase tracking-wide text-gray-500 dark:text-gray-400">{label}</span>
        </div>
        <div className="mt-3 text-2xl font-bold text-gray-900 dark:text-white">{value}</div>
        <div className="mt-1 flex items-center gap-2">{change}{sub && <span className="truncate text-xs text-gray-400">{sub}</span>}</div>
    </div>
);

const OwnerHome: React.FC<{ name?: string; onFullAdmin: () => void; onSignOut: () => void }> = ({ name, onFullAdmin, onSignOut }) => {
    const [data, setData] = useState<OwnerData | null>(null);
    const [error, setError] = useState('');
    const [show, setShow] = useState(false);
    const [sel, setSel] = useState(11);
    const [cmp, setCmp] = useState(10);

    useEffect(() => {
        fetch('/api/owner/overview', { credentials: 'include' })
            .then(async r => { const b = await r.json().catch(() => ({})); if (!r.ok) throw new Error(b.message || 'Could not load'); return b; })
            .then((d: OwnerData) => { setData(d); setSel(d.months.length - 1); setCmp(Math.max(0, d.months.length - 2)); })
            .catch(e => setError(e.message));
    }, []);

    const months = data?.months || [];
    const m = months[sel]; const c = months[cmp];
    const money = (n: number, short = false) => <HiddenAmount show={show}>{short ? shortInr(n) : inr(n)}</HiddenAmount>;
    const maxMoney = useMemo(() => Math.max(1, ...months.map(x => Math.max(x.collected, x.expenses, x.billed))), [months]);
    const maxStudents = useMemo(() => Math.max(1, ...months.map(x => x.active_students)), [months]);
    const maxCourse = Math.max(1, ...(data?.courses || []).map(x => x.students));
    const hour = new Date().getHours();
    const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';

    const MonthSelect: React.FC<{ value: number; onChange: (i: number) => void }> = ({ value, onChange }) => (
        <select value={value} onChange={e => onChange(Number(e.target.value))}
            className="rounded-lg border border-gray-300 bg-white py-1.5 pl-3 pr-8 text-sm font-medium text-gray-800 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100">
            {months.map((x, i) => <option key={x.key} value={i}>{x.period}</option>)}
        </select>
    );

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
                    {months.length > 0 && (
                        <div className="flex flex-wrap items-center gap-2 text-sm text-gray-600 dark:text-gray-300">
                            <span>Showing</span><MonthSelect value={sel} onChange={setSel} />
                            <span>compared with</span><MonthSelect value={cmp} onChange={setCmp} />
                        </div>
                    )}
                </div>

                {error && <div className="rounded-xl bg-red-50 p-4 text-sm text-red-700">{error}</div>}
                {!data && !error && <div className="py-20 text-center text-sm text-gray-500">Loading…</div>}

                {m && c && data && (
                    <>
                        {/* At a glance */}
                        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                            <Kpi icon={IndianRupee} label="Money received" tint="bg-emerald-50 text-emerald-600 dark:bg-emerald-900/40 dark:text-emerald-300" value={money(m.collected)} change={<Change now={m.collected} then={c.collected} />} sub={`vs ${monthShort(c.period)}`} />
                            <Kpi icon={Receipt} label="Fees billed" tint="bg-indigo-50 text-indigo-600 dark:bg-indigo-900/40 dark:text-indigo-300" value={money(m.billed)} change={<Change now={m.billed} then={c.billed} />} sub={m.billed ? `${Math.round((m.collected / m.billed) * 100)}% received` : undefined} />
                            <Kpi icon={Wallet} label="Expenses" tint="bg-amber-50 text-amber-600 dark:bg-amber-900/40 dark:text-amber-300" value={money(m.expenses)} change={<Change now={m.expenses} then={c.expenses} upIsBad />} sub={`vs ${monthShort(c.period)}`} />
                            <Kpi icon={TrendingUp} label="Profit" tint="bg-sky-50 text-sky-600 dark:bg-sky-900/40 dark:text-sky-300" value={money(m.profit)} change={<Change now={m.profit} then={c.profit} />} sub="received − expenses" />
                            <Kpi icon={Users} label="Active students" tint="bg-violet-50 text-violet-600 dark:bg-violet-900/40 dark:text-violet-300" value={m.active_students} change={<Change now={m.active_students} then={c.active_students} asCount />} sub={`vs ${monthShort(c.period)}`} />
                            <Kpi icon={UserPlus} label="New students" tint="bg-emerald-50 text-emerald-600 dark:bg-emerald-900/40 dark:text-emerald-300" value={m.new_students} change={<Change now={m.new_students} then={c.new_students} asCount />} sub={`vs ${monthShort(c.period)}`} />
                            <Kpi icon={UserMinus} label="Students left" tint="bg-red-50 text-red-600 dark:bg-red-900/40 dark:text-red-300" value={m.left_students} change={<Change now={m.left_students} then={c.left_students} upIsBad asCount />} sub={`vs ${monthShort(c.period)}`} />
                            <Kpi icon={CalendarCheck} label="Attendance" tint="bg-teal-50 text-teal-600 dark:bg-teal-900/40 dark:text-teal-300" value={m.attendance_pct == null ? '—' : `${m.attendance_pct}%`} change={m.attendance_pct != null && c.attendance_pct != null ? <Change now={m.attendance_pct} then={c.attendance_pct} asCount /> : <span className="text-xs text-gray-400">{m.classes_marked} classes marked</span>} />
                        </div>

                        {/* Charts */}
                        <div className="grid gap-5 lg:grid-cols-2">
                            <Card title="Money, last 12 months" action={<div className="flex gap-3 text-xs text-gray-500"><span className="flex items-center gap-1"><i className="h-2.5 w-2.5 rounded-sm bg-emerald-500" />Received</span><span className="flex items-center gap-1"><i className="h-2.5 w-2.5 rounded-sm bg-amber-400" />Expenses</span></div>}>
                                <div className="flex h-44 items-end gap-1.5">
                                    {months.map((x, i) => (
                                        <button key={x.key} type="button" onClick={() => setSel(i)} title={show ? `${x.period}: received ${inr(x.collected)}, expenses ${inr(x.expenses)}` : x.period}
                                            className={`group flex h-full flex-1 flex-col justify-end rounded-md px-0.5 ${i === sel ? 'bg-indigo-50 dark:bg-indigo-900/30' : ''}`}>
                                            <div className="flex h-full items-end justify-center gap-0.5">
                                                <div className="w-1/2 rounded-t bg-emerald-500 transition-all group-hover:bg-emerald-600" style={{ height: `${(x.collected / maxMoney) * 100}%`, minHeight: x.collected ? 3 : 0 }} />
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
                                        <button key={x.key} type="button" onClick={() => setSel(i)} title={`${x.period}: ${x.active_students} active, ${x.new_students} new, ${x.left_students} left`}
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
                                        <tr>{['Month', 'Received', 'Billed', 'Expenses', 'Profit', 'Active', 'New', 'Left', 'Attendance'].map(h => <th key={h} className="px-2 py-2 text-left font-medium">{h}</th>)}</tr>
                                    </thead>
                                    <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                                        {[...months].reverse().slice(0, 6).map(x => (
                                            <tr key={x.key} className={x.key === m.key ? 'bg-indigo-50/60 dark:bg-indigo-900/20' : x.key === c.key ? 'bg-gray-50 dark:bg-gray-700/30' : ''}>
                                                <td className="whitespace-nowrap px-2 py-2 font-medium text-gray-900 dark:text-white">{x.period}</td>
                                                <td className="px-2 py-2">{money(x.collected, true)}</td>
                                                <td className="px-2 py-2">{money(x.billed, true)}</td>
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
                            <Card title="Teachers this month" className="lg:col-span-2" action={<span className="text-xs text-gray-400">vs last month</span>}>
                                <div className="grid gap-3 sm:grid-cols-2">
                                    {data.teachers.filter(t => t.batches > 0).map(t => (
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
                                                    <p className="mt-0.5 flex items-center gap-1.5 text-base font-bold text-gray-900 dark:text-white">{t.classes_this}<Change now={t.classes_this} then={t.classes_last} asCount /></p>
                                                </div>
                                                <div className="rounded-lg bg-gray-50 p-2 dark:bg-gray-700/40">
                                                    <p className="text-gray-500">Students attending</p>
                                                    <p className="mt-0.5 flex items-center gap-1.5 text-base font-bold text-gray-900 dark:text-white">{t.attendance_this == null ? '—' : `${t.attendance_this}%`}{t.attendance_this != null && t.attendance_last != null && <Change now={t.attendance_this} then={t.attendance_last} asCount />}</p>
                                                </div>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            </Card>

                            <div className="space-y-5">
                                {/* Dues */}
                                <Card title="Still to collect">
                                    <p className="text-3xl font-bold text-gray-900 dark:text-white">{money(data.dues.outstanding)}</p>
                                    <p className="mt-1 text-sm text-gray-500">from {data.dues.students} students</p>
                                    <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-900/20 dark:text-red-300">Overdue: {money(data.dues.overdue)}</p>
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
        </div>
    );
};

export default OwnerHome;
