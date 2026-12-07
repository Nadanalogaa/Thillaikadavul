import React, { useEffect, useMemo, useState } from 'react';
import { ChevronRight, Phone, Search, X } from 'lucide-react';
import { HiddenAmount } from './HiddenAmount';

export interface DuesMonth { period: string; amount: number; overdue: number; bills: number; students: number; paid_students?: number | null }
export interface DuesStudent {
    id: number; name: string; user_id?: string; phone?: string; parent_name?: string;
    amount: number; overdue: number; months: string[]; oldest_due?: string | null;
}
export interface OwnerDues {
    outstanding: number; students: number; overdue: number;
    /** Active students in all, and how many of them still owe. */
    active_students?: number; active_owing?: number;
    by_month?: DuesMonth[]; by_student?: DuesStudent[];
}

const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;
const shortMonth = (p: string) => { const [m, y] = p.split(' '); return y ? `${m.slice(0, 3)} ${y.slice(2)}` : p; };

/** Who still owes, from any month: by month, then the students behind it. */
const OwnerDuesDrilldown: React.FC<{ dues: OwnerDues; show: boolean; onClose: () => void; initialMonth?: string }> = ({ dues, show, onClose, initialMonth }) => {
    const [tab, setTab] = useState<'month' | 'student'>(initialMonth ? 'student' : 'month');
    const [month, setMonth] = useState<string>(initialMonth || '');
    const [q, setQ] = useState('');
    const [onlyLate, setOnlyLate] = useState(false);
    const money = (n: number) => <HiddenAmount show={show}>{inr(n)}</HiddenAmount>;

    useEffect(() => {
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
        window.addEventListener('keydown', onKey);
        document.body.style.overflow = 'hidden';
        return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = ''; };
    }, [onClose]);

    const months = dues.by_month || [];
    const students = useMemo(() => {
        const needle = q.trim().toLowerCase();
        const digits = needle.replace(/\D/g, '');
        return (dues.by_student || []).filter(s =>
            (!month || s.months.includes(month)) &&
            (!onlyLate || s.overdue > 0) &&
            (!needle || `${s.name} ${s.user_id || ''} ${s.parent_name || ''}`.toLowerCase().includes(needle) || (digits.length >= 4 && String(s.phone || '').includes(digits))));
    }, [dues.by_student, month, q, onlyLate]);
    const pickMonth = (p: string) => { setMonth(p); setTab('student'); };

    return (
        <div className="fixed inset-0 z-[60] flex justify-end" role="dialog" aria-modal="true">
            <div className="absolute inset-0 bg-gray-900/40" onClick={onClose} />
            <div className="relative flex h-full w-full max-w-2xl flex-col bg-white shadow-2xl dark:bg-gray-900">
                <div className="border-b border-gray-200 p-5 dark:border-gray-700">
                    <div className="flex items-start justify-between gap-3">
                        <div>
                            <h2 className="text-lg font-semibold text-gray-900 dark:text-white">Outstanding, all months</h2>
                            <p className="mt-0.5 text-sm text-gray-500 dark:text-gray-400">Bills not paid yet, from any month.</p>
                        </div>
                        <button type="button" onClick={onClose} aria-label="Close" className="rounded-full p-2 text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-800"><X className="h-5 w-5" /></button>
                    </div>
                    <div className="mt-4 grid grid-cols-3 gap-3">
                        <div className="rounded-xl bg-gray-50 p-3 dark:bg-gray-800"><p className="text-xs text-gray-500">Outstanding</p><p className="text-lg font-bold text-gray-900 dark:text-white">{money(dues.outstanding)}</p></div>
                        <div className="rounded-xl bg-red-50 p-3 dark:bg-red-900/20"><p className="text-xs text-red-700 dark:text-red-300">Overdue</p><p className="text-lg font-bold text-red-700 dark:text-red-300">{money(dues.overdue)}</p></div>
                        <div className="rounded-xl bg-gray-50 p-3 dark:bg-gray-800"><p className="text-xs text-gray-500">Students who owe</p><p className="text-lg font-bold text-gray-900 dark:text-white">{dues.students}{dues.active_students ? <span className="text-xs font-normal text-gray-500"> of {dues.active_students}</span> : null}</p></div>
                    </div>
                    <div className="mt-4 inline-flex rounded-full bg-gray-100 p-0.5 dark:bg-gray-800">
                        {([['month', 'By month'], ['student', 'By student']] as const).map(([k, l]) => (
                            <button key={k} type="button" onClick={() => setTab(k)}
                                className={`rounded-full px-4 py-1.5 text-sm font-medium ${tab === k ? 'bg-white text-indigo-700 shadow-sm dark:bg-gray-900 dark:text-indigo-300' : 'text-gray-600 dark:text-gray-300'}`}>{l}</button>
                        ))}
                    </div>
                </div>

                <div className="flex-1 overflow-y-auto p-5">
                    {tab === 'month' ? (
                        months.length === 0 ? <p className="py-10 text-center text-sm text-gray-500">Nothing outstanding.</p> : (
                            <div className="divide-y divide-gray-100 overflow-hidden rounded-xl border border-gray-200 dark:divide-gray-700 dark:border-gray-700">
                                {months.map(m => (
                                    <button key={m.period} type="button" onClick={() => pickMonth(m.period)}
                                        className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-gray-50 dark:hover:bg-gray-800">
                                        <div className="min-w-0 flex-1">
                                            <p className="font-semibold text-gray-900 dark:text-white">{m.period}</p>
                                            <p className="text-xs text-gray-500"><b className="font-semibold text-red-600 dark:text-red-400">{m.students} not paid</b>{m.paid_students != null ? <> · <b className="font-semibold text-emerald-700 dark:text-emerald-400">{m.paid_students} paid</b></> : null} · {m.bills} bills</p>
                                        </div>
                                        <div className="text-right">
                                            <p className={`font-semibold ${m.overdue > 0 ? 'text-red-600 dark:text-red-400' : 'text-gray-900 dark:text-white'}`}>{money(m.amount)}</p>
                                            <p className="text-xs text-gray-400">{m.overdue > 0 ? 'overdue' : 'not yet due'}</p>
                                        </div>
                                        <ChevronRight className="h-4 w-4 text-gray-400" />
                                    </button>
                                ))}
                            </div>
                        )
                    ) : (
                        <>
                            <div className="mb-3 flex flex-wrap items-center gap-2">
                                <label className="relative min-w-[12rem] flex-1">
                                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                                    <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search name, ID, parent, phone"
                                        className="w-full rounded-lg border border-gray-300 py-2 pl-9 pr-3 text-sm dark:border-gray-600 dark:bg-gray-800 dark:text-white" />
                                </label>
                                <select value={month} onChange={e => setMonth(e.target.value)}
                                    className="rounded-lg border border-gray-300 py-2 pl-3 pr-8 text-sm dark:border-gray-600 dark:bg-gray-800 dark:text-white">
                                    <option value="">All months</option>
                                    {months.map(m => <option key={m.period} value={m.period}>{m.period}</option>)}
                                </select>
                                <button type="button" onClick={() => setOnlyLate(v => !v)}
                                    className={`rounded-full px-3 py-1.5 text-xs font-medium ${onlyLate ? 'bg-red-600 text-white' : 'bg-white text-gray-700 ring-1 ring-gray-200 dark:bg-gray-800 dark:text-gray-200 dark:ring-gray-700'}`}>Overdue only</button>
                            </div>
                            <p className="mb-2 text-xs text-gray-500">{students.length} student{students.length === 1 ? '' : 's'}{month ? ` who haven't paid ${month}` : ''}</p>
                            <div className="divide-y divide-gray-100 overflow-hidden rounded-xl border border-gray-200 dark:divide-gray-700 dark:border-gray-700">
                                {students.map(s => (
                                    <div key={s.id} className="flex items-start gap-3 px-4 py-3">
                                        <div className="min-w-0 flex-1">
                                            <p className="font-semibold text-gray-900 dark:text-white">{s.name}</p>
                                            <p className="text-xs text-gray-500">{[s.user_id, s.parent_name && `Parent: ${s.parent_name}`].filter(Boolean).join(' · ')}</p>
                                            <div className="mt-1.5 flex flex-wrap gap-1">
                                                {s.months.map(p => (
                                                    <span key={p} className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${p === month ? 'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300' : 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-300'}`}>{shortMonth(p)}</span>
                                                ))}
                                            </div>
                                        </div>
                                        <div className="text-right">
                                            <p className="font-semibold text-gray-900 dark:text-white">{money(s.amount)}</p>
                                            {s.overdue > 0 && <p className="text-xs font-medium text-red-600 dark:text-red-400">{money(s.overdue)} overdue</p>}
                                            <p className="text-xs text-gray-400">{s.months.length} month{s.months.length === 1 ? '' : 's'}</p>
                                            {s.phone && <a href={`tel:${s.phone}`} className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-300"><Phone className="h-3 w-3" />{s.phone}</a>}
                                        </div>
                                    </div>
                                ))}
                                {students.length === 0 && <p className="py-10 text-center text-sm text-gray-500">No one matches.</p>}
                            </div>
                        </>
                    )}
                </div>
            </div>
        </div>
    );
};

export default OwnerDuesDrilldown;
