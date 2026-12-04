import React, { useEffect, useState } from 'react';
import { Repeat, ChevronLeft, ChevronRight } from 'lucide-react';
import { useTheme } from '../../contexts/ThemeContext';
import { makeupTime } from './MakeupsPanel';

// One day across every class: who came, who did not, which classes are not
// marked yet. Tap a total (or a class's count) to see the names. Make-up guests
// (a student from another batch catching up) carry the make-up icon.

type Status = 'present' | 'absent' | 'late' | 'excused';
type Person = { id: number | string; name: string; makeup?: boolean };
interface DayClass {
    batch_id: number; batch_name: string; course_name?: string | null; teacher_name?: string | null; mode?: string | null;
    start_time?: string | null; end_time?: string | null; is_makeup_class?: boolean; students: number; makeup_guests: number;
    state: 'marked' | 'not_marked' | 'cancelled'; cancel_reason?: string | null;
    counts: Record<Status, number>; names: Record<Status, Person[]>;
}
interface DayView {
    date: string; holiday: string | null;
    totals: { classes: number; marked: number; not_marked: number; cancelled: number; present: number; absent: number; late: number; excused: number; makeup: number };
    classes: DayClass[];
}

const todayIso = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const shift = (iso: string, days: number) => {
    const [y, m, d] = iso.split('-').map(Number);
    const t = new Date(y, m - 1, d + days);
    return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
};
const longDate = (iso: string) => {
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'short', year: 'numeric' });
};

const TONE: Record<Status | 'makeup', string> = {
    present: 'text-green-600 dark:text-green-400',
    absent: 'text-red-600 dark:text-red-400',
    late: 'text-amber-600 dark:text-amber-400',
    excused: 'text-gray-500 dark:text-gray-400',
    makeup: 'text-indigo-600 dark:text-indigo-300',
};
const LABEL: Record<Status | 'makeup', string> = { present: 'Present', absent: 'Absent', late: 'Late', excused: 'Excused', makeup: 'Make-up guests' };
const STATUSES: Status[] = ['present', 'absent', 'late', 'excused'];

export const MakeupBadge: React.FC = () => (
    <span className="ml-1.5 inline-flex items-center gap-1 rounded-full bg-indigo-100 px-1.5 py-0.5 align-middle text-[11px] font-semibold text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300">
        <Repeat className="h-3 w-3" /> Make-up
    </span>
);

const AttendanceByDay: React.FC = () => {
    const { theme } = useTheme();
    const dark = theme === 'dark';
    const card = `rounded-xl border p-4 ${dark ? 'bg-gray-800 border-gray-700' : 'bg-white border-gray-200'}`;
    const muted = dark ? 'text-gray-400' : 'text-gray-500';
    const strong = dark ? 'text-white' : 'text-gray-900';
    const arrow = `rounded-md border p-1.5 ${dark ? 'border-gray-600 text-gray-200 hover:bg-gray-700' : 'border-gray-300 text-gray-700 hover:bg-gray-50'}`;

    const [date, setDate] = useState(todayIso());
    const [mode, setMode] = useState<'' | 'offline' | 'online'>('');
    const [view, setView] = useState<DayView | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    // The total whose names are shown, and per class the count that is open.
    const [openTotal, setOpenTotal] = useState<Status | 'makeup' | null>(null);
    const [openCell, setOpenCell] = useState<string | null>(null);

    useEffect(() => {
        setLoading(true); setError(''); setOpenTotal(null); setOpenCell(null);
        const q = new URLSearchParams({ date });
        if (mode) q.set('mode', mode);
        fetch(`/api/attendance/day?${q}`, { credentials: 'include' })
            .then(async r => { const b = await r.json().catch(() => ({})); if (!r.ok) throw new Error(b.message || 'Could not load the day'); return b; })
            .then(setView)
            .catch(e => { setView(null); setError(e.message); })
            .finally(() => setLoading(false));
    }, [date, mode]);

    const peopleFor = (c: DayClass, key: Status | 'makeup'): Person[] =>
        key === 'makeup' ? STATUSES.flatMap(s => (c.names[s] || []).filter(p => p.makeup)) : (c.names[key] || []);

    const nameList = (people: Person[]) => (
        people.length === 0 ? <p className={`text-xs ${muted}`}>Nobody.</p> : (
            <ul className="flex flex-wrap gap-x-4 gap-y-1">
                {people.map(p => <li key={String(p.id)} className={`text-sm ${strong}`}>{p.name}{p.makeup && <MakeupBadge />}</li>)}
            </ul>
        )
    );

    const t = view?.totals;
    const totalTiles: (Status | 'makeup')[] = ['present', 'absent', 'late', 'excused', 'makeup'];

    return (
        <div className="space-y-4">
            <div className={`${card} flex flex-wrap items-center gap-3`}>
                <button onClick={() => setDate(d => shift(d, -1))} className={arrow} title="Previous day" aria-label="Previous day"><ChevronLeft className="h-4 w-4" /></button>
                <input type="date" value={date} onChange={e => e.target.value && setDate(e.target.value)} className="form-input text-sm" />
                <button onClick={() => setDate(d => shift(d, 1))} className={arrow} title="Next day" aria-label="Next day"><ChevronRight className="h-4 w-4" /></button>
                {date !== todayIso() && <button onClick={() => setDate(todayIso())} className={`text-sm ${muted} underline`}>Today</button>}
                <span className={`text-sm font-medium ${strong}`}>{longDate(date)}</span>
                <div className={`ml-auto flex rounded-lg border p-0.5 text-xs ${dark ? 'border-gray-700' : 'border-gray-200'}`}>
                    {([['', 'All'], ['offline', 'Offline'], ['online', 'Online']] as const).map(([v, l]) => (
                        <button key={l} onClick={() => setMode(v)} className={`rounded-md px-3 py-1 font-medium ${mode === v ? 'bg-brand-primary text-white' : muted}`}>{l}</button>
                    ))}
                </div>
            </div>

            {error && <div className="rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-900/20 dark:text-red-300">{error}</div>}
            {loading && !view && <p className={muted}>Loading…</p>}

            {view?.holiday && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm font-medium text-amber-800 dark:border-amber-900/50 dark:bg-amber-900/20 dark:text-amber-200">
                    Holiday: {view.holiday} — no classes
                </div>
            )}

            {view && t && !view.holiday && (
                <>
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                        {totalTiles.map(k => (
                            <button key={k} onClick={() => setOpenTotal(o => o === k ? null : k)}
                                className={`${card} text-left transition-shadow hover:shadow-md ${openTotal === k ? 'ring-2 ring-brand-primary' : ''}`}>
                                <div className={`text-2xl font-bold ${TONE[k]}`}>{t[k]}</div>
                                <div className={`flex items-center gap-1 text-xs ${muted}`}>{k === 'makeup' && <Repeat className="h-3 w-3" />}{LABEL[k]}</div>
                            </button>
                        ))}
                    </div>
                    <p className={`text-sm ${muted}`}>
                        {t.classes} classes · {t.marked} marked · <span className={t.not_marked ? 'font-medium text-amber-700 dark:text-amber-300' : ''}>{t.not_marked} not marked</span>
                        {t.cancelled ? ` · ${t.cancelled} cancelled` : ''}
                    </p>

                    {openTotal && (
                        <div className={card}>
                            <div className="mb-2 flex items-center justify-between">
                                <p className={`font-semibold ${TONE[openTotal]}`}>{LABEL[openTotal]} · {t[openTotal]}</p>
                                <button onClick={() => setOpenTotal(null)} className={`text-xs underline ${muted}`}>Hide</button>
                            </div>
                            {view.classes.filter(c => peopleFor(c, openTotal).length).length === 0 && <p className={`text-sm ${muted}`}>Nobody.</p>}
                            <div className="space-y-3">
                                {view.classes.filter(c => peopleFor(c, openTotal).length).map(c => (
                                    <div key={c.batch_id}>
                                        <p className={`text-xs font-semibold uppercase tracking-wide ${muted}`}>{c.batch_name}{c.start_time ? ` · ${makeupTime(c.start_time)}` : ''}</p>
                                        {nameList(peopleFor(c, openTotal))}
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}

                    {view.classes.length === 0 ? <p className={muted}>No classes on this day.</p> : (
                        <div className={`${card} p-0`}>
                            <ul className={`divide-y ${dark ? 'divide-gray-700' : 'divide-gray-100'}`}>
                                {view.classes.map(c => (
                                    <li key={c.batch_id} className="px-4 py-3">
                                        <div className="flex flex-wrap items-center justify-between gap-3">
                                            <div className="min-w-0">
                                                <p className={`font-medium ${strong}`}>
                                                    {c.batch_name}
                                                    {c.is_makeup_class && <span className="ml-2 rounded-full bg-indigo-100 px-2 py-0.5 text-xs font-medium text-indigo-800 dark:bg-indigo-900/30 dark:text-indigo-300">Make-up class</span>}
                                                </p>
                                                <p className={`text-xs ${muted}`}>
                                                    {[c.start_time ? `${makeupTime(c.start_time)}${c.end_time ? `–${makeupTime(c.end_time)}` : ''}` : '', c.course_name, c.teacher_name, c.mode, `${c.students} students`].filter(Boolean).join(' · ')}
                                                    {c.makeup_guests > 0 && <span className="text-indigo-600 dark:text-indigo-300"> · +{c.makeup_guests} make-up guest{c.makeup_guests > 1 ? 's' : ''}</span>}
                                                </p>
                                            </div>
                                            {c.state === 'cancelled' ? (
                                                <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-medium text-red-800 dark:bg-red-900/30 dark:text-red-300">Cancelled{c.cancel_reason ? ` — ${c.cancel_reason}` : ''}</span>
                                            ) : c.state === 'not_marked' ? (
                                                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-900/30 dark:text-amber-300">Not marked</span>
                                            ) : (
                                                <div className="flex flex-wrap gap-1.5">
                                                    {STATUSES.filter(s => s !== 'excused' || c.counts.excused).map(s => {
                                                        const key = `${c.batch_id}:${s}`;
                                                        return (
                                                            <button key={s} onClick={() => setOpenCell(o => o === key ? null : key)}
                                                                className={`rounded-md border px-2.5 py-1 text-xs font-medium ${openCell === key ? 'ring-2 ring-brand-primary' : ''} ${dark ? 'border-gray-600' : 'border-gray-200'}`}>
                                                                <span className={TONE[s]}>{c.counts[s]}</span> <span className={muted}>{LABEL[s]}</span>
                                                            </button>
                                                        );
                                                    })}
                                                </div>
                                            )}
                                        </div>
                                        {openCell?.startsWith(`${c.batch_id}:`) && (() => {
                                            const s = openCell.split(':')[1] as Status;
                                            return (
                                                <div className={`mt-2 rounded-lg p-3 ${dark ? 'bg-gray-900/50' : 'bg-gray-50'}`}>
                                                    <p className={`mb-1 text-xs font-semibold ${TONE[s]}`}>{LABEL[s]}</p>
                                                    {nameList(c.names[s] || [])}
                                                </div>
                                            );
                                        })()}
                                    </li>
                                ))}
                            </ul>
                        </div>
                    )}
                </>
            )}
        </div>
    );
};

export default AttendanceByDay;
