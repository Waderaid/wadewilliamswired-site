// Contact form handler: checks the bot widget, then emails the inquiry through Resend.
// Secrets (set on the Pages project): RESEND_API_KEY, TURNSTILE_SECRET.
const TO = 'wadewilliams@wadewilliamswired.com';
const FROM = 'Wade Williams Wired website <website@wadewilliamswired.com>';
const SITES = ['https://wadewilliamswired.com', 'https://www.wadewilliamswired.com'];
const FIELDS = [['service', 'Service', 200], ['name', 'Name', 100], ['company', 'Company', 120], ['email', 'Email', 160], ['phone', 'Phone', 40], ['message', 'Message', 5000]];

export async function onRequestPost({ request, env }) {
  const wantsJson = (request.headers.get('Accept') || '').includes('application/json');
  const reply = (status, error) => wantsJson
    ? Response.json(error ? { ok: false, error } : { ok: true }, { status })
    : Response.redirect(new URL(error ? '/?sent=0#contact' : '/?sent=1', request.url).toString(), 303);

  if (!SITES.includes(request.headers.get('Origin'))) return reply(403, 'forbidden');
  if (Number(request.headers.get('Content-Length') || 0) > 40000) return reply(413, 'too_long');
  let form;
  try { form = await request.formData(); } catch { return reply(400, 'bad_input'); }
  if (form.get('_honey')) return reply(200); // bots fill the hidden field

  const v = {};
  for (const [key, , max] of FIELDS) {
    v[key] = String(form.get(key) || '').trim();
    if (v[key].length > max) return reply(400, 'too_long');
  }
  v.name = v.name.replace(/\s+/g, ' ');
  if (!v.name || !v.message || !/^[^@\s<>,;]+@[^@\s<>,;]+\.[^@\s<>,;]+$/.test(v.email)) return reply(400, 'bad_input');

  const ip = request.headers.get('CF-Connecting-IP') || '';
  const check = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST',
    body: new URLSearchParams({ secret: env.TURNSTILE_SECRET, response: String(form.get('cf-turnstile-response') || ''), remoteip: ip }),
  }).then((r) => r.json()).catch(() => ({}));
  if (!check.success) return reply(400, 'bot_check');

  // At most one message a minute per visitor, so nobody can burn through the daily email allowance.
  const gate = new Request(`https://wadewilliamswired.com/api/contact-gate/${encodeURIComponent(ip)}`);
  if (await caches.default.match(gate)) return reply(429, 'slow_down');

  const text = FIELDS.map(([key, label]) => `${label}: ${v[key] || '-'}`).join('\n\n');
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: FROM, to: [TO], reply_to: v.email, subject: `New Wade Williams Wired inquiry from ${v.name}`, text }),
  }).catch(() => null);
  if (!res || !res.ok) {
    console.error('resend', res && res.status);
    return reply(502, 'send_failed');
  }
  await caches.default.put(gate, new Response('1', { headers: { 'Cache-Control': 'max-age=60' } }));
  return reply(200);
}
