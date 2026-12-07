import React, { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import { Calendar, CreditCard, DollarSign, User, CheckCircle, Clock, AlertCircle, FileText } from 'lucide-react';
import type { Invoice, User as UserType } from '../../types';
import { InvoiceStatus } from '../../types';
import { getFamilyStudents, getStudentInvoicesForFamily, getCurrentUser, getHouseholdFees } from '../../api';
import UploadPaymentModal, { type UploadBill } from '../../components/student/UploadPaymentModal';
import { useTheme } from '../../contexts/ThemeContext';
import DashboardHeader from '../../components/DashboardHeader';
import ReceiptModal from '../../components/admin/fees/ReceiptModal';
import { toast } from '../../components/common/feedback';

const paidMethodLabel = (method?: string | null): string => {
    const m = String(method || '').toLowerCase();
    if (m === 'razorpay') return 'Online';
    if (m === 'cash') return 'Cash';
    return method || 'Paid';
};

const getStatusBadgeClass = (status: InvoiceStatus, theme: string) => {
    switch (status) {
        case InvoiceStatus.Paid: 
            return theme === 'dark' 
                ? 'bg-green-900/50 text-green-300 border-green-700/50' 
                : 'bg-green-100 text-green-800 border-green-200';
        case InvoiceStatus.Pending: 
            return theme === 'dark' 
                ? 'bg-yellow-900/50 text-yellow-300 border-yellow-700/50' 
                : 'bg-yellow-100 text-yellow-800 border-yellow-200';
        case InvoiceStatus.Overdue: 
            return theme === 'dark' 
                ? 'bg-red-900/50 text-red-300 border-red-700/50' 
                : 'bg-red-100 text-red-800 border-red-200';
        default: 
            return theme === 'dark' 
                ? 'bg-gray-800/50 text-gray-400 border-gray-600/50' 
                : 'bg-gray-100 text-gray-800 border-gray-200';
    }
};

const getStatusIcon = (status: InvoiceStatus) => {
    switch (status) {
        case InvoiceStatus.Paid: return CheckCircle;
        case InvoiceStatus.Pending: return Clock;
        case InvoiceStatus.Overdue: return AlertCircle;
        default: return FileText;
    }
};

const PaymentHistoryPage: React.FC = () => {
    const { theme } = useTheme();
    const [invoices, setInvoices] = useState<Invoice[]>([]);
    const [currentUser, setCurrentUser] = useState<UserType | null>(null);
    const [isLoading, setIsLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [filter, setFilter] = useState<'all' | 'paid' | 'pending' | 'overdue'>('all');
    const [receiptNo, setReceiptNo] = useState<string | null>(null);
    // How families pay: screenshot upload (default) or Razorpay when switched on.
    const [online, setOnline] = useState(false);
    // ₹ for Indian families; an overseas family's own currency symbol.
    const [sym, setSym] = useState('₹');
    const [upiId, setUpiId] = useState<string | null>(null);
    const [upload, setUpload] = useState<UploadBill[] | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    const [refresh, setRefresh] = useState(0);

    useEffect(() => {
        const fetchInvoices = async () => {
            setIsLoading(true);
            setError(null);
            try {
                const [user, family, hf] = await Promise.all([
                    getCurrentUser(),
                    getFamilyStudents(),
                    getHouseholdFees().catch(() => null),
                ]);
                setOnline(!!hf?.online_payments_enabled);
                setSym(hf?.currency_symbol || '₹');
                setUpiId(hf?.upi?.id || null);
                
                setCurrentUser(user);
                
                const invoicePromises = family.map(student => getStudentInvoicesForFamily(student.id));
                const results = await Promise.all(invoicePromises);
                const allInvoices = results.flat().sort((a, b) => new Date(b.issueDate).getTime() - new Date(a.issueDate).getTime());
                
                // Manually populate student names since server doesn't for this route
                const familyMap = new Map(family.map(f => [f.id, f.name]));
                const populatedInvoices = allInvoices.map(inv => ({
                    ...inv,
                    student: { id: inv.studentId, name: familyMap.get(inv.studentId) || 'Unknown', email: ''}
                }));

                setInvoices(populatedInvoices);
            } catch (err) {
                console.error("Failed to fetch payment history:", err);
                setError('Failed to load payment history. Please try again.');
            } finally {
                setIsLoading(false);
            }
        };
        fetchInvoices();
    }, [refresh]);

    if (isLoading) {
        return (
            <div className="min-h-screen bg-gradient-to-br from-indigo-50 via-white to-purple-50 dark:from-gray-900 dark:via-gray-800 dark:to-indigo-900 flex items-center justify-center">
                <div className="text-center">
                    <div className="w-8 h-8 border-4 border-purple-200 border-t-purple-600 rounded-full animate-spin mx-auto mb-4"></div>
                    <p className="text-gray-600 dark:text-gray-400">Loading payment history...</p>
                </div>
            </div>
        );
    }

    const filteredInvoices = invoices.filter(invoice => {
        if (filter === 'all') return true;
        return invoice.status.toLowerCase() === filter;
    });

    const totalAmount = invoices.reduce((sum, inv) => sum + inv.amount, 0);
    const paidAmount = invoices.filter(inv => inv.status === InvoiceStatus.Paid).reduce((sum, inv) => sum + inv.amount, 0);
    const pendingAmount = invoices.filter(inv => inv.status !== InvoiceStatus.Paid).reduce((sum, inv) => sum + inv.amount, 0);

    // Combined family split: per-student pending totals (only meaningful for a parent with multiple students)
    // Unpaid bills the family has not sent a screenshot for yet.
    const unpaidToSend = invoices.filter(inv => inv.status !== InvoiceStatus.Paid && !inv.waived && inv.proofStatus !== 'submitted');

    const familyPending = (() => {
        const map = new Map<string, { name: string; amount: number }>();
        invoices.filter(inv => inv.status !== InvoiceStatus.Paid).forEach(inv => {
            const id = inv.student?.id || inv.studentId || 'unknown';
            const name = inv.student?.name || 'Student';
            const entry = map.get(id) || { name, amount: 0 };
            entry.amount += inv.amount;
            map.set(id, entry);
        });
        return Array.from(map.values()).sort((a, b) => b.amount - a.amount);
    })();

    return (
        <DashboardHeader 
            userName={currentUser?.name || 'Guardian'} 
            userRole="Guardian"
            pageTitle="Payment History"
            pageSubtitle="Track your invoices and payment records"
        >
            <div className="px-4 sm:px-6 md:px-8">
                {error && (
                    <motion.div
                        initial={{ opacity: 0, y: 20 }}
                        animate={{ opacity: 1, y: 0 }}
                        className={`flex items-center gap-3 rounded-2xl border p-4 mb-6 ${
                            theme === 'dark' 
                                ? 'border-red-800/60 bg-red-900/30 text-red-200' 
                                : 'border-red-200 bg-red-50/70 text-red-600'
                        }`}
                    >
                        <AlertCircle className="w-5 h-5" />
                        <p className="text-sm">{error}</p>
                    </motion.div>
                )}

                {/* Summary Cards */}
                <motion.div
                    initial={{ opacity: 0, y: 20 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-8"
                >
                    <div className={`rounded-2xl p-6 shadow-lg border backdrop-blur-sm ${
                        theme === 'dark' 
                            ? 'bg-gray-800/90 border-gray-700/50' 
                            : 'bg-white/90 border-blue-200/50'
                    }`}>
                        <div className="flex items-center gap-4">
                            <div className="w-12 h-12 bg-gradient-to-br from-blue-500 to-cyan-500 rounded-xl flex items-center justify-center shadow-lg">
                                <DollarSign className="w-6 h-6 text-white" />
                            </div>
                            <div>
                                <p className={`text-sm ${theme === 'dark' ? 'text-gray-400' : 'text-gray-600'}`}>
                                    Total Amount
                                </p>
                                <p className={`text-2xl font-bold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                                    {sym}{totalAmount.toLocaleString()}
                                </p>
                            </div>
                        </div>
                    </div>

                    <div className={`rounded-2xl p-6 shadow-lg border backdrop-blur-sm ${
                        theme === 'dark' 
                            ? 'bg-gray-800/90 border-gray-700/50' 
                            : 'bg-white/90 border-green-200/50'
                    }`}>
                        <div className="flex items-center gap-4">
                            <div className="w-12 h-12 bg-gradient-to-br from-green-500 to-emerald-500 rounded-xl flex items-center justify-center shadow-lg">
                                <CheckCircle className="w-6 h-6 text-white" />
                            </div>
                            <div>
                                <p className={`text-sm ${theme === 'dark' ? 'text-gray-400' : 'text-gray-600'}`}>
                                    Paid Amount
                                </p>
                                <p className={`text-2xl font-bold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                                    {sym}{paidAmount.toLocaleString()}
                                </p>
                            </div>
                        </div>
                    </div>

                    <div className={`rounded-2xl p-6 shadow-lg border backdrop-blur-sm ${
                        theme === 'dark' 
                            ? 'bg-gray-800/90 border-gray-700/50' 
                            : 'bg-white/90 border-orange-200/50'
                    }`}>
                        <div className="flex items-center gap-4">
                            <div className="w-12 h-12 bg-gradient-to-br from-orange-500 to-red-500 rounded-xl flex items-center justify-center shadow-lg">
                                <Clock className="w-6 h-6 text-white" />
                            </div>
                            <div>
                                <p className={`text-sm ${theme === 'dark' ? 'text-gray-400' : 'text-gray-600'}`}>
                                    Pending Amount
                                </p>
                                <p className={`text-2xl font-bold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                                    {sym}{pendingAmount.toLocaleString()}
                                </p>
                            </div>
                        </div>
                    </div>
                </motion.div>

                {/* Combined family split — shown for a parent with more than one student */}
                {familyPending.length > 1 && (
                    <motion.div
                        initial={{ opacity: 0, y: 20 }}
                        animate={{ opacity: 1, y: 0 }}
                        className={`rounded-2xl p-6 shadow-lg border backdrop-blur-sm mb-8 ${
                            theme === 'dark'
                                ? 'bg-gray-800/90 border-gray-700/50'
                                : 'bg-white/90 border-indigo-200/50'
                        }`}
                    >
                        <div className="flex items-center justify-between mb-4">
                            <h3 className={`text-lg font-semibold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                                Family Due — Combined
                            </h3>
                            <p className="text-2xl font-bold text-indigo-600 dark:text-indigo-400">
                                {sym}{pendingAmount.toLocaleString()}
                            </p>
                        </div>
                        <div className="space-y-2">
                            {familyPending.map((s, i) => (
                                <div key={i} className={`flex items-center justify-between py-2 px-3 rounded-lg ${
                                    theme === 'dark' ? 'bg-gray-700/40' : 'bg-indigo-50/60'
                                }`}>
                                    <div className="flex items-center gap-2">
                                        <User className={`w-4 h-4 ${theme === 'dark' ? 'text-gray-300' : 'text-indigo-500'}`} />
                                        <span className={`text-sm font-medium ${theme === 'dark' ? 'text-gray-200' : 'text-gray-800'}`}>{s.name}</span>
                                    </div>
                                    <span className={`text-sm font-semibold ${theme === 'dark' ? 'text-white' : 'text-gray-900'}`}>
                                        {sym}{s.amount.toLocaleString()}
                                    </span>
                                </div>
                            ))}
                        </div>
                        {!online && unpaidToSend.length > 1 && (
                            <button type="button" onClick={() => setUpload(unpaidToSend.map(inv => ({ id: inv.id, label: `${inv.student?.name || 'Student'} · ${inv.courseName} · ${inv.billingPeriod}`, amount: inv.amount })))}
                                className="mt-4 w-full rounded-xl bg-indigo-600 px-4 py-3 text-sm font-semibold text-white hover:bg-indigo-700">
                                Upload one screenshot for all · {sym}{unpaidToSend.reduce((t, i) => t + i.amount, 0).toLocaleString('en-IN')}
                            </button>
                        )}
                    </motion.div>
                )}

                {/* Filter Tabs */}
                <motion.div
                    initial={{ opacity: 0, y: 20 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="mb-8"
                >
                    <div className={`flex space-x-1 p-1 rounded-xl shadow-lg border backdrop-blur-sm ${
                        theme === 'dark' 
                            ? 'bg-gray-800/90 border-gray-700/50' 
                            : 'bg-white/90 border-purple-200/50'
                    }`}>
                        {([
                            { key: 'all', label: 'All' },
                            { key: 'paid', label: 'Paid' },
                            { key: 'pending', label: 'Pending' },
                            { key: 'overdue', label: 'Overdue' }
                        ] as const).map((filterOption) => (
                            <button
                                key={filterOption.key}
                                onClick={() => setFilter(filterOption.key)}
                                className={`flex-1 px-6 py-3 rounded-lg text-sm font-semibold transition-all duration-200 ${
                                    filter === filterOption.key
                                        ? 'bg-indigo-600 text-white shadow-lg transform scale-105'
                                        : `${theme === 'dark' ? 'text-gray-300 hover:text-indigo-400 hover:bg-gray-700/50' : 'text-gray-600 hover:text-indigo-600 hover:bg-indigo-50'}`
                                }`}
                            >
                                {filterOption.label}
                            </button>
                        ))}
                    </div>
                </motion.div>

                {/* Invoices List */}
                {filteredInvoices.length > 0 ? (
                    <motion.div
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        className="space-y-4"
                    >
                        {filteredInvoices.map((invoice, index) => {
                            const StatusIcon = getStatusIcon(invoice.status);
                            return (
                                <motion.div
                                    key={invoice.id}
                                    initial={{ opacity: 0, y: 20 }}
                                    animate={{ opacity: 1, y: 0 }}
                                    transition={{ delay: index * 0.05 }}
                                    className={`rounded-2xl shadow-lg border backdrop-blur-sm p-6 ${
                                        theme === 'dark' 
                                            ? 'bg-gray-800/90 border-gray-700/50' 
                                            : 'bg-white/90 border-purple-200/50'
                                    }`}
                                >
                                    <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
                                        <div className="flex items-start gap-4">
                                            <div className="w-12 h-12 bg-gradient-to-br from-indigo-500 to-purple-600 rounded-xl flex items-center justify-center shadow-lg">
                                                <CreditCard className="w-6 h-6 text-white" />
                                            </div>
                                            <div className="flex-1">
                                                <div className="flex flex-wrap items-center gap-3 mb-2">
                                                    <h3 className={`text-lg font-bold ${
                                                        theme === 'dark' ? 'text-white' : 'text-gray-900'
                                                    }`}>
                                                        {invoice.courseName}
                                                    </h3>
                                                    <span className={`px-3 py-1 rounded-full text-xs font-semibold border ${
                                                        getStatusBadgeClass(invoice.status, theme)
                                                    } flex items-center gap-1`}>
                                                        <StatusIcon className="w-3 h-3" />
                                                        {invoice.waived ? 'On leave' : invoice.status}
                                                    </span>
                                                </div>
                                                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-sm">
                                                    <div className={`flex items-center gap-2 ${
                                                        theme === 'dark' ? 'text-gray-400' : 'text-gray-600'
                                                    }`}>
                                                        <User className="w-4 h-4" />
                                                        <span>{invoice.student?.name}</span>
                                                    </div>
                                                    <div className={`flex items-center gap-2 ${
                                                        theme === 'dark' ? 'text-gray-400' : 'text-gray-600'
                                                    }`}>
                                                        <Calendar className="w-4 h-4" />
                                                        <span>{new Date(invoice.issueDate).toLocaleDateString()}</span>
                                                    </div>
                                                    <div className={`flex items-center gap-2 font-semibold ${
                                                        theme === 'dark' ? 'text-green-400' : 'text-green-600'
                                                    }`}>
                                                        <DollarSign className="w-4 h-4" />
                                                        <span>{invoice.amount} {invoice.currency}</span>
                                                    </div>
                                                    {!!invoice.discountAmount && invoice.discountAmount > 0 && !!invoice.originalAmount && (
                                                        <div className={`text-xs font-medium ${theme === 'dark' ? 'text-emerald-300' : 'text-emerald-700'}`}>
                                                            {sym}{invoice.originalAmount.toLocaleString('en-IN')} − {invoice.discountPercentage ? `${invoice.discountPercentage}% ` : ''}discount {sym}{invoice.discountAmount.toLocaleString('en-IN')} = {sym}{invoice.amount.toLocaleString('en-IN')}
                                                        </div>
                                                    )}
                                                    {invoice.status !== InvoiceStatus.Paid && invoice.proofStatus === 'submitted' && (
                                                        <span className="inline-flex items-center gap-1 rounded-lg bg-sky-50 px-3 py-1.5 text-xs font-semibold text-sky-700 dark:bg-sky-900/30 dark:text-sky-300">
                                                            <Clock className="w-3.5 h-3.5" /> Screenshot sent · being verified
                                                        </span>
                                                    )}
                                                    {invoice.waived && (
                                                        <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-200">No fee this month</span>
                                                    )}
                                                    {!!invoice.adjustmentAmount && invoice.adjustmentAmount > 0 && (
                                                        <div className={`text-xs font-medium ${theme === 'dark' ? 'text-amber-300' : 'text-amber-700'}`}>
                                                            {sym}{Number(invoice.originalAmount || 0).toLocaleString('en-IN')} − {sym}{invoice.adjustmentAmount.toLocaleString('en-IN')} ({invoice.adjustmentReason || 'adjusted'}) = {sym}{invoice.amount.toLocaleString('en-IN')}
                                                        </div>
                                                    )}
                                                    {invoice.status !== InvoiceStatus.Paid && !invoice.waived && invoice.proofStatus !== 'submitted' && !online && (
                                                        <button
                                                            type="button"
                                                            onClick={() => setUpload([{ id: invoice.id, label: `${invoice.student?.name || 'Student'} · ${invoice.courseName} · ${invoice.billingPeriod}`, amount: invoice.amount }])}
                                                            className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold"
                                                        >
                                                            {invoice.proofStatus === 'rejected' ? 'Upload again' : 'Upload screenshot'}
                                                        </button>
                                                    )}
                                                    {invoice.status !== InvoiceStatus.Paid && !invoice.waived && invoice.proofStatus !== 'submitted' && online && (
                                                        <button
                                                            type="button"
                                                            onClick={async () => {
                                                                // Razorpay web checkout; the server authorises by household,
                                                                // so a parent can pay any child's invoice from here.
                                                                const { payInvoiceOnline } = await import('../../api');
                                                                const r = await payInvoiceOnline(invoice.id);
                                                                if (r.ok) window.location.reload();
                                                                else if (r.message && r.message !== 'Payment cancelled.') toast.error(r.message);
                                                            }}
                                                            className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold"
                                                        >
                                                            Pay now
                                                        </button>
                                                    )}
                                                    {invoice.status === InvoiceStatus.Paid && invoice.receiptNumber && (
                                                        <div className={`sm:col-span-2 lg:col-span-4 flex flex-wrap items-center gap-3 ${
                                                            theme === 'dark' ? 'text-gray-400' : 'text-gray-600'
                                                        }`}>
                                                            <FileText className="w-4 h-4" />
                                                            <span>Receipt {invoice.receiptNumber} · {paidMethodLabel(invoice.paidMethod)}</span>
                                                            <button
                                                                type="button"
                                                                onClick={() => setReceiptNo(invoice.receiptNumber || null)}
                                                                className={`px-3 py-1.5 rounded-lg border text-xs font-semibold ${
                                                                    theme === 'dark'
                                                                        ? 'border-gray-600 text-gray-200 hover:bg-gray-700'
                                                                        : 'border-gray-300 text-gray-700 hover:bg-gray-50'
                                                                }`}
                                                            >
                                                                View receipt
                                                            </button>
                                                        </div>
                                                    )}
                                                    {invoice.paymentDetails && (
                                                        <div className={`flex items-center gap-2 ${
                                                            theme === 'dark' ? 'text-gray-400' : 'text-gray-600'
                                                        }`}>
                                                            <CheckCircle className="w-4 h-4" />
                                                            <span>Paid: {new Date(invoice.paymentDetails.paymentDate).toLocaleDateString()}</span>
                                                        </div>
                                                    )}
                                                </div>
                                            </div>
                                        </div>
                                    </div>
                                </motion.div>
                            );
                        })}
                    </motion.div>
                ) : (
                    <motion.div
                        initial={{ opacity: 0, scale: 0.9 }}
                        animate={{ opacity: 1, scale: 1 }}
                        className={`text-center py-20 rounded-2xl shadow-lg border backdrop-blur-sm ${
                            theme === 'dark' 
                                ? 'bg-gray-800/90 border-gray-700/50' 
                                : 'bg-white/90 border-gray-100'
                        }`}
                    >
                        <div className="w-24 h-24 bg-gradient-to-br from-indigo-100 to-purple-100 dark:from-indigo-900/50 dark:to-purple-900/50 rounded-full mx-auto mb-6 flex items-center justify-center">
                            <CreditCard className={`w-12 h-12 ${
                                theme === 'dark' ? 'text-gray-500' : 'text-gray-400'
                            }`} />
                        </div>
                        <h3 className={`text-2xl font-bold ${theme === 'dark' ? 'text-white' : 'text-gray-900'} mb-3`}>
                            No Payment Records Found
                        </h3>
                        <p className={`${theme === 'dark' ? 'text-gray-400' : 'text-gray-600'} text-lg max-w-md mx-auto`}>
                            {filter === 'all' 
                                ? "No payment history available at this time."
                                : `No ${filter} payments found. Try adjusting your filter.`
                            }
                        </p>
                    </motion.div>
                )}
            </div>
            <ReceiptModal receiptNumber={receiptNo} onClose={() => setReceiptNo(null)} canReverse={false} />
            {upload && (
                <UploadPaymentModal bills={upload} upiId={upiId} onClose={() => setUpload(null)}
                    onDone={m => { setUpload(null); setNotice(m); setRefresh(r => r + 1); window.scrollTo({ top: 0, behavior: 'smooth' }); }} />
            )}
            {notice && (
                <div className="fixed bottom-6 left-1/2 z-50 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 rounded-xl bg-emerald-600 px-4 py-3 text-sm font-medium text-white shadow-lg" role="status">
                    {notice} <button type="button" onClick={() => setNotice(null)} className="ml-2 underline">OK</button>
                </div>
            )}
        </DashboardHeader>
    );
};

export default PaymentHistoryPage;
