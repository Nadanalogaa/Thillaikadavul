import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, ExternalLink, ImagePlus, Pencil, Plus, Trash2 } from 'lucide-react';
import AdminLayout from '../../components/admin/AdminLayout';
import AdminPageHeader from '../../components/admin/AdminPageHeader';
import Modal from '../../components/Modal';
import { getCourses } from '../../api';
import { toast, toastError, confirmDialog } from '../../components/common/feedback';

// Admin -> Banners: the academy's own announcements with a picture (a new
// course, a workshop, something to buy). Families and teachers see them at the
// top of the app home; optionally only those of chosen courses, and optionally
// as one notification with the picture.

interface Banner {
    id: number; title: string; body: string; image_url: string; link_url: string; link_label: string;
    course_ids: number[]; show_families: boolean; show_teachers: boolean;
    starts_on: string; ends_on: string | null; is_active: boolean; sort_order: number;
    notify: boolean; notified_at: string | null; notified_count: number | null;
    state: 'live' | 'scheduled' | 'ended' | 'off';
}
interface CourseOption { id: number; name: string }

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
const niceDay = (d: string | null) => (d ? new Date(`${d}T12:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const STATE: Record<Banner['state'], { label: string; cls: string }> = {
    live: { label: 'Showing now', cls: 'bg-emerald-100 text-emerald-700' },
    scheduled: { label: 'Scheduled', cls: 'bg-indigo-100 text-indigo-700' },
    ended: { label: 'Ended', cls: 'bg-gray-200 text-gray-600' },
    off: { label: 'Turned off', cls: 'bg-gray-200 text-gray-600' },
};

const request = async (url: string, method: string, body?: FormData) => {
    const r = await fetch(url, { method, credentials: 'include', body });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.message || 'Something went wrong.');
    return d;
};

const BannersPage: React.FC = () => {
    const [list, setList] = useState<Banner[] | null>(null);
    const [courses, setCourses] = useState<CourseOption[]>([]);
    const [error, setError] = useState<string | null>(null);
    const [editing, setEditing] = useState<Partial<Banner> | null>(null);

    const load = useCallback(() => request('/api/admin/banners', 'GET')
        .then(d => { setList(d); setError(null); }).catch(e => setError(e.message)), []);
    useEffect(() => {
        load();
        getCourses().then(c => setCourses(c.map(x => ({ id: Number(x.id), name: x.name })))).catch(() => setCourses([]));
    }, [load]);

    const courseNames = (ids: number[]) => ids.map(id => courses.find(c => c.id === id)?.name || `Course ${id}`).join(', ');
    const audience = (b: Banner) => {
        const who = b.show_families && b.show_teachers ? 'Families and teachers' : b.show_families ? 'Families' : 'Teachers';
        return b.course_ids.length ? `${who} of ${courseNames(b.course_ids)}` : `${who}, all courses`;
    };

    const remove = async (b: Banner) => {
        if (!(await confirmDialog({ title: 'Delete banner?', message: `Delete "${b.title}"? It disappears from the app at once.`, confirmText: 'Delete', danger: true }))) return;
        try { await request(`/api/admin/banners/${b.id}`, 'DELETE'); toast.success('Banner deleted successfully'); await load(); }
        catch (e) { toastError(e, 'Could not delete the banner.'); }
    };
    const toggle = async (b: Banner) => {
        const on = !b.is_active;
        if (!(await confirmDialog(on
            ? { title: 'Show this banner again?', message: `"${b.title}" will show in the app again.`, confirmText: 'Turn on', danger: false }
            : { title: 'Turn off this banner?', message: `"${b.title}" will stop showing in the app. You can turn it back on later.`, confirmText: 'Turn off', danger: true }))) return;
        const fd = new FormData(); fd.append('is_active', String(on));
        try { await request(`/api/admin/banners/${b.id}`, 'PUT', fd); toast.success(on ? 'Banner turned on' : 'Banner turned off'); await load(); }
        catch (e) { toastError(e, 'Could not save.'); }
    };

    return (
        <AdminLayout>
            <AdminPageHeader title="Banners" subtitle="Announce a new course, a workshop or something to buy. Families and teachers see it at the top of the app." />
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-indigo-100 bg-indigo-50/60 p-4 text-sm text-indigo-900 dark:border-indigo-900/50 dark:bg-indigo-900/20 dark:text-indigo-100">
                <ul className="list-disc space-y-0.5 pl-5">
                    <li>Use a wide picture, about <b>1200 × 600</b>, up to 3 MB.</li>
                    <li>A banner can be sent <b>once</b> as a notification with its picture (Android phones).</li>
                </ul>
                <button type="button" onClick={() => setEditing({})} className="inline-flex items-center gap-1 rounded-lg bg-brand-primary px-4 py-2 text-sm font-semibold text-white"><Plus className="h-4 w-4" /> New banner</button>
            </div>
            {error && <p className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
            {!list && !error && <p className="py-8 text-center text-gray-500">Loading…</p>}
            {list && list.length === 0 && <p className="rounded-2xl border border-dashed border-gray-300 py-12 text-center text-sm text-gray-500 dark:border-gray-600">No banners yet. Create the first one with “New banner”.</p>}
            <ul className="grid gap-4 md:grid-cols-2">
                {(list || []).map(b => (
                    <li key={b.id} className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm dark:border-gray-700 dark:bg-gray-800">
                        <img src={b.image_url} alt="" className={`aspect-[2/1] w-full object-cover ${b.state === 'live' || b.state === 'scheduled' ? '' : 'opacity-50'}`} />
                        <div className="p-4">
                            <div className="flex flex-wrap items-center gap-2">
                                <h3 className="font-semibold text-gray-900 dark:text-white">{b.title}</h3>
                                <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATE[b.state].cls}`}>{STATE[b.state].label}</span>
                            </div>
                            {b.body && <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">{b.body}</p>}
                            <dl className="mt-3 space-y-1 text-xs text-gray-500 dark:text-gray-400">
                                <div><dt className="inline font-medium text-gray-700 dark:text-gray-200">Who sees it: </dt><dd className="inline">{audience(b)}</dd></div>
                                <div><dt className="inline font-medium text-gray-700 dark:text-gray-200">When: </dt><dd className="inline">{niceDay(b.starts_on)}{b.ends_on ? ` to ${niceDay(b.ends_on)}` : ' onwards, until turned off'}</dd></div>
                                {b.link_url && <div className="flex items-center gap-1 truncate"><ExternalLink className="h-3 w-3 shrink-0" /><span className="truncate">{b.link_label || 'Open'}: {b.link_url}</span></div>}
                                {b.notify && <div className="flex items-center gap-1"><Bell className="h-3 w-3" />{b.notified_at
                                    ? `Notification sent to ${b.notified_count ?? 0} ${b.notified_count === 1 ? 'person' : 'people'} on ${new Date(b.notified_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}`
                                    : b.state === 'scheduled' ? `Notification goes out on ${niceDay(b.starts_on)}` : 'Notification not sent yet'}</div>}
                            </dl>
                            <div className="mt-3 flex flex-wrap gap-2">
                                <button type="button" onClick={() => setEditing(b)} className="inline-flex items-center gap-1 rounded-lg border border-gray-300 px-3 py-1.5 text-sm dark:border-gray-600 dark:text-gray-200"><Pencil className="h-3.5 w-3.5" /> Edit</button>
                                <button type="button" onClick={() => toggle(b)} className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm dark:border-gray-600 dark:text-gray-200">{b.is_active ? 'Turn off' : 'Turn on'}</button>
                                <button type="button" onClick={() => remove(b)} className="inline-flex items-center gap-1 rounded-lg border border-red-200 px-3 py-1.5 text-sm text-red-600 dark:border-red-900/60"><Trash2 className="h-3.5 w-3.5" /> Delete</button>
                            </div>
                        </div>
                    </li>
                ))}
            </ul>
            {editing && <BannerForm banner={editing} courses={courses} onClose={() => setEditing(null)} onSaved={async (m) => { setEditing(null); toast.success(m); await load(); }} />}
        </AdminLayout>
    );
};

const BannerForm: React.FC<{ banner: Partial<Banner>; courses: CourseOption[]; onClose: () => void; onSaved: (message: string) => void }> = ({ banner, courses, onClose, onSaved }) => {
    const isNew = !banner.id;
    const [title, setTitle] = useState(banner.title || '');
    const [body, setBody] = useState(banner.body || '');
    const [linkUrl, setLinkUrl] = useState(banner.link_url || '');
    const [linkLabel, setLinkLabel] = useState(banner.link_label || '');
    const [courseIds, setCourseIds] = useState<number[]>(banner.course_ids || []);
    const [families, setFamilies] = useState(banner.show_families ?? true);
    const [teachers, setTeachers] = useState(banner.show_teachers ?? true);
    const [startsOn, setStartsOn] = useState(banner.starts_on || today());
    const [endsOn, setEndsOn] = useState(banner.ends_on || '');
    const [notify, setNotify] = useState(banner.notify ?? false);
    const [file, setFile] = useState<File | null>(null);
    const [preview, setPreview] = useState<string | null>(banner.image_url || null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const picker = useRef<HTMLInputElement>(null);
    const alreadySent = !!banner.notified_at;

    const pick = (f: File | undefined) => {
        if (!f) return;
        if (f.size > 3 * 1024 * 1024) { setError('The picture is larger than 3 MB. Please use a smaller one.'); return; }
        setError(null); setFile(f); setPreview(URL.createObjectURL(f));
    };
    const toggleCourse = (id: number) => setCourseIds(ids => (ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id]));

    const submit = async (e: React.FormEvent) => {
        e.preventDefault();
        setError(null);
        if (isNew && !file) { setError('Choose the banner picture.'); return; }
        if (!families && !teachers) { setError('Choose who sees it: families, teachers or both.'); return; }
        const sendsNow = notify && !alreadySent && startsOn <= today() && (!endsOn || endsOn >= today());
        if (!(await confirmDialog({
            title: isNew ? 'Publish this banner?' : 'Save changes?',
            message: sendsNow
                ? `"${title.trim()}" will show in the app and a notification with the picture goes out now. A notification cannot be taken back.`
                : isNew ? `"${title.trim()}" will show in the app${startsOn > today() ? ` from ${niceDay(startsOn)}` : ''}.` : `Save changes to "${title.trim()}"?`,
            confirmText: sendsNow ? 'Publish and notify' : isNew ? 'Publish' : 'Save changes', danger: false,
        }))) return;
        const fd = new FormData();
        fd.append('title', title); fd.append('body', body); fd.append('link_url', linkUrl.trim()); fd.append('link_label', linkLabel);
        fd.append('course_ids', JSON.stringify(courseIds)); fd.append('show_families', String(families)); fd.append('show_teachers', String(teachers));
        fd.append('starts_on', startsOn); fd.append('ends_on', endsOn); fd.append('notify', String(notify));
        if (file) fd.append('image', file);
        setBusy(true);
        try {
            await request(isNew ? '/api/admin/banners' : `/api/admin/banners/${banner.id}`, isNew ? 'POST' : 'PUT', fd);
            onSaved(isNew ? 'Banner published successfully' : 'Banner saved successfully');
        } catch (err) { setError(err instanceof Error ? err.message : 'Could not save.'); toastError(err, 'Could not save.'); }
        finally { setBusy(false); }
    };

    const lbl = 'block text-sm font-medium text-gray-700 dark:text-gray-200';
    const inp = 'mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm dark:border-gray-600 dark:bg-gray-900 dark:text-white';
    return (
        <Modal isOpen onClose={onClose} size="lg">
            <form onSubmit={submit} className="space-y-4 p-1">
                <h3 className="text-lg font-semibold text-gray-900 dark:text-white">{isNew ? 'New banner' : 'Edit banner'}</h3>

                <div>
                    <span className={lbl}>Picture</span>
                    <button type="button" onClick={() => picker.current?.click()}
                        className="mt-1 flex aspect-[2/1] w-full items-center justify-center overflow-hidden rounded-xl border-2 border-dashed border-gray-300 bg-gray-50 text-sm text-gray-500 hover:border-brand-primary dark:border-gray-600 dark:bg-gray-900">
                        {preview ? <img src={preview} alt="" className="h-full w-full object-cover" />
                            : <span className="flex flex-col items-center gap-1"><ImagePlus className="h-7 w-7" />Choose a picture (about 1200 × 600)</span>}
                    </button>
                    <input ref={picker} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={e => pick(e.target.files?.[0])} />
                    {preview && <button type="button" onClick={() => picker.current?.click()} className="mt-1 text-xs font-medium text-brand-primary">Change picture</button>}
                </div>

                <label className={lbl}>Title
                    <input required maxLength={80} value={title} onChange={e => setTitle(e.target.value)} placeholder="Summer workshop: admissions open" className={inp} />
                </label>
                <label className={lbl}>Short text <span className="font-normal text-gray-400">(optional)</span>
                    <input maxLength={200} value={body} onChange={e => setBody(e.target.value)} placeholder="Three days of Bharatham with guest teachers" className={inp} />
                </label>

                <div className="grid gap-3 sm:grid-cols-3">
                    <label className={`${lbl} sm:col-span-2`}>Link <span className="font-normal text-gray-400">(optional)</span>
                        <input type="url" value={linkUrl} onChange={e => setLinkUrl(e.target.value)} placeholder="https://…" className={inp} />
                    </label>
                    <label className={lbl}>Button text
                        <input maxLength={30} value={linkLabel} onChange={e => setLinkLabel(e.target.value)} placeholder="Register" className={inp} />
                    </label>
                </div>

                <div>
                    <span className={lbl}>Who sees it</span>
                    <div className="mt-1 flex flex-wrap gap-4 text-sm text-gray-700 dark:text-gray-200">
                        <label className="inline-flex items-center gap-2"><input type="checkbox" checked={families} onChange={e => setFamilies(e.target.checked)} /> Families</label>
                        <label className="inline-flex items-center gap-2"><input type="checkbox" checked={teachers} onChange={e => setTeachers(e.target.checked)} /> Teachers</label>
                    </div>
                </div>
                <div>
                    <span className={lbl}>Courses <span className="font-normal text-gray-400">({courseIds.length ? 'only these' : 'all courses'})</span></span>
                    <div className="mt-1 flex flex-wrap gap-2">
                        <button type="button" onClick={() => setCourseIds([])}
                            className={`rounded-full px-3 py-1 text-sm ${courseIds.length === 0 ? 'bg-brand-primary text-white' : 'bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-200'}`}>All courses</button>
                        {courses.map(c => (
                            <button key={c.id} type="button" onClick={() => toggleCourse(c.id)}
                                className={`rounded-full px-3 py-1 text-sm ${courseIds.includes(c.id) ? 'bg-brand-primary text-white' : 'bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-200'}`}>{c.name}</button>
                        ))}
                    </div>
                    <p className="mt-1 text-xs text-gray-500">With courses chosen, only families with a student in them, and teachers who teach them, see the banner.</p>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                    <label className={lbl}>First day
                        <input type="date" required value={startsOn} onChange={e => setStartsOn(e.target.value)} className={inp} />
                    </label>
                    <label className={lbl}>Last day <span className="font-normal text-gray-400">(empty = until turned off)</span>
                        <input type="date" min={startsOn} value={endsOn} onChange={e => setEndsOn(e.target.value)} className={inp} />
                    </label>
                </div>

                <label className="flex items-start gap-2 rounded-xl bg-gray-50 p-3 text-sm text-gray-700 dark:bg-gray-900 dark:text-gray-200">
                    <input type="checkbox" className="mt-0.5" checked={notify} disabled={alreadySent} onChange={e => setNotify(e.target.checked)} />
                    <span>
                        <b>Send as notification</b>
                        <span className="block text-xs text-gray-500">{alreadySent
                            ? 'Already sent for this banner. Each banner is announced once.'
                            : 'One notification with the picture, on the first day, to the people chosen above. Sent once.'}</span>
                    </span>
                </label>

                {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
                <div className="flex justify-end gap-2">
                    <button type="button" onClick={onClose} className="rounded-lg border border-gray-300 px-4 py-2 text-sm dark:border-gray-600 dark:text-gray-200">Cancel</button>
                    <button type="submit" disabled={busy} className="rounded-lg bg-brand-primary px-5 py-2 text-sm font-semibold text-white disabled:opacity-50">{busy ? 'Saving…' : isNew ? 'Publish' : 'Save changes'}</button>
                </div>
            </form>
        </Modal>
    );
};

export default BannersPage;
