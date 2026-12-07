// Where a visitor came from, so every enquiry says which advert, post or
// search brought it. Saved once per visit (first page seen) in sessionStorage.
// Ad links carry utm_source / utm_campaign (and Google adds gclid, Meta adds
// fbclid); otherwise the referring site decides (Google search, Instagram…).

const KEY = 'nadanaloga.lead_source';

export interface LeadSource { source: string; detail: string; landing: string }

const classify = (params: URLSearchParams, referrer: string): { source: string; detail: string } => {
    const utm = (k: string) => (params.get(k) || '').trim();
    const campaign = [utm('utm_campaign'), utm('utm_content'), utm('utm_term')].filter(Boolean).join(' · ');
    if (params.get('gclid') || /google/i.test(utm('utm_source')) && /cpc|ads|paid/i.test(utm('utm_medium'))) return { source: 'Google Ads', detail: campaign };
    if (params.get('fbclid') && !utm('utm_source')) return { source: /instagram/i.test(referrer) ? 'Instagram' : 'Facebook', detail: campaign };
    if (utm('utm_source')) {
        const src = utm('utm_source').toLowerCase();
        const name = /insta/.test(src) ? 'Instagram' : /face|fb|meta/.test(src) ? 'Facebook' : /whats|wa/.test(src) ? 'WhatsApp' : /you/.test(src) ? 'YouTube' : /google/.test(src) ? 'Google' : utm('utm_source');
        const paid = /cpc|ads|paid|sponsored/i.test(utm('utm_medium'));
        return { source: paid && !/ads/i.test(name) ? `${name} Ads` : name, detail: campaign };
    }
    let host = '';
    try { host = referrer ? new URL(referrer).hostname : ''; } catch { host = ''; }
    if (!host || /nadanaloga\.com$/i.test(host)) return { source: 'Direct', detail: '' };
    if (/google\./i.test(host)) return { source: 'Google search', detail: '' };
    if (/bing\.|duckduckgo|yahoo/i.test(host)) return { source: 'Other search', detail: host };
    if (/instagram/i.test(host)) return { source: 'Instagram', detail: '' };
    if (/facebook|fb\.com/i.test(host)) return { source: 'Facebook', detail: '' };
    if (/youtube|youtu\.be/i.test(host)) return { source: 'YouTube', detail: '' };
    if (/whatsapp|wa\.me/i.test(host)) return { source: 'WhatsApp', detail: '' };
    return { source: 'Website link', detail: host };
};

/** Call once when the site loads. Keeps the first source of this visit. */
export const captureLeadSource = () => {
    try {
        if (sessionStorage.getItem(KEY)) return;
        const params = new URLSearchParams(window.location.search);
        const { source, detail } = classify(params, document.referrer || '');
        const value: LeadSource = { source, detail: detail.slice(0, 200), landing: window.location.pathname.slice(0, 120) };
        sessionStorage.setItem(KEY, JSON.stringify(value));
    } catch { /* storage blocked: no source */ }
};

export const getLeadSource = (): LeadSource => {
    try {
        const v = JSON.parse(sessionStorage.getItem(KEY) || 'null');
        if (v && v.source) return v;
    } catch { /* ignore */ }
    return { source: 'Direct', detail: '', landing: typeof window !== 'undefined' ? window.location.pathname : '' };
};

/** One readable line for emails and lists: "Google Ads · nri-bharatanatyam · from /online-classes-for-nri". */
export const leadSourceLine = (s: LeadSource = getLeadSource()) =>
    [s.source, s.detail, s.landing && s.landing !== '/' ? `from ${s.landing}` : ''].filter(Boolean).join(' · ');

/** A result Google Analytics / Google Ads can count (demo booked, enrol sent, WhatsApp tap). */
export const trackLead = (event: 'demo_booking' | 'enrol_request' | 'whatsapp_click', extra: Record<string, unknown> = {}) => {
    try {
        const g = (window as any).gtag;
        if (typeof g !== 'function') return;
        const s = getLeadSource();
        g('event', event === 'whatsapp_click' ? 'contact' : 'generate_lead', { method: event, lead_source: s.source, landing_page: s.landing, ...extra });
    } catch { /* never block the form */ }
};
