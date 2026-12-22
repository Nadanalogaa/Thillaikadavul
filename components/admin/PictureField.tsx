import React, { useRef, useState } from 'react';
import { uploadPicture } from '../../api';
import { toastError } from '../common/feedback';

/**
 * "Picture (optional)" for an admin form (notice, event): the picture is
 * uploaded as soon as it is chosen and the form keeps only its address.
 */
const PictureField: React.FC<{
    value?: string | null;
    onChange: (url: string | null) => void;
    label?: string;
    hint?: string;
}> = ({ value, onChange, label = 'Picture (optional)', hint = 'PNG, JPG or WebP, up to 3 MB. Shown with the message and in the phone notification.' }) => {
    const input = useRef<HTMLInputElement>(null);
    const [busy, setBusy] = useState(false);

    const pick = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        setBusy(true);
        try {
            onChange(await uploadPicture(file));
        } catch (err) {
            toastError(err, 'Could not upload the picture.');
        } finally {
            setBusy(false);
        }
    };

    return (
        <div>
            <label className="form-label">{label}</label>
            <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" onChange={pick} className="hidden" />
            <div className="flex flex-wrap items-center gap-3">
                {value && <img src={value} alt="" className="h-24 max-w-[12rem] rounded-lg border object-cover" />}
                <button type="button" disabled={busy} onClick={() => input.current?.click()}
                    className="rounded-lg border border-gray-300 px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-60 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-700">
                    {busy ? 'Uploading…' : value ? 'Change picture' : 'Choose picture'}
                </button>
                {value && !busy && (
                    <button type="button" onClick={() => onChange(null)} className="text-sm font-medium text-red-600 hover:underline">Remove</button>
                )}
            </div>
            <p className="mt-1 text-xs text-gray-500">{hint}</p>
        </div>
    );
};

export default PictureField;
