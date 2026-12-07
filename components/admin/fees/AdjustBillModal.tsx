import React, { useState } from 'react';
import type { FeeRosterBill } from '../../../types';
import { adjustInvoice } from '../../../api';
import { useTheme } from '../../../contexts/ThemeContext';
import { formatRupees } from './feeUi';
import { toastError } from '../../common/feedback';

// Office adjustment of one unpaid bill, done by hand (attendance is not fully
// tracked yet): "On leave" waives the month, "Reduce" sets a lower amount. The
// family sees the new amount with the reason and pays that in full.

const AdjustBillModal: React.FC<{
    bill: FeeRosterBill | null;
    studentName: string;
    onClose: (changed: boolean) => void;
}> = ({ bill, studentName, onClose }) => {
    const { theme } = useTheme();
    const dark = theme === 'dark';
    const [mode, setMode] = useState<'waive' | 'reduce'>('reduce');
    const [amount, setAmount] = useState('');
    const [reason, setReason] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    if (!bill) return null;

    const payable = Number(bill.original_amount || 0) > 0 && bill.adjustment_amount
        ? Number(bill.amount) + Number(bill.adjustment_amount)
        : Number(bill.amount);
    const input = `w-full rounded-lg border px-3 py-2 text-sm ${dark ? 'border-gray-600 bg-gray-900 text-white' : 'border-gray-300 bg-white text-gray-900'}`;
    const muted = dark ? 'text-gray-400' : 'text-gray-500';
    const choice = (on: boolean) => `flex-1 rounded-xl border px-3 py-2.5 text-left text-sm transition ${on
        ? 'border-indigo-600 bg-indigo-50 text-indigo-900 dark:bg-indigo-900/30 dark:text-indigo-100'
        : dark ? 'border-gray-600 text-gray-200 hover:border-indigo-400' : 'border-gray-300 text-gray-700 hover:border-indigo-400'}`;

    const save = async () => {
        setError(null);
        if (mode === 'reduce') {
            const n = Number(amount);
            if (!Number.isFinite(n) || n < 0 || n >= payable) { setError(`Enter an amount below ${formatRupees(payable)}.`); return; }
            if (!reason.trim()) { setError('Give a reason, e.g. "Missed 2 weeks".'); return; }
        }
        setBusy(true);
        try {
            await adjustInvoice(bill.id, { mode, amount: mode === 'reduce' ? Number(amount) : undefined, reason: reason.trim() || (mode === 'waive' ? 'On leave' : '') });
            onClose(true);
        } catch (e) { setError(e instanceof Error ? e.message : 'Could not adjust the bill.'); toastError(e, 'Could not adjust the bill.'); }
        finally { setBusy(false); }
    };

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={() => onClose(false)}>
            <div className={`w-full max-w-md rounded-2xl p-5 shadow-xl ${dark ? 'bg-gray-800' : 'bg-white'}`} onClick={e => e.stopPropagation()}>
                <h3 className={`text-lg font-semibold ${dark ? 'text-white' : 'text-gray-900'}`}>Adjust bill</h3>
                <p className={`mt-0.5 text-sm ${muted}`}>{studentName} · {bill.course_name} · {formatRupees(payable)}</p>

                <div className="mt-4 flex gap-2">
                    <button type="button" className={choice(mode === 'waive')} onClick={() => setMode('waive')}>
                        <span className="block font-semibold">On leave</span>
                        <span className={`block text-xs ${muted}`}>No fee this month</span>
                    </button>
                    <button type="button" className={choice(mode === 'reduce')} onClick={() => setMode('reduce')}>
                        <span className="block font-semibold">Reduce</span>
                        <span className={`block text-xs ${muted}`}>Attended part of the month</span>
                    </button>
                </div>

                {mode === 'reduce' && (
                    <label className={`mt-4 block text-xs font-semibold uppercase tracking-wide ${muted}`}>New amount (₹)
                        <input type="number" min="0" step="1" value={amount} onChange={e => setAmount(e.target.value)} placeholder={`below ${formatRupees(payable)}`} className={`${input} mt-1`} autoFocus />
                    </label>
                )}
                <label className={`mt-3 block text-xs font-semibold uppercase tracking-wide ${muted}`}>Reason {mode === 'waive' ? '(optional)' : ''}
                    <input value={reason} onChange={e => setReason(e.target.value)} maxLength={200}
                        placeholder={mode === 'waive' ? 'e.g. On leave – travelling' : 'e.g. Missed 2 weeks'} className={`${input} mt-1`} />
                </label>
                <p className={`mt-2 text-xs ${muted}`}>The family sees the new amount with this reason in the app and pays that in full. Only the super admin can remove an adjustment.</p>

                {error && <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
                <div className="mt-5 flex justify-end gap-2">
                    <button type="button" onClick={() => onClose(false)} className={`rounded-lg border px-4 py-2 text-sm ${dark ? 'border-gray-600 text-gray-200' : 'border-gray-300 text-gray-700'}`}>Cancel</button>
                    <button type="button" onClick={save} disabled={busy} className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50">
                        {busy ? 'Saving…' : mode === 'waive' ? 'Waive this month' : 'Save new amount'}
                    </button>
                </div>
            </div>
        </div>
    );
};

export default AdjustBillModal;
