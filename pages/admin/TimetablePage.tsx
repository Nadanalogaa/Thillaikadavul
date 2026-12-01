import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, Printer, RefreshCw } from 'lucide-react';
import AdminLayout from '../../components/admin/AdminLayout';
import AdminPageHeader from '../../components/admin/AdminPageHeader';
import { useTheme } from '../../contexts/ThemeContext';

// The academy's week at a glance, built from the batch allocations: every
// batch slot as a block (batch · course · teacher · studio · students), rows
// by teacher or by studio, and clashes called out (a teacher in two places at
// once, a studio double-booked). Printable for the notice board.

interface Block {
    batch_id: number; batch_name: string; course_name: string | null; teacher_id: number | null; teacher_name: string | null;
    location_id: number | null; location_name: string | null; studio: string | null; mode: string | null;
    day: string; day_index: number; start_time: string; end_time: string; students: number; clash: boolean;
}
interface Clash { type: 'teacher' | 'studio'; who: string; day: string; a: Block; b: Block }
interface Timetable {
    days: string[]; blocks: Block[]; clashes: Clash[];
    teachers: { id: number; name: string }[]; locations: { id: number; name: string }[];
    unscheduled: { batch_id: number; batch_name: string; teacher_name: string | null }[];
}

const clock = (t: string) => {
    const m = /^(\d{1,2}):(\d{2})/.exec(t || '');
    if (!m) return '';
    const h = Number(m[1]);
    return `${h % 12 === 0 ? 12 : h % 12}:${m[2]} ${h < 12 ? 'AM' : 'PM'}`;
};
const COURSE_TONES = ['bg-indigo-50 border-indigo-200 text-indigo-900', 'bg-emerald-50 border-emerald-200 text-emerald-900', 'bg-amber-50 border-amber-200 text-amber-900',
    'bg-sky-50 border-sky-200 text-sky-900', 'bg-pink-50 border-pink-200 text-pink-900', 'bg-purple-50 border-purple-200 text-purple-900', 'bg-teal-50 border-teal-200 text-teal-900', 'bg-orange-50 border-orange-200 text-orange-900'];

const TimetablePage: React.FC = () => {
    const { theme } = useTheme();
    const dark = theme === 'dark';
    const navigate = useNavigate();
    const [data, setData] = useState<Timetable | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [rows, setRows] = useState<'all' | 'teacher' | 'studio'>('teacher');
    const [teacher, setTeacher] = useState('');
    const [location, setLocation] = useState('');
    const [day, setDay] = useState('');

    const load = async () => {
        try {
            const r = await fetch('/api/admin/timetable', { credentials: 'include' });
            const d = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(d.message || 'Could not load the timetable.');
            setData(d); setError(null);
        } catch (e) { setError(e instanceof Error ? e.message : 'Could not load the timetable.'); }
    };
    useEffect(() => { load(); }, []);

    const todayName = new Date().toLocaleDateString('en-US', { weekday: 'long' });
    const courseTone = useMemo(() => {
        const names = [...new Set((data?.blocks || []).map(b => b.course_name || 'Other'))].sort();
        return (c: string | null) => COURSE_TONES[names.indexOf(c || 'Other') % COURSE_TONES.length];
    }, [data]);

    const blocks = useMemo(() => (data?.blocks || []).filter(b =>
        (!teacher || String(b.teacher_id) === teacher) && (!location || String(b.location_id) === location) && (!day || b.day === day)), [data, teacher, location, day]);
    const days = (data?.days || []).filter(d => !day || d === day);
    const groups = useMemo(() => {
        if (rows === 'all') return [{ key: 'all', label: '', blocks }];
        const by = new Map<string, { key: string; label: string; blocks: Block[] }>();
        for (const b of blocks) {
            const key = rows === 'teacher' ? (b.teacher_name || 'No teacher') : ([b.location_name, b.studio].filter(Boolean).join(' · ') || (String(b.mode || '').toLowerCase() === 'online' ? 'Online' : 'No studio'));
            if (!by.has(key)) by.set(key, { key, label: key, blocks: [] });
            by.get(key)!.blocks.push(b);
        }
        return [...by.values()].sort((a, b) => a.label.localeCompare(b.label));
    }, [blocks, rows]);

    const card = `rounded-xl border ${dark ? 'border-gray-700 bg-gray-800' : 'border-gray-200 bg-white'}`;
    const muted = dark ? 'text-gray-400' : 'text-gray-500';
    const strong = dark ? 'text-white' : 'text-gray-900';
    const select = `form-select h-9 rounded-lg border-gray-300 py-1 pl-3 pr-8 text-sm dark:border-gray-600 dark:bg-gray-900 dark:text-white`;
    const seg = (on: boolean) => `rounded-md px-3 py-1.5 text-sm font-medium ${on ? 'bg-brand-primary text-white' : muted}`;

    const BlockCard: React.FC<{ b: Block; showTeacher: boolean; showStudio: boolean }> = ({ b, showTeacher, showStudio }) => (
        <button type="button" onClick={() => navigate(`/admin/batches/${b.batch_id}`)}
            className={`w-full rounded-lg border px-2 py-1.5 text-left text-xs leading-tight transition hover:shadow ${dark ? 'border-gray-600 bg-gray-900 text-gray-100' : courseTone(b.course_name)} ${b.clash ? 'ring-2 ring-red-500' : ''}`}>
            <span className="block font-semibold">{clock(b.start_time)}{b.end_time ? `–${clock(b.end_time)}` : ''}</span>
            <span className="block truncate font-medium">{b.batch_name}</span>
            <span className={`block truncate ${dark ? 'text-gray-400' : 'opacity-80'}`}>
                {[b.course_name, showTeacher ? b.teacher_name : null, showStudio ? (String(b.mode || '').toLowerCase() === 'online' ? 'Online' : [b.location_name, b.studio].filter(Boolean).join(' · ')) : null, `${b.students} st`].filter(Boolean).join(' · ')}
            </span>
            {b.clash && <span className="mt-0.5 block font-semibold text-red-600">Clash</span>}
        </button>
    );

    return (
        <AdminLayout>
            <div className="flex flex-wrap items-start justify-between gap-3 print:hidden">
                <AdminPageHeader title="Timetable" subtitle="The week from the batch allocations. Red = a teacher or studio booked twice at the same time." />
                <div className="mt-1 flex gap-2">
                    <button type="button" onClick={load} className={`inline-flex items-center gap-1 rounded-md border px-3 py-2 text-sm ${dark ? 'border-gray-600 text-gray-200' : 'border-gray-300 text-gray-700'}`}><RefreshCw className="h-4 w-4" /> Refresh</button>
                    <button type="button" onClick={() => window.print()} className="inline-flex items-center gap-1 rounded-md bg-brand-primary px-3 py-2 text-sm font-semibold text-white hover:bg-brand-dark"><Printer className="h-4 w-4" /> Print</button>
                </div>
            </div>
            <h1 className={`hidden text-xl font-bold print:block ${strong}`}>Nadanaloga · Weekly timetable</h1>

            {error && <div className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</div>}
            {data && data.clashes.length > 0 && (
                <div className="mb-4 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800 dark:border-red-900/50 dark:bg-red-900/20 dark:text-red-200">
                    <p className="flex items-center gap-2 font-semibold"><AlertTriangle className="h-4 w-4" /> {data.clashes.length} clash{data.clashes.length === 1 ? '' : 'es'} to sort out</p>
                    <ul className="mt-1 list-disc space-y-0.5 pl-6">
                        {data.clashes.map((c, i) => (
                            <li key={i}>{c.type === 'teacher' ? `${c.who} teaches` : `${c.who} has`} <b>{c.a.batch_name}</b> ({clock(c.a.start_time)}–{clock(c.a.end_time)}) and <b>{c.b.batch_name}</b> ({clock(c.b.start_time)}–{clock(c.b.end_time)}) on {c.day}.</li>
                        ))}
                    </ul>
                </div>
            )}

            <div className={`mb-4 flex flex-wrap items-center gap-2 print:hidden ${card} p-3`}>
                <div className={`flex rounded-lg border p-0.5 ${dark ? 'border-gray-700' : 'border-gray-200'}`}>
                    {([['teacher', 'By teacher'], ['studio', 'By studio'], ['all', 'All together']] as const).map(([k, l]) => <button key={k} type="button" className={seg(rows === k)} onClick={() => setRows(k)}>{l}</button>)}
                </div>
                <select value={teacher} onChange={e => setTeacher(e.target.value)} className={select} aria-label="Teacher">
                    <option value="">All teachers</option>
                    {data?.teachers.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
                <select value={location} onChange={e => setLocation(e.target.value)} className={select} aria-label="Location">
                    <option value="">All locations</option>
                    {data?.locations.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
                </select>
                <select value={day} onChange={e => setDay(e.target.value)} className={select} aria-label="Day">
                    <option value="">Whole week</option>
                    {data?.days.map(d => <option key={d} value={d}>{d}</option>)}
                </select>
                <span className={`ml-auto text-xs ${muted}`}>{blocks.length} class slots · {new Set(blocks.map(b => b.batch_id)).size} batches</span>
            </div>

            {!data ? <p className={muted}>Loading…</p> : (
                <div className={`overflow-x-auto ${card}`}>
                    <table className="w-full table-fixed border-collapse text-sm">
                        <thead>
                            <tr className={dark ? 'bg-gray-900/40' : 'bg-gray-50'}>
                                {rows !== 'all' && <th className={`w-36 px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide ${muted}`}>{rows === 'teacher' ? 'Teacher' : 'Studio'}</th>}
                                {days.map(d => (
                                    <th key={d} className={`px-2 py-2 text-left text-xs font-semibold uppercase tracking-wide ${d === todayName ? 'text-brand-primary' : muted}`}>
                                        {d}{d === todayName ? ' · today' : ''}
                                    </th>
                                ))}
                            </tr>
                        </thead>
                        <tbody>
                            {groups.map(g => (
                                <tr key={g.key} className={`border-t align-top ${dark ? 'border-gray-700' : 'border-gray-200'}`}>
                                    {rows !== 'all' && (
                                        <td className={`px-3 py-2 ${strong}`}>
                                            <span className="block font-semibold">{g.label}</span>
                                            <span className={`block text-xs ${muted}`}>{new Set(g.blocks.map(b => b.batch_id)).size} batches · {g.blocks.length} slots</span>
                                        </td>
                                    )}
                                    {days.map(d => (
                                        <td key={d} className={`px-1.5 py-2 ${d === todayName ? (dark ? 'bg-indigo-900/10' : 'bg-indigo-50/40') : ''}`}>
                                            <div className="space-y-1.5">
                                                {g.blocks.filter(b => b.day === d).map((b, i) => <BlockCard key={`${b.batch_id}:${i}`} b={b} showTeacher={rows !== 'teacher'} showStudio={rows !== 'studio'} />)}
                                            </div>
                                        </td>
                                    ))}
                                </tr>
                            ))}
                            {groups.length === 0 && <tr><td colSpan={days.length + 1} className={`px-3 py-8 text-center ${muted}`}>No classes match these filters.</td></tr>}
                        </tbody>
                    </table>
                </div>
            )}

            {data && data.unscheduled.length > 0 && (
                <p className={`mt-3 text-xs ${muted}`}>
                    Not on the timetable (no days or times set): {data.unscheduled.map(u => `${u.batch_name}${u.teacher_name ? ` · ${u.teacher_name}` : ''}`).join(', ')}.
                </p>
            )}
        </AdminLayout>
    );
};

export default TimetablePage;
