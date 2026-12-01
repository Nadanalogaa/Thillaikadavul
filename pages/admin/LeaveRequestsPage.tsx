import React, { useState } from 'react';
import AdminLayout from '../../components/admin/AdminLayout';
import AdminPageHeader from '../../components/admin/AdminPageHeader';
import { useTheme } from '../../contexts/ThemeContext';
import { LeaveRequestList, useLeaveRequests } from '../../components/leave/LeaveRequests';

// Admin: every leave request (students and teachers); approve or decline.
const LeaveRequestsPage: React.FC = () => {
    const { theme } = useTheme();
    const dark = theme === 'dark';
    const [status, setStatus] = useState<'pending' | 'all'>('pending');
    const { rows, error, load } = useLeaveRequests(status);
    const chip = (on: boolean) => `rounded-full px-3 py-1 text-sm font-medium ${on ? 'bg-brand-primary text-white' : dark ? 'bg-gray-800 text-gray-300' : 'bg-gray-100 text-gray-700'}`;
    return (
        <AdminLayout>
            <AdminPageHeader title="Leave requests" subtitle="Students' leave (families ask; you or the batch teacher approve) and teachers' leave (you approve)." />
            <div className="mb-4 flex gap-2">
                <button type="button" className={chip(status === 'pending')} onClick={() => setStatus('pending')}>Waiting{rows && status === 'pending' && rows.length ? ` · ${rows.length}` : ''}</button>
                <button type="button" className={chip(status === 'all')} onClick={() => setStatus('all')}>All</button>
            </div>
            <LeaveRequestList rows={rows} error={error} onChanged={load} empty={status === 'pending' ? 'Nothing waiting for approval.' : 'No leave requests yet.'} />
        </AdminLayout>
    );
};

export default LeaveRequestsPage;
