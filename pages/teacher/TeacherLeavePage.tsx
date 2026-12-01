import React, { useMemo } from 'react';
import { useTheme } from '../../contexts/ThemeContext';
import { LeaveRequestForm, LeaveRequestList, useLeaveRequests } from '../../components/leave/LeaveRequests';

// Teacher: her students' leave requests to approve, and her own leave (which
// the admin approves).
const TeacherLeavePage: React.FC = () => {
    const { theme } = useTheme();
    const dark = theme === 'dark';
    const { rows, error, load } = useLeaveRequests();
    const students = useMemo(() => (rows || []).filter(r => r.kind === 'student'), [rows]);
    const own = useMemo(() => (rows || []).filter(r => r.kind === 'teacher'), [rows]);
    const waiting = students.filter(r => r.status === 'pending').length;
    const h = `text-base font-semibold ${dark ? 'text-white' : 'text-gray-900'}`;
    return (
        <div className="space-y-6 p-4 sm:p-6">
            <div>
                <h1 className={`text-2xl font-bold ${dark ? 'text-white' : 'text-gray-900'}`}>Leave</h1>
                <p className={`text-sm ${dark ? 'text-gray-400' : 'text-gray-500'}`}>Approve your students' leave, and ask the academy for your own.</p>
            </div>
            <section>
                <h2 className={`mb-2 ${h}`}>Students' leave {waiting > 0 && <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-800">{waiting} waiting</span>}</h2>
                <LeaveRequestList rows={rows ? students : null} error={error} onChanged={load} empty="No leave requests from your students." />
            </section>
            <section className="space-y-3">
                <h2 className={h}>Your leave</h2>
                <LeaveRequestForm onDone={load} />
                <LeaveRequestList rows={rows ? own : null} onChanged={load} empty="You have not asked for leave." />
            </section>
        </div>
    );
};

export default TeacherLeavePage;
