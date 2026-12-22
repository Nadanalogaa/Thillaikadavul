
import React, { useState, useEffect, useCallback } from 'react';
import type { User } from '../../types';
import { getTrashedUsers, restoreUser, deleteUserPermanently, emptyTrash, deleteSelectedFromTrash } from '../../api';
import AdminPageHeader from '../../components/admin/AdminPageHeader';
import AdminLayout from '../../components/admin/AdminLayout';
import { useTheme } from '../../contexts/ThemeContext';
import { displayEmail } from '../../utils/displayEmail';
import { isSuperAdmin, SUPER_ADMIN_ONLY } from '../../utils/adminRole';
import { toast, toastError, confirmDialog } from '../../components/common/feedback';

const TrashPage: React.FC = () => {
    const canDelete = isSuperAdmin();
    const { theme } = useTheme();
    const [trashedUsers, setTrashedUsers] = useState<User[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    const fetchData = useCallback(async () => {
        setIsLoading(true);
        try {
            const users = await getTrashedUsers();
            setTrashedUsers(users);
            setError(null);
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to fetch trashed items.');
        } finally {
            setIsLoading(false);
        }
    }, []);

    useEffect(() => {
        fetchData();
    }, [fetchData]);

    const [selected, setSelected] = useState<Set<string>>(new Set());
    const chosen = trashedUsers.filter(u => selected.has(u.id));
    const allChosen = trashedUsers.length > 0 && chosen.length === trashedUsers.length;
    const toggle = (id: string) => setSelected(prev => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id); else next.add(id);
        return next;
    });

    const handleDeleteSelected = async () => {
        const ids = chosen.map(u => u.id);
        const n = ids.length;
        if (!n) return;
        if (!(await confirmDialog({
            title: `Delete ${n} selected permanently?`,
            message: `The ${n} ticked record${n === 1 ? '' : 's'} will be permanently deleted, with their bills and attendance. This CANNOT be undone. Anyone with a payment on record is kept, so money already collected stays in your accounts.`,
            confirmText: `Delete ${n} permanently`,
        }))) return;
        try {
            const r = await deleteSelectedFromTrash(ids);
            setSelected(new Set());
            await fetchData();
            const kept = r.kept_with_payments ? ` ${r.kept_with_payments} kept because they have payments on record.` : '';
            const failed = r.failed ? ` ${r.failed} could not be deleted.` : '';
            toast.success(`${r.deleted} deleted permanently.${kept}${failed}`);
        } catch (err) {
            toastError(err, 'Could not delete the selected records.');
        }
    };

    const handleDeleteAll = async () => {
        const n = trashedUsers.length;
        if (!(await confirmDialog({
            title: `Delete all ${n} permanently?`,
            message: `Everything in the trash (${n} record${n === 1 ? '' : 's'}) will be permanently deleted, with their bills and attendance. This CANNOT be undone. Anyone with a payment on record is kept, so money already collected stays in your accounts.`,
            confirmText: 'Delete all permanently',
        }))) return;
        try {
            const r = await emptyTrash();
            await fetchData();
            const kept = r.kept_with_payments ? ` ${r.kept_with_payments} kept because they have payments on record.` : '';
            const failed = r.failed ? ` ${r.failed} could not be deleted.` : '';
            toast.success(`${r.deleted} deleted permanently.${kept}${failed}`);
        } catch (err) {
            toastError(err, 'Could not empty the trash.');
        }
    };

    const handleRestore = async (userId: string) => {
        const name = trashedUsers.find(u => u.id === userId)?.name || 'This user';
        if (!(await confirmDialog({
            title: 'Restore from trash?',
            message: `${name} will be restored and appear in the lists again.`,
            confirmText: 'Restore',
            danger: false,
        }))) return;
        try {
            await restoreUser(userId);
            setTrashedUsers(prev => prev.filter(u => u.id !== userId));
            toast.success(`${name} restored`);
        } catch (err) {
            toastError(err, 'Failed to restore user.');
        }
    };

    const handlePermanentDelete = async (userId: string) => {
        const name = trashedUsers.find(u => u.id === userId)?.name || 'This user';
        if (!(await confirmDialog({
            title: 'Delete permanently?',
            message: `${name} will be permanently deleted. This action CANNOT be undone.`,
            confirmText: 'Delete permanently',
            danger: true,
        }))) return;
        try {
            await deleteUserPermanently(userId);
            setTrashedUsers(prev => prev.filter(u => u.id !== userId));
            toast.success(`${name} permanently deleted`);
        } catch (err) {
            toastError(err, 'Failed to permanently delete user.');
        }
    };
    
    return (
        <AdminLayout>
            <AdminPageHeader
                title="Trash"
                subtitle={canDelete ? "Manage deleted records. You can restore them or delete them permanently." : `Manage deleted records. You can restore them. ${SUPER_ADMIN_ONLY}`}
            />

                    {canDelete && !isLoading && trashedUsers.length > 0 && (
                        <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
                            <span className="mr-auto text-sm text-gray-500">
                                {chosen.length > 0 ? `${chosen.length} of ${trashedUsers.length} selected` : 'Tick records to delete only those.'}
                            </span>
                            {chosen.length > 0 && (
                                <>
                                    <button onClick={() => setSelected(new Set())} className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50">Clear</button>
                                    <button onClick={handleDeleteSelected} className="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700">
                                        Delete selected ({chosen.length})
                                    </button>
                                </>
                            )}
                            <button onClick={handleDeleteAll} className="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700">
                                Delete all ({trashedUsers.length})
                            </button>
                        </div>
                    )}
                    {isLoading && <p className="text-center text-gray-500 py-8">Loading trashed items...</p>}
                    {error && <p className="text-center text-red-500 bg-red-100 p-3 rounded-md mt-6">{error}</p>}

                    {!isLoading && !error && (
                         <div className="bg-white shadow-md rounded-lg overflow-hidden mt-8">
                            <div className="overflow-x-auto">
                                <table className="min-w-full divide-y divide-gray-200">
                                    <thead className="bg-gray-50">
                                        <tr>
                                            {canDelete && (
                                                <th scope="col" className="w-10 px-4 py-3">
                                                    <input type="checkbox" aria-label="Select all" checked={allChosen}
                                                        onChange={() => setSelected(allChosen ? new Set() : new Set(trashedUsers.map(u => u.id)))} />
                                                </th>
                                            )}
                                            <th scope="col" className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Name</th>
                                            <th scope="col" className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Role</th>
                                            <th scope="col" className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Email</th>
                                            <th scope="col" className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Date Deleted</th>
                                            <th scope="col" className="relative px-6 py-3"><span className="sr-only">Actions</span></th>
                                        </tr>
                                    </thead>
                                    <tbody className="bg-white divide-y divide-gray-200">
                                        {trashedUsers.length > 0 ? trashedUsers.map((user) => (
                                            <tr key={user.id} className={selected.has(user.id) ? 'bg-red-50' : 'hover:bg-gray-50'}>
                                                {canDelete && (
                                                    <td className="w-10 px-4 py-4">
                                                        <input type="checkbox" aria-label={`Select ${user.name}`} checked={selected.has(user.id)} onChange={() => toggle(user.id)} />
                                                    </td>
                                                )}
                                                <td className="px-6 py-4 whitespace-nowrap text-sm font-medium text-gray-900">{user.name}</td>
                                                <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">{user.role}</td>
                                                <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">{displayEmail(user)}</td>
                                                <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">{user.deletedAt ? new Date(user.deletedAt).toLocaleString() : 'N/A'}</td>
                                                <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-medium space-x-4">
                                                    <button onClick={() => handleRestore(user.id)} className="text-green-600 hover:text-green-800">Restore</button>
                                                    {canDelete && <button onClick={() => handlePermanentDelete(user.id)} className="text-red-600 hover:text-red-800">Delete Permanently</button>}
                                                </td>
                                            </tr>
                                        )) : (
                                            <tr>
                                                <td colSpan={6} className="px-6 py-8 text-center text-sm text-gray-500">The trash is empty.</td>
                                            </tr>
                                        )}
                                    </tbody>
                                </table>
                            </div>
                        </div>
                    )}
        </AdminLayout>
    );
};

export default TrashPage;