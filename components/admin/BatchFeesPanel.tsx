import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTheme } from '../../contexts/ThemeContext';
import { getFeesRoster } from '../../api';
import { recentBillingPeriods } from './fees/feeUi';

// One batch's fees for a month: who has paid and who has not, for this
// batch's course only (a student's other courses are billed separately).
type St = 'paid' | 'overdue' | 'pending' | 'waived' | 'no_bill';
const LABEL: Record<St, string> = { paid: 'Paid', overdue: 'Overdue', pending: 'Pending', waived: 'On leave', no_bill: 'No bill' };
const TONE: Record<St, string> = {
    paid: 'bg-emerald-50 text-emerald-700', overdue: 'bg-red-50 text-red-700', pending: 'bg-amber-50 text-amber-700',
    waived: 'bg-sky-50 text-sky-700', no_bill: 'bg-gray-100 text-gray-600',
};
const rupees = (n: number) => `₹${Math.round(n || 0).toLocaleString('en-IN')}`;

const BatchFeesPanel: React.FC<{ batchId: number; courseId: number | null; studentIds: number[] }> = ({ batchId, courseId, studentIds }) => {
    const { theme } = useTheme();
    const dark = theme === 'dark';
    const periods = useMemo(() => recentBillingPeriods(12), []);
    const [period, setPeriod] = useState(periods[0]);
    const [rows, setRows] = useState<any[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [filter, setFilter] = useState<St | ''>('');

    useEffect(() => {
        let live = true;
        setRows(null); setError(null);
        getFeesRoster({ period, batch_id: String(batchId) } as any)
            .then(d => { if (live) setRows((d as any).rows || []); })
            .catch(e => { if (live) setError(e instanceof Error ? e.message : 'Could not load fees.'); });
        return () => { live = false; };
    }, [batchId, period]);

    const list = useMemo(() => {
        const members = new Set(studentIds.map(Number));
        return (rows || []).filter(r => members.has(Number(r.student_id))).map(r => {
            const bills = (r.bills || []).filter((b: any) => !courseId || b.course_id == null || Number(b.course_id) === Number(courseId));
            const paid = bills.filter((b: any) => b.status === 'paid').reduce((t: number, b: any) => t + b.amount, 0);
            const due = bills.filter((b: any) => b.status !== 'paid' && b.status !== 'waived').reduce((t: number, b: any) => t + b.amount, 0);
            let st: St;
            if (!bills.length) st = 'no_bill';
            else if (bills.every((b: any) => b.status === 'paid' || b.status === 'waived')) st = bills.some((b: any) => b.status === 'paid') ? 'paid' : 'waived';
            else if (bills.some((b: any) => b.status === 'overdue')) st = 'overdue';
            else st = 'pending';
            const how = bills.find((b: any) => b.status === 'paid');
            return { id: Number(r.student_id), name: r.name, user_id: r.user_id, phone: r.phone, st, paid, due,
                how: how ? `${how.payment_method === 'cash' ? 'Cash' : how.payment_method || 'Paid'}${how.receipt_number ? ` · ${how.receipt_number}` : ''}` : null };
        }).sort((a, b) => ['overdue', 'pending', 'no_bill', 'waived', 'paid'].indexOf(a.st) - ['overdue', 'pending', 'no_bill', 'waived', 'paid'].indexOf(b.st) || a.name.localeCompare(b.name));
    }, [rows, studentIds, courseId]);

    const count = (s: St) => list.filter(x => x.st === s).length;
    const collected = list.reduce((t, x) => t + x.paid, 0);
    const pending = list.reduce((t, x) => t + x.due, 0);
    const shown = filter ? list.filter(x => x.st === filter) : list;
    const card = `rounded-xl border p-4 ${dark ? 'border-gray-700 bg-gray-800' : 'border-gray-200 bg-white'}`;

    return (
        <div className={`mt-4 ${card}`}>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                    <h3 className={`text-base font-semibold ${dark ? 'text-white' : 'text-gray-900'}`}>Fees</h3>
                    <p className="text-xs text-gray-500">This batch's course only · {rupees(collected)} collected · {rupees(pending)} pending</p>
                </div>
                <select value={period} onChange={e => setPeriod(e.target.value)}
                    className={`rounded-lg border px-2 py-1.5 text-sm ${dark ? 'border-gray-600 bg-gray-900 text-white' : 'border-gray-300'}`}>
                    {periods.map(p => <option key={p} value={p}>{p}</option>)}
                </select>
            </div>
            <div className="mb-3 flex flex-wrap gap-2">
                {(['', 'paid', 'pending', 'overdue', 'no_bill', 'waived'] as const).map(k => {
                    const n = k ? count(k) : list.length;
                    if (k && !n) return null;
                    return (
                        <button key={k || 'all'} type="button" onClick={() => setFilter(k)}
                            className={`rounded-full px-3 py-1 text-xs font-semibold ${filter === k ? 'bg-indigo-600 text-white' : dark ? 'bg-gray-700 text-gray-200' : 'bg-gray-100 text-gray-700'}`}>
                            {k ? LABEL[k] : 'All'} · {n}
                        </button>
                    );
                })}
            </div>
            {error && <p className="text-sm text-red-600">{error}</p>}
            {!rows && !error && <p className="text-sm text-gray-500">Loading…</p>}
            {rows && shown.length === 0 && <p className="text-sm text-gray-500">Nobody here.</p>}
            <ul className={`divide-y ${dark ? 'divide-gray-700' : 'divide-gray-100'}`}>
                {shown.map(x => (
                    <li key={x.id} className="flex items-center justify-between gap-3 py-2">
                        <div className="min-w-0">
                            <Link to={`/admin/student/${x.id}`} className="font-medium text-indigo-700 hover:underline dark:text-indigo-300">{x.name}</Link>
                            <span className="ml-1.5 text-xs text-gray-500">{x.user_id}{x.phone ? ` · ${x.phone}` : ''}</span>
                            {x.how && <div className="text-xs text-gray-500">{x.how}</div>}
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                            <span className="text-sm font-semibold tabular-nums">{x.st === 'paid' ? rupees(x.paid) : x.due ? rupees(x.due) : ''}</span>
                            <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${TONE[x.st]}`}>{LABEL[x.st]}</span>
                        </div>
                    </li>
                ))}
            </ul>
            <div className="mt-2 text-right"><Link to="/admin/fees" className="text-xs font-semibold text-indigo-600">Collect fees →</Link></div>
        </div>
    );
};

export default BatchFeesPanel;
