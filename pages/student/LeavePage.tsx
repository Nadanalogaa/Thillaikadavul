import React, { useEffect, useState } from 'react';
import { useTheme } from '../../contexts/ThemeContext';
import { getFamilyStudents } from '../../api';
import { LeaveRequestForm, LeaveRequestList, useLeaveRequests } from '../../components/leave/LeaveRequests';

// Family: ask for a child's leave and see what was decided.
const LeavePage: React.FC = () => {
    const { theme } = useTheme();
    const dark = theme === 'dark';
    const [students, setStudents] = useState<{ id: number; name: string }[]>([]);
    const { rows, error, load } = useLeaveRequests();
    useEffect(() => {
        getFamilyStudents().then(list => setStudents((list || []).map((s: any) => ({ id: Number(s.id), name: s.name })))).catch(() => {});
    }, []);
    return (
        <div className="space-y-5 p-4 sm:p-6">
            <div>
                <h1 className={`text-2xl font-bold ${dark ? 'text-white' : 'text-gray-900'}`}>Leave</h1>
                <p className={`text-sm ${dark ? 'text-gray-400' : 'text-gray-500'}`}>Tell the academy when your child will miss classes. The teacher or the office approves it and you are told.</p>
            </div>
            <LeaveRequestForm students={students} onDone={load} />
            <div>
                <h2 className={`mb-2 text-base font-semibold ${dark ? 'text-white' : 'text-gray-900'}`}>Your requests</h2>
                <LeaveRequestList rows={rows} error={error} onChanged={load} empty="No leave requests yet." />
            </div>
        </div>
    );
};

export default LeavePage;
