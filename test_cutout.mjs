import { chromium } from 'playwright';

const browser = await chromium.launch();
const page = await browser.newPage();
const errors = [];
const consoleMsgs = [];

page.on('console', (msg) => {
  consoleMsgs.push(`[${msg.type()}] ${msg.text()}`);
});
page.on('pageerror', (err) => errors.push(String(err)));
page.on('requestfailed', (req) => {
  errors.push(`REQUEST FAILED: ${req.url()} - ${req.failure()?.errorText}`);
});

await page.goto('http://localhost:4175/');

const fileInput = page.locator('input[type=file]');
await fileInput.setInputFiles('/Users/reubenposthuma/DEV/pixel-stretch/The pixel stretch trend is going viral right now, so here’s a step by step guide on how to do it.jpg');

// Wait for subject cutout to resolve (ready or error), up to 60s.
const status = await page.waitForFunction(
  () => {
    const s = window.__pixelStretchStore?.getState?.();
    if (!s) return null;
    if (s.subjectStatus === 'ready' || s.subjectStatus === 'error') return s.subjectStatus;
    return null;
  },
  { timeout: 60000 },
).then((h) => h.jsonValue()).catch((e) => `TIMEOUT: ${e.message}`);

console.log('=== subjectStatus result ===', status);
console.log('=== console messages (last 40) ===');
for (const m of consoleMsgs.slice(-40)) console.log(m);
console.log('=== page errors ===');
for (const e of errors) console.log(e);

await browser.close();
