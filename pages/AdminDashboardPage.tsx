import React, { useEffect, useState } from 'react';
import { Gauge } from 'lucide-react';
import type { DashboardStats } from '../types';
import { getAdminCourses, getAdminStats, logout } from '../api';
import AdminLayout from '../components/admin/AdminLayout';
import { AdminDashboardView } from '../components/admin/AdminInsights';
import OwnerHome from '../components/admin/OwnerHome';

// Owners open on the simple Owner view each visit; "Switch to full admin"
// keeps them in the full admin for the rest of this browser tab's visit.
const FULL_ADMIN_KEY = 'nadanaloga.fullAdmin';

// Admin dashboard. Courses are managed under Admin -> Courses.
const AdminDashboardPage: React.FC = () => {
    const [stats, setStats] = useState<DashboardStats | null>(null);
    const [courseCount, setCourseCount] = useState<number | undefined>(undefined);
    const [isOwner, setIsOwner] = useState<boolean | null>(null);
    const [fullAdmin, setFullAdmin] = useState(() => { try { return sessionStorage.getItem(FULL_ADMIN_KEY) === '1'; } catch { return false; } });

    useEffect(() => {
        fetch('/api/owner/me', { credentials: 'include' })
            .then(r => (r.ok ? r.json() : { is_owner: false }))
            .then(d => setIsOwner(d?.is_owner === true))
            .catch(() => setIsOwner(false));
    }, []);

    useEffect(() => {
        if (isOwner === false || fullAdmin) {
            getAdminStats().then(setStats).catch(() => {});
            getAdminCourses().then(c => setCourseCount(c.length)).catch(() => {});
        }
    }, [isOwner, fullAdmin]);

    const switchMode = (full: boolean) => {
        try { full ? sessionStorage.setItem(FULL_ADMIN_KEY, '1') : sessionStorage.removeItem(FULL_ADMIN_KEY); } catch { /* ignore */ }
        setFullAdmin(full);
        window.scrollTo(0, 0);
    };

    if (isOwner === null) return <div className="min-h-screen bg-gray-50 dark:bg-gray-900" />;

    if (isOwner && !fullAdmin) {
        let name: string | undefined;
        try { name = JSON.parse(localStorage.getItem('currentUser') || 'null')?.name; } catch { /* ignore */ }
        return (
            <OwnerHome
                name={name}
                onFullAdmin={() => switchMode(true)}
                onSignOut={async () => { await logout(); window.location.href = '/'; }}
            />
        );
    }

    return (
        <AdminLayout>
            {isOwner && (
                <div className="mb-4 flex justify-end">
                    <button type="button" onClick={() => switchMode(false)}
                        className="inline-flex items-center gap-1.5 rounded-full bg-indigo-600 px-4 py-1.5 text-sm font-medium text-white shadow-sm hover:bg-indigo-700">
                        <Gauge className="h-4 w-4" /> Owner view
                    </button>
                </div>
            )}
            <AdminDashboardView teacherCount={stats?.teacherCount} courseCount={courseCount} />
        </AdminLayout>
    );
};

export default AdminDashboardPage;
