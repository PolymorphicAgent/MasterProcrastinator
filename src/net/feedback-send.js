// The one request of the Send feedback form (roadmap section 7 v1.9.1; the brief's item 5): the report, as the form's preview shows it, to this site's own route,
// which hands it to the feedback service. Only a press of Send calls it (src/ui/dialog-feedback.js). No import, no DOM, no storage, no log.
//
//   sendReport(report, { website, elapsed })   resolves to { sent: true } or { sent: false, why, wait }; it never rejects
//   waitText(seconds)                           a wait in words: '1 minute', '25 minutes', '2 hours' (hours from 90 minutes on)
//
// The body is the report's five fields and the envelope: `v`, `website` (the form's hidden field: '' or the word 'filled', never what was put in it) and
// `elapsed` (the seconds the form was open). The one header is the content type; no cookie, no redirect followed, no second try.
//
// Sent means a 201 whose JSON has an `id`: a report that is dropped on the way is answered 201 without one, and nobody got it. `why` is one of:
//   off          404, 405: this site takes no reports
//   limit        429; `wait` is the answer's Retry-After in seconds, 0 without a readable one (every other `why` has 0)
//   undelivered  503, or a 201 without an id
//   refused      400, 403, 413, 415
//   unsure       504, no answer within DEADLINE_MS, a lost connection or any other status: the report may have arrived
//   offline      the browser says so: nothing is sent

/** One send's deadline, over the answer's body too. */
export const DEADLINE_MS = 12_000;

const MAX_WAIT = 86_400;
const WHY = Object.freeze({ 400: 'refused', 403: 'refused', 404: 'off', 405: 'off', 413: 'refused', 415: 'refused', 429: 'limit', 503: 'undelivered' });

const not = (why, wait = 0) => ({ sent: false, why, wait });

function retryAfter(response) {
  const text = response.headers.get('Retry-After') ?? '';
  return /^[0-9]{1,6}$/.test(text) ? Math.min(Number(text), MAX_WAIT) : 0;
}

function hasId(text) {
  try {
    const id = JSON.parse(text)?.id;
    return typeof id === 'string' && id !== '';
  } catch {
    return false;
  }
}

export async function sendReport(report, { website, elapsed } = {}) {
  if (navigator.onLine === false) return not('offline');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DEADLINE_MS);
  try {
    const { kind, text, steps, email, details } = report;
    const response = await fetch('/api/feedback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ v: 1, kind, text, steps, email, details, website: website === '' ? '' : 'filled', elapsed }),
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      signal: controller.signal,
    });
    const { status } = response;
    if (status !== 201) return not(WHY[status] ?? 'unsure', status === 429 ? retryAfter(response) : 0);
    return hasId(await response.text()) ? { sent: true } : not('undelivered');
  } catch {
    return not('unsure'); // the deadline, a lost or refused connection, a redirect
  } finally {
    clearTimeout(timer);
  }
}

export function waitText(seconds) {
  const minutes = Math.max(1, Math.ceil(seconds / 60) || 1);
  if (minutes >= 90) return `${Math.ceil(minutes / 60)} hours`;
  return minutes === 1 ? '1 minute' : `${minutes} minutes`;
}
