import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';

/*
 * The website's own messages, instead of the browser's alert / confirm /
 * prompt boxes:
 *
 *   toast.success('Saved successfully');   toast.error(err.message);
 *   if (!(await confirmDialog({ title: 'Delete batch?', message: '…', danger: true }))) return;
 *   const reason = await promptDialog({ title: 'Reason', placeholder: '…' });  // null = cancelled
 *
 * <FeedbackHost /> is mounted once in App.tsx.
 */

type Tone = 'success' | 'error' | 'warning' | 'info';
interface ToastItem { id: number; tone: Tone; title?: string; message: string }

interface ConfirmOpts {
    title?: string;
    message?: React.ReactNode;
    confirmText?: string;
    cancelText?: string;
    /** Red button (delete, remove, reject…). Guessed from the words when left out. */
    danger?: boolean;
}
interface PromptOpts {
    title?: string;
    message?: React.ReactNode;
    label?: string;
    placeholder?: string;
    defaultValue?: string;
    confirmText?: string;
    multiline?: boolean;
    /** Must type something before OK is enabled. */
    required?: boolean;
}
type DialogItem =
    | { id: number; kind: 'confirm'; opts: ConfirmOpts; resolve: (v: boolean) => void }
    | { id: number; kind: 'prompt'; opts: PromptOpts; resolve: (v: string | null) => void };

let seq = 0;
let toasts: ToastItem[] = [];
let dialogs: DialogItem[] = [];
const listeners = new Set<() => void>();
const emit = () => listeners.forEach(l => l());

const push = (tone: Tone, message: unknown, title?: string) => {
    const text = message instanceof Error ? message.message : String(message ?? '');
    if (!text.trim()) return;
    const id = ++seq;
    toasts = [...toasts, { id, tone, title, message: text }].slice(-4);
    emit();
    window.setTimeout(() => dismissToast(id), tone === 'error' || tone === 'warning' ? 6500 : 3800);
};
const dismissToast = (id: number) => { toasts = toasts.filter(t => t.id !== id); emit(); };

export const toast = {
    success: (message: unknown, title?: string) => push('success', message, title),
    error: (message: unknown, title?: string) => push('error', message, title),
    warning: (message: unknown, title?: string) => push('warning', message, title),
    info: (message: unknown, title?: string) => push('info', message, title),
};

/** For an error caught in a catch block: its message, or the fallback. */
export const toastError = (err: unknown, fallback = 'Something went wrong. Please try again.') =>
    toast.error(err instanceof Error && err.message ? err.message : typeof err === 'string' && err ? err : fallback);

const DANGER_WORDS = /\b(delete|remove|trash|reject|cancel|discard|permanent|revoke|reverse|waive|deactivate|disable|clear)\b/i;

export function confirmDialog(opts: ConfirmOpts | string): Promise<boolean> {
    const o: ConfirmOpts = typeof opts === 'string' ? { message: opts } : opts;
    return new Promise(resolve => {
        dialogs = [...dialogs, { id: ++seq, kind: 'confirm', opts: o, resolve }];
        emit();
    });
}

export function promptDialog(opts: PromptOpts | string): Promise<string | null> {
    const o: PromptOpts = typeof opts === 'string' ? { title: opts } : opts;
    return new Promise(resolve => {
        dialogs = [...dialogs, { id: ++seq, kind: 'prompt', opts: o, resolve }];
        emit();
    });
}

const closeDialog = (id: number) => { dialogs = dialogs.filter(d => d.id !== id); emit(); };

const TONE: Record<Tone, { icon: React.ElementType; ring: string; iconCls: string; bar: string }> = {
    success: { icon: CheckCircle2, ring: 'ring-emerald-200 dark:ring-emerald-800', iconCls: 'text-emerald-600 dark:text-emerald-400', bar: 'bg-emerald-500' },
    error: { icon: XCircle, ring: 'ring-red-200 dark:ring-red-800', iconCls: 'text-red-600 dark:text-red-400', bar: 'bg-red-500' },
    warning: { icon: AlertTriangle, ring: 'ring-amber-200 dark:ring-amber-800', iconCls: 'text-amber-600 dark:text-amber-400', bar: 'bg-amber-500' },
    info: { icon: Info, ring: 'ring-indigo-200 dark:ring-indigo-800', iconCls: 'text-indigo-600 dark:text-indigo-400', bar: 'bg-indigo-500' },
};

const ConfirmBox: React.FC<{ d: Extract<DialogItem, { kind: 'confirm' }> }> = ({ d }) => {
    const { title, message, confirmText, cancelText } = d.opts;
    const text = `${title ?? ''} ${typeof message === 'string' ? message : ''} ${confirmText ?? ''}`;
    const danger = d.opts.danger ?? DANGER_WORDS.test(text);
    const okRef = useRef<HTMLButtonElement>(null);
    const done = (v: boolean) => { closeDialog(d.id); d.resolve(v); };
    useEffect(() => {
        okRef.current?.focus();
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') done(false); };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    return (
        <Shell onBackdrop={() => done(false)}>
            <div className="flex gap-4">
                <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full ${danger ? 'bg-red-50 text-red-600 dark:bg-red-900/30 dark:text-red-400' : 'bg-indigo-50 text-indigo-600 dark:bg-indigo-900/30 dark:text-indigo-400'}`}>
                    {danger ? <AlertTriangle className="h-5 w-5" /> : <Info className="h-5 w-5" />}
                </span>
                <div className="min-w-0 flex-1">
                    <h3 className="text-base font-semibold text-gray-900 dark:text-white">{title || (danger ? 'Are you sure?' : 'Please confirm')}</h3>
                    {message && <div className="mt-1.5 whitespace-pre-line text-sm leading-relaxed text-gray-600 dark:text-gray-300">{message}</div>}
                </div>
            </div>
            <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <button type="button" onClick={() => done(false)}
                    className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-700">
                    {cancelText || 'Cancel'}
                </button>
                <button ref={okRef} type="button" onClick={() => done(true)}
                    className={`rounded-lg px-4 py-2 text-sm font-semibold text-white shadow-sm focus:outline-none focus:ring-2 focus:ring-offset-2 dark:focus:ring-offset-gray-800 ${danger ? 'bg-red-600 hover:bg-red-700 focus:ring-red-500' : 'bg-indigo-600 hover:bg-indigo-700 focus:ring-indigo-500'}`}>
                    {confirmText || (danger ? 'Yes, continue' : 'OK')}
                </button>
            </div>
        </Shell>
    );
};

const PromptBox: React.FC<{ d: Extract<DialogItem, { kind: 'prompt' }> }> = ({ d }) => {
    const { title, message, label, placeholder, defaultValue, confirmText, multiline, required } = d.opts;
    const [value, setValue] = useState(defaultValue ?? '');
    const inputRef = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
    const done = (v: string | null) => { closeDialog(d.id); d.resolve(v); };
    useEffect(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') done(null); };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    const blocked = !!required && !value.trim();
    const field = 'mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 dark:border-gray-600 dark:bg-gray-900 dark:text-white';
    return (
        <Shell onBackdrop={() => done(null)}>
            <form onSubmit={e => { e.preventDefault(); if (!blocked) done(value); }}>
                <h3 className="text-base font-semibold text-gray-900 dark:text-white">{title || 'Enter a value'}</h3>
                {message && <div className="mt-1.5 whitespace-pre-line text-sm text-gray-600 dark:text-gray-300">{message}</div>}
                <label className="mt-4 block text-sm font-medium text-gray-700 dark:text-gray-300">
                    {label}
                    {multiline
                        ? <textarea ref={inputRef} rows={3} value={value} placeholder={placeholder} onChange={e => setValue(e.target.value)} className={field} />
                        : <input ref={inputRef} value={value} placeholder={placeholder} onChange={e => setValue(e.target.value)} className={field} />}
                </label>
                <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                    <button type="button" onClick={() => done(null)}
                        className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-700">Cancel</button>
                    <button type="submit" disabled={blocked}
                        className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50">
                        {confirmText || 'OK'}
                    </button>
                </div>
            </form>
        </Shell>
    );
};

const Shell: React.FC<{ onBackdrop: () => void; children: React.ReactNode }> = ({ onBackdrop, children }) => (
    <div className="fixed inset-0 z-[10000] flex items-end justify-center p-4 sm:items-center" role="dialog" aria-modal="true">
        <div className="absolute inset-0 bg-gray-900/50 backdrop-blur-[2px]" onClick={onBackdrop} />
        <div className="relative w-full max-w-md animate-[fbIn_.16s_ease-out] rounded-2xl bg-white p-6 shadow-2xl dark:bg-gray-800">
            {children}
        </div>
    </div>
);

export const FeedbackHost: React.FC = () => {
    const [, force] = useState(0);
    useEffect(() => {
        const l = () => force(n => n + 1);
        listeners.add(l);
        return () => { listeners.delete(l); };
    }, []);
    const top = dialogs[0];
    return (
        <>
            <style>{'@keyframes fbIn{from{opacity:0;transform:translateY(8px) scale(.98)}to{opacity:1;transform:none}}'}</style>
            <div className="pointer-events-none fixed inset-x-0 top-3 z-[10001] flex flex-col items-center gap-2 px-3 sm:inset-x-auto sm:right-4 sm:top-4 sm:items-end" aria-live="polite">
                {toasts.map(t => {
                    const s = TONE[t.tone];
                    const Icon = s.icon;
                    return (
                        <div key={t.id} role={t.tone === 'error' ? 'alert' : 'status'}
                            className={`pointer-events-auto relative flex w-full max-w-sm animate-[fbIn_.18s_ease-out] items-start gap-3 overflow-hidden rounded-xl bg-white py-3 pl-4 pr-10 shadow-lg ring-1 dark:bg-gray-800 ${s.ring}`}>
                            <span className={`absolute inset-y-0 left-0 w-1 ${s.bar}`} />
                            <Icon className={`mt-0.5 h-5 w-5 shrink-0 ${s.iconCls}`} />
                            <div className="min-w-0 text-sm">
                                {t.title && <p className="font-semibold text-gray-900 dark:text-white">{t.title}</p>}
                                <p className="whitespace-pre-line text-gray-700 dark:text-gray-200">{t.message}</p>
                            </div>
                            <button type="button" aria-label="Close" onClick={() => dismissToast(t.id)}
                                className="absolute right-2 top-2 rounded-md p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-600 dark:hover:bg-gray-700">
                                <X className="h-4 w-4" />
                            </button>
                        </div>
                    );
                })}
            </div>
            {top?.kind === 'confirm' && <ConfirmBox key={top.id} d={top} />}
            {top?.kind === 'prompt' && <PromptBox key={top.id} d={top} />}
        </>
    );
};
