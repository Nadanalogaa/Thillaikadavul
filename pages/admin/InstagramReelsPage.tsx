import React, { useCallback, useEffect, useState } from 'react';
import AdminLayout from '../../components/admin/AdminLayout';
import AdminPageHeader from '../../components/admin/AdminPageHeader';
import { useTheme } from '../../contexts/ThemeContext';
import { toast, toastError, confirmDialog } from '../../components/common/feedback';

interface Reel { id: string; caption: string; permalink: string; posted_at: string | null; thumb_url: string | null; hidden: boolean }
interface View {
    enabled: boolean;
    token_configured: boolean;
    profile_url: string;
    status: { last_run: string | null; ok: boolean | null; error: string | null; fetched: number; added: number };
    reels: Reel[];
}

const when = (iso: string | null) => iso ? new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '—';

// Admin: the Instagram reels families see on the app home. Pulled hourly from
// nadanaloga_chennai; here an admin can hide a reel, turn the strip off, or
// fetch new reels straight away.
const InstagramReelsPage: React.FC = () => {
    const { theme } = useTheme();
    const dark = theme === 'dark';
    const [view, setView] = useState<View | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);

    const load = useCallback(async () => {
        try {
            const r = await fetch('/api/admin/instagram', { credentials: 'include' });
            if (!r.ok) throw new Error((await r.json().catch(() => ({}))).message || 'Could not load reels.');
            setView(await r.json());
            setError(null);
        } catch (e) {
            setError(e instanceof Error ? e.message : 'Could not load reels.');
        }
    }, []);
    useEffect(() => { load(); }, [load]);

    const syncNow = async () => {
        setBusy(true);
        try {
            const r = await fetch('/api/admin/instagram/sync', { method: 'POST', credentials: 'include' });
            const j = await r.json().catch(() => ({}));
            if (!r.ok) { setError(j.error || j.message || 'Instagram did not answer.'); toast.error(j.error || j.message || 'Instagram did not answer.'); }
            else toast.success('Reels checked and updated');
            await load();
        } catch (e) {
            toastError(e, 'Could not check for new reels.');
        } finally { setBusy(false); }
    };

    const setEnabled = async (on: boolean) => {
        if (!(await confirmDialog(on
            ? { title: 'Show reels in the app?', message: 'Families will see the Instagram reels strip at the top of the app home.', confirmText: 'Turn on', danger: false }
            : { title: 'Hide reels from the app?', message: 'Families will no longer see the Instagram reels strip in the app.', confirmText: 'Turn off', danger: true }))) return;
        setBusy(true);
        try {
            const r = await fetch('/api/app-settings', {
                method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ instagram_reels_enabled: on ? 'true' : 'false' }),
            });
            if (r.ok) toast.success(on ? 'Reels are now shown in the app' : 'Reels are now hidden from the app');
            else toast.error('Could not save. Try again.');
            await load();
        } catch (e) {
            toastError(e, 'Could not save. Try again.');
        } finally { setBusy(false); }
    };

    const setHidden = async (reel: Reel, hidden: boolean) => {
        setView(v => v ? { ...v, reels: v.reels.map(r => r.id === reel.id ? { ...r, hidden } : r) } : v);
        const r = await fetch(`/api/admin/instagram/${encodeURIComponent(reel.id)}`, {
            method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hidden }),
        });
        if (!r.ok) { setError('Could not save. Try again.'); toast.error('Could not save. Try again.'); load(); }
        else toast.success(hidden ? 'Reel hidden from the app' : 'Reel shown in the app');
    };

    const card = `rounded-xl border p-4 ${dark ? 'border-gray-700 bg-gray-800' : 'border-gray-200 bg-white'}`;
    const shown = view ? view.reels.filter(r => !r.hidden).length : 0;

    return (
        <AdminLayout>
            <AdminPageHeader title="Instagram reels" subtitle="The latest reels from nadanaloga_chennai, shown at the top of the families' app home. New reels appear within an hour." />

            {error && <div className="mb-4 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}

            {view && (
                <div className="mb-5 grid gap-4 md:grid-cols-2">
                    <div className={card}>
                        <div className="flex items-center justify-between gap-4">
                            <div>
                                <div className={`font-semibold ${dark ? 'text-white' : 'text-gray-900'}`}>Show reels in the app</div>
                                <div className="text-sm text-gray-500">{view.enabled ? `On · ${shown} of ${view.reels.length} reels showing` : 'Off · families do not see the reels strip'}</div>
                            </div>
                            <button type="button" role="switch" aria-checked={view.enabled} disabled={busy} onClick={() => setEnabled(!view.enabled)}
                                className={`relative h-7 w-12 shrink-0 rounded-full transition ${view.enabled ? 'bg-emerald-500' : 'bg-gray-300'}`}>
                                <span className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition ${view.enabled ? 'left-[1.4rem]' : 'left-0.5'}`} />
                            </button>
                        </div>
                    </div>
                    <div className={card}>
                        <div className="flex items-center justify-between gap-4">
                            <div className="min-w-0">
                                <div className={`font-semibold ${dark ? 'text-white' : 'text-gray-900'}`}>Connection</div>
                                <div className="text-sm text-gray-500">
                                    {!view.token_configured ? <span className="text-amber-600">Not connected: INSTAGRAM_ACCESS_TOKEN is missing on the server.</span>
                                        : view.status.ok === false ? <span className="text-red-600">Last check failed: {view.status.error}</span>
                                        : view.status.last_run ? `Last checked ${when(view.status.last_run)} · ${view.status.fetched} reels` : 'Connected · first check runs shortly after the server starts'}
                                </div>
                            </div>
                            <button type="button" disabled={busy || !view.token_configured} onClick={syncNow}
                                className="shrink-0 rounded-lg bg-brand-primary px-3 py-2 text-sm font-medium text-white disabled:opacity-50">
                                {busy ? 'Checking…' : 'Check now'}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {view && view.reels.length === 0 && (
                <div className={`${card} text-sm text-gray-500`}>No reels yet. {view.token_configured ? 'Tap "Check now" to fetch them.' : 'Add the token in Portainer and redeploy.'}</div>
            )}

            {view && view.reels.length > 0 && (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
                    {view.reels.map(r => (
                        <div key={r.id} className={`overflow-hidden rounded-xl border ${dark ? 'border-gray-700 bg-gray-800' : 'border-gray-200 bg-white'} ${r.hidden ? 'opacity-50' : ''}`}>
                            <a href={r.permalink} target="_blank" rel="noreferrer" className="block aspect-[9/16] bg-gradient-to-tr from-orange-400 via-pink-500 to-purple-600">
                                {r.thumb_url && <img src={r.thumb_url} alt="" loading="lazy" className="h-full w-full object-cover" />}
                            </a>
                            <div className="p-2">
                                <div className="line-clamp-2 min-h-[2rem] text-xs text-gray-600 dark:text-gray-300" title={r.caption}>{r.caption || 'No caption'}</div>
                                <div className="mt-1 flex items-center justify-between">
                                    <span className="text-[11px] text-gray-400">{r.posted_at ? new Date(r.posted_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : ''}</span>
                                    <button type="button" onClick={() => setHidden(r, !r.hidden)}
                                        className={`rounded-md px-2 py-0.5 text-xs font-medium ${r.hidden ? 'bg-emerald-50 text-emerald-700' : 'bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-200'}`}>
                                        {r.hidden ? 'Show' : 'Hide'}
                                    </button>
                                </div>
                            </div>
                        </div>
                    ))}
                </div>
            )}
        </AdminLayout>
    );
};

export default InstagramReelsPage;
