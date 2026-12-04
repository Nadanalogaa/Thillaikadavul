// Where a notification should take the reader when tapped, from its title
// (older notifications carry no link, so the title is the reliable key).
// Admins go to the page where they act on it; families and teachers to their
// dashboard. Returns null when there is nowhere better than the list itself.
export const notificationLink = (subject: string | undefined | null, role: string | undefined | null): string | null => {
    const t = String(subject || '').toLowerCase();
    const r = String(role || '').toLowerCase();
    if (r === 'admin') {
        if (/sign-up to review|sign up to review/.test(t)) return '/admin/signups';
        if (/registration/.test(t)) return '/admin/students';
        if (/payment awaiting|payment proof|screenshot|proof/.test(t)) return '/admin/fees';
        if (/leave request|teacher on leave|leave/.test(t)) return '/admin/leave-requests';
        if (/make-up|makeup|class cancelled|compensation/.test(t)) return '/admin/compensation';
        if (/holiday/.test(t)) return '/admin/holidays';
        if (/demo/.test(t)) return '/admin/demo-bookings';
        if (/fee|invoice|payment|receipt/.test(t)) return '/admin/fees';
        if (/event/.test(t)) return '/admin/events';
        if (/notice/.test(t)) return '/admin/notices';
        if (/material|order/.test(t)) return '/admin/book-materials';
        if (/grade exam|exam/.test(t)) return '/admin/grade-exams';
        if (/batch|teacher changed|enrol/.test(t)) return '/admin/batches';
        if (/absent|late|attendance|class/.test(t)) return '/admin/attendance';
        return null;
    }
    if (r === 'teacher') return '/dashboard/teacher';
    if (r === 'parent') return '/parent/dashboard';
    if (r === 'student') return '/dashboard/student';
    return null;
};
