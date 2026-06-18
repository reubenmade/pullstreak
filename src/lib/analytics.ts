import posthog from 'posthog-js';

const key = import.meta.env.VITE_POSTHOG_KEY;
const host = import.meta.env.VITE_POSTHOG_HOST;

export function initAnalytics() {
  if (!key) return;
  posthog.init(key, {
    api_host: host,
    // This is a photo editor — never record the canvas or ship session
    // replay by default. See docs/deployment-infrastructure-plan.md.
    disable_session_recording: true,
    autocapture: false,
    capture_pageview: false,
  });
}

export function track(event: string, properties?: Record<string, unknown>) {
  if (!key) return;
  posthog.capture(event, properties);
}

export function identify(userId: string) {
  if (!key) return;
  posthog.identify(userId);
}

// Buckets a raw number into a coarse label so analytics never carries exact
// dimensions/coordinates per the privacy rules in the deployment doc.
export function bucket(value: number, edges: number[]): string {
  for (let i = 0; i < edges.length; i += 1) {
    if (value <= edges[i]) return i === 0 ? `<=${edges[i]}` : `${edges[i - 1]}-${edges[i]}`;
  }
  return `>${edges[edges.length - 1]}`;
}
