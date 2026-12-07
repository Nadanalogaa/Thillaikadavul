import React, { useEffect, useState } from 'react';
import AdminLayout from '../../components/admin/AdminLayout';
import AdminPageHeader from '../../components/admin/AdminPageHeader';
import { useTheme } from '../../contexts/ThemeContext';
import { toast, confirmDialog } from '../../components/common/feedback';

// School-wide days off. Classes on a holiday are left out of every schedule
// (the server does that) and families see the list in the app. Adding or
// changing a holiday within the next 60 days tells families unless unticked.

interface Holiday { id: number; date: string; name: string; note?: string | null }
type Draft = { id?: number; date: string; name: string; note: string; notify: boolean };

const api = async (url: string, init?: RequestInit) => {
    const r = await fetch(url, { credentials: 'include', ...init, headers: init?.body ? { 'Content-Type': 'application/json' } : undefined });
    const body = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(body.message || body.error || `Request failed (${r.status})`);
    return body;
};

const localToday = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const asDate = (iso: string) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
    return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
};
const DEFAULT_NOTE = 'Default holiday';

const HolidaysPage: React.FC = () => {
    const { theme } = useTheme();
    const dark = theme === 'dark';
    const card = `rounded-xl border ${dark ? 'bg-gray-800 border-gray-700' : 'bg-white border-gray-200'}`;
    const muted = dark ? 'text-gray-400' : 'text-gray-500';
    const strong = dark ? 'text-white' : 'text-gray-900';
    const outline = `rounded-md border px-3 py-1.5 text-sm font-medium ${dark ? 'border-gray-600 text-gray-200 hover:bg-gray-700' : 'border-gray-300 text-gray-700 hover:bg-gray-50'}`;

    const [rows, setRows] = useState<Holiday[] | null>(null);
    const [draft, setDraft] = useState<Draft | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');

    const load = async () => {
        try { setRows(await api('/api/holidays?all=1')); }
        catch (e) { setError(e instanceof Error ? e.message : 'Could not load holidays'); }
    };
    useEffect(() => { load(); }, []);

    const save = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!draft) return;
        if (!draft.date || !draft.name.trim()) { setError('Give the date and the name of the holiday.'); return; }
        if (draft.id && !(await confirmDialog({
            title: 'Save changes?',
            message: `Save changes to the holiday "${draft.name.trim()}"?`,
            confirmText: 'Save changes',
            danger: false,
        }))) return;
        setBusy(true); setError(''); setNotice('');
        try {
            const body = JSON.stringify({ date: draft.date, name: draft.name.trim(), note: draft.note.trim(), notify: draft.notify });
            await api(draft.id ? `/api/holidays/${draft.id}` : '/api/holidays', { method: draft.id ? 'PUT' : 'POST', body });
            toast.success(`${draft.id ? 'Saved successfully' : 'Added'}.${draft.notify ? ' Families are told if it is within the next 60 days.' : ''}`, `${draft.name.trim()} ${draft.id ? 'updated' : 'added'}`);
            setDraft(null);
            await load();
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Could not save the holiday');
        } finally { setBusy(false); }
    };

    const remove = async (h: Holiday) => {
        if (!(await confirmDialog({
            title: 'Delete holiday?',
            message: `The holiday "${h.name}" on ${asDate(h.date)?.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })} will be deleted. Classes on that day go back on the schedule.`,
            confirmText: 'Delete',
            danger: true,
        }))) return;
        setError(''); setNotice('');
        try { await api(`/api/holidays/${h.id}`, { method: 'DELETE' }); toast.success(`${h.name} deleted`); await load(); }
        catch (err) { setError(err instanceof Error ? err.message : 'Could not delete the holiday'); }
    };

    const today = localToday();

    return (
        <AdminLayout>
            <AdminPageHeader title="Holidays" subtitle="Academy-wide days off: no classes, and families see them in the app."
                action={!draft && <button onClick={() => { setError(''); setNotice(''); setDraft({ date: '', name: '', note: '', notify: true }); }} className="rounded-md bg-brand-primary px-4 py-2 text-sm font-medium text-white hover:bg-brand-dark">Add holiday</button>} />

            {error && <div className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-900/20 dark:text-red-300">{error}</div>}
            {notice && <div className="mb-4 rounded-lg bg-green-50 p-3 text-sm text-green-800 dark:bg-green-900/20 dark:text-green-300">{notice}</div>}

            {draft && (
                <form onSubmit={save} className={`${card} mb-4 p-4`}>
                    <h2 className={`mb-3 font-semibold ${strong}`}>{draft.id ? 'Edit holiday' : 'Add a holiday'}</h2>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                        <label className={`text-xs font-medium ${muted}`}>Date
                            <input type="date" value={draft.date} onChange={e => setDraft(d => d && ({ ...d, date: e.target.value }))} className="form-input mt-1 w-full text-sm" />
                        </label>
                        <label className={`text-xs font-medium ${muted}`}>Name
                            <input value={draft.name} maxLength={120} onChange={e => setDraft(d => d && ({ ...d, name: e.target.value }))} placeholder="e.g. Pongal" className="form-input mt-1 w-full text-sm" />
                        </label>
                        <label className={`text-xs font-medium ${muted}`}>Note (optional)
                            <input value={draft.note} maxLength={300} onChange={e => setDraft(d => d && ({ ...d, note: e.target.value }))} placeholder="Shown to families" className="form-input mt-1 w-full text-sm" />
                        </label>
                    </div>
                    <label className={`mt-3 flex items-center gap-2 text-sm ${strong}`}>
                        <input type="checkbox" checked={draft.notify} onChange={e => setDraft(d => d && ({ ...d, notify: e.target.checked }))} className="form-checkbox" />
                        Tell families
                        <span className={`text-xs ${muted}`}>(only sent when the holiday is within the next 60 days)</span>
                    </label>
                    <div className="mt-3 flex justify-end gap-2">
                        <button type="button" onClick={() => setDraft(null)} className={outline}>Cancel</button>
                        <button type="submit" disabled={busy} className="rounded-md bg-brand-primary px-4 py-1.5 text-sm font-medium text-white hover:bg-brand-dark disabled:opacity-50">{busy ? 'Saving…' : 'Save'}</button>
                    </div>
                </form>
            )}

            <div className={`${card} overflow-x-auto`}>
                <table className="min-w-full text-sm">
                    <thead>
                        <tr className={`text-left text-xs uppercase ${muted}`}>
                            <th className="px-4 py-3">Date</th>
                            <th className="px-4 py-3">Day</th>
                            <th className="px-4 py-3">Holiday</th>
                            <th className="px-4 py-3">Note</th>
                            <th className="px-4 py-3" />
                        </tr>
                    </thead>
                    <tbody className={`divide-y ${dark ? 'divide-gray-700' : 'divide-gray-100'}`}>
                        {rows === null && <tr><td colSpan={5} className={`px-4 py-4 ${muted}`}>Loading…</td></tr>}
                        {rows?.length === 0 && <tr><td colSpan={5} className={`px-4 py-4 ${muted}`}>No holidays yet.</td></tr>}
                        {rows?.map(h => {
                            const d = asDate(h.date);
                            const past = h.date < today;
                            const isDefault = (h.note || '').startsWith(DEFAULT_NOTE);
                            return (
                                <tr key={h.id} className={past ? 'opacity-50' : ''}>
                                    <td className={`whitespace-nowrap px-4 py-3 font-medium ${strong}`}>{d?.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) || h.date}</td>
                                    <td className={`whitespace-nowrap px-4 py-3 ${muted}`}>{d?.toLocaleDateString('en-IN', { weekday: 'long' })}</td>
                                    <td className={`px-4 py-3 ${strong}`}>{h.name}{past && <span className={`ml-2 text-xs ${muted}`}>(past)</span>}</td>
                                    <td className="px-4 py-3">
                                        {h.note ? (isDefault
                                            ? <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-900/30 dark:text-amber-300">{h.note}</span>
                                            : <span className={muted}>{h.note}</span>) : <span className={muted}>—</span>}
                                    </td>
                                    <td className="whitespace-nowrap px-4 py-3 text-right">
                                        <button onClick={() => { setError(''); setNotice(''); setDraft({ id: h.id, date: h.date, name: h.name, note: h.note || '', notify: true }); window.scrollTo({ top: 0, behavior: 'smooth' }); }} className={`${outline} mr-2`}>Edit</button>
                                        <button onClick={() => remove(h)} className="rounded-md border border-red-300 px-3 py-1.5 text-sm font-medium text-red-700 hover:bg-red-50 dark:border-red-800 dark:text-red-300 dark:hover:bg-red-900/20">Delete</button>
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

export default HolidaysPage;
