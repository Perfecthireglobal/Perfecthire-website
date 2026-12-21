// Cloudflare Pages Function: POST /api/contact
// Emails a consultation request to the team via Resend. The API key stays
// server-side and never reaches the browser. Reuses the same setup as the
// application form: RESEND_API_KEY, and (optionally) CONTACT_TO / CONTACT_FROM,
// falling back to APPLY_TO / APPLY_FROM, then to the defaults below.

const DEFAULT_TO = 'info@perfecthireglobal.com';
const DEFAULT_FROM = 'PerfectHire Global <careers@send.perfecthireglobal.com>';
const MAILTO = 'info@perfecthireglobal.com';

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"]/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const isXhr = request.headers.get('x-requested-with') === 'fetch';

  const reply = (ok, status, error) => {
    if (isXhr) {
      return new Response(JSON.stringify(error ? { ok, error } : { ok }), {
        status,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (ok) {
      return Response.redirect(new URL('/thanks.html', request.url).toString(), 303);
    }
    const html =
      '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<body style="font-family:system-ui,Arial,sans-serif;background:#091429;color:#e4eaf0;padding:48px;line-height:1.6;">' +
      '<h1 style="font-size:22px;">We could not send your request</h1>' +
      '<p>' + esc(error || 'Something went wrong.') + '</p>' +
      '<p>Please email <a style="color:#47AEF2;" href="mailto:' + MAILTO + '">' + MAILTO + '</a>, ' +
      'or <a style="color:#47AEF2;" href="/contact.html">go back and try again</a>.</p></body>';
    return new Response(html, { status, headers: { 'content-type': 'text/html; charset=utf-8' } });
  };

  const RESEND = env.RESEND_API_KEY;
  if (!RESEND) {
    return reply(false, 500, 'Messaging is not configured yet. Please email ' + MAILTO + '.');
  }

  let form;
  try {
    form = await request.formData();
  } catch (e) {
    return reply(false, 400, 'Could not read the form. Please try again.');
  }

  // Honeypot: silently accept bots.
  if ((form.get('botcheck') || '').toString().trim() !== '') {
    return reply(true, 200);
  }

  // Spam protection: verify Cloudflare Turnstile when configured. Dormant until
  // TURNSTILE_SECRET_KEY is set, so the form keeps working without it.
  if (env.TURNSTILE_SECRET_KEY) {
    let ok = false;
    try {
      const vr = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          secret: env.TURNSTILE_SECRET_KEY,
          response: (form.get('cf-turnstile-response') || '').toString(),
          remoteip: request.headers.get('CF-Connecting-IP') || '',
        }),
      });
      const vj = await vr.json();
      ok = !!(vj && vj.success);
    } catch (e) { ok = false; }
    if (!ok) return reply(false, 400, 'Spam check failed. Please try again, or email ' + MAILTO + '.');
  }

  const field = (k) => (form.get(k) || '').toString().trim();
  const name = field('Name');
  const email = field('Email');
  const company = field('Company');
  const role = field('Role');
  const location = field('Location');
  const message = field('Message');

  if (!name || !email) {
    return reply(false, 400, 'Please add your name and email.');
  }

  const rows = [
    ['Name', name],
    ['Email', email],
    ['Company', company],
    ['Role they are hiring', role],
    ['Where to hire', location],
  ].filter((r) => r[1]);

  const html =
    '<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#0c1c33;">' +
    '<h2 style="margin:0 0 14px;">New consultation request — PerfectHire Global</h2>' +
    '<table cellpadding="6" style="border-collapse:collapse;">' +
    rows.map((r) =>
      '<tr><td style="color:#667;vertical-align:top;"><strong>' + esc(r[0]) + '</strong></td><td>' + esc(r[1]) + '</td></tr>'
    ).join('') +
    '</table>' +
    (message ? '<p style="margin:16px 0 0;"><strong>Message:</strong><br>' + esc(message).replace(/\n/g, '<br>') + '</p>' : '') +
    '</div>';

  const payload = {
    from: env.CONTACT_FROM || env.APPLY_FROM || DEFAULT_FROM,
    to: [env.CONTACT_TO || env.APPLY_TO || DEFAULT_TO],
    reply_to: email,
    subject: 'New consultation request' + (company ? ' — ' + company : '') + ': ' + name,
    html,
  };

  let res;
  try {
    res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + RESEND, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch (e) {
    return reply(false, 502, 'Could not send right now. Please email ' + MAILTO + '.');
  }

  if (!res.ok) {
    return reply(false, 502, 'Could not send right now. Please email ' + MAILTO + '.');
  }

  return reply(true, 200);
}
