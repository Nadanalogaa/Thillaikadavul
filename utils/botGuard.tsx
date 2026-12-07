import React, { useRef, useState } from 'react';

// Keeps bots out of public forms without bothering people: a field people
// never see (bots fill every field) and the time the form was opened (bots
// send instantly). The server drops anything that fails either check.
export const useBotGuard = () => {
    const started = useRef(Date.now());
    const [trap, setTrap] = useState('');
    const field = (
        <div aria-hidden="true" style={{ position: 'absolute', left: '-10000px', top: 'auto', width: 1, height: 1, overflow: 'hidden' }}>
            <label>
                Website
                <input type="text" name="website" tabIndex={-1} autoComplete="off" value={trap} onChange={e => setTrap(e.target.value)} />
            </label>
        </div>
    );
    const guard = () => ({ website: trap, form_started_at: started.current });
    return { field, guard };
};
