import React from 'react';
import { Eye, EyeOff } from 'lucide-react';

// Money figures on admin screens open hidden (someone may be looking at the
// screen) and show with the eye. Hidden figures are a soft blur of a fixed
// placeholder, so neither the amount nor its length shows.

/** The amount, or a blurred placeholder while hidden. */
export const HiddenAmount: React.FC<{ show: boolean; children: React.ReactNode; className?: string }> = ({ show, children, className = '' }) =>
    show ? <span className={className}>{children}</span> : (
        <span className={`inline-flex select-none items-center ${className}`} aria-label="Amount hidden" title="Hidden. Tap the eye to show">
            <span aria-hidden="true" className="blur-[7px] opacity-60">₹88,888</span>
        </span>
    );

/**
 * Round eye toggle. Rendered as a span so it can sit inside a clickable card;
 * a click on it never also opens the card.
 */
export const EyeToggle: React.FC<{ show: boolean; onToggle: () => void; className?: string; label?: boolean }> = ({ show, onToggle, className = '', label = false }) => {
    const act = (e: React.SyntheticEvent) => { e.preventDefault(); e.stopPropagation(); onToggle(); };
    const Icon = show ? EyeOff : Eye;
    return (
        <span role="button" tabIndex={0} aria-pressed={show} aria-label={show ? 'Hide amounts' : 'Show amounts'} title={show ? 'Hide amounts' : 'Show amounts'}
            onClick={act} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') act(e); }}
            className={`inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-full transition focus:outline-none focus:ring-2 focus:ring-indigo-400 ${label ? 'px-3 py-1.5 text-sm font-medium' : 'h-8 w-8'} ${show
                ? 'bg-indigo-600 text-white shadow-sm hover:bg-indigo-700'
                : 'bg-indigo-50 text-indigo-600 hover:bg-indigo-100 dark:bg-indigo-900/40 dark:text-indigo-300 dark:hover:bg-indigo-900/60'} ${className}`}>
            <Icon className="h-4 w-4" />
            {label && <span>{show ? 'Hide amounts' : 'Show amounts'}</span>}
        </span>
    );
};
