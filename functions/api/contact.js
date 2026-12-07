// POST /api/contact — receive the redesign intake form, verify the
// Cloudflare Turnstile token and a honeypot field, then email it via Resend.
// The intake form's visible "your current website" field is `site_url` —
// the honeypot must NOT be named `website`, or real submissions would
// trip the spam check. Honeypot field name: `website_hp`.
// Env (set on the Pages project, never in code):
//   RESEND_API_KEY      — Resend API key (secret)
//   CONTACT_TO          — recipient email address
//   CONTACT_FROM        — sender address
//   TURNSTILE_SECRET_KEY — Turnstile secret key (secret)
export async function onRequestPost(context) {
  const { request, env } = context;
  try {
    const form = await request.formData();
    const company = (form.get('company') || '').toString().trim();
    const siteUrl = (form.get('site_url') || '').toString().trim();
    const email = (form.get('email') || '').toString().trim();
    const phone = (form.get('phone') || '').toString().trim();
    const notes = (form.get('notes') || '').toString().trim();
    const pages = (form.get('pages') || '').toString().trim();
    // Honeypot: a field humans never see. Bots fill it; reject the submission.
    const honeypot = (form.get('website_hp') || '').toString().trim();
    if (honeypot) {
      return Response.json({ ok: false, error: 'spam rejected' }, { status: 400 });
    }
    if (!siteUrl || !email) {
      return Response.json({ ok: false, error: 'missing website or email' }, { status: 400 });
    }
    if (company.length > 100 || siteUrl.length > 200 || email.length > 120 || phone.length > 40 || notes.length > 2000 || pages.length > 40) {
      return Response.json({ ok: false, error: 'field too long' }, { status: 400 });
    }
    // Turnstile: verify the token server-side before sending anything.
    const token = (form.get('cf-turnstile-response') || '').toString().trim();
    if (!env.TURNSTILE_SECRET_KEY || !token) {
      return Response.json({ ok: false, error: 'verification required' }, { status: 400 });
    }
    const ip = request.headers.get('CF-Connecting-IP') || '';
    const verifyRes = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ secret: env.TURNSTILE_SECRET_KEY, response: token, remoteip: ip })
    });
    const verify = await verifyRes.json().catch(() => ({}));
    if (!verify.success) {
      return Response.json({ ok: false, error: 'verification failed' }, { status: 403 });
    }
    const to = env.CONTACT_TO;
    const from = env.CONTACT_FROM || 'onboarding@resend.dev';
    if (!env.RESEND_API_KEY || !to) {
      return Response.json({ ok: false, error: 'email not configured' }, { status: 503 });
    }
    const site = new URL(request.url).hostname;
    const referer = request.headers.get('referer') || '';
    const subject = 'New redesign request — ' + (company || siteUrl) + ' (' + site + ')';
    const text =
      'Company: ' + company + '\n' +
      'Current website: ' + siteUrl + '\n' +
      'Email: ' + email + '\n' +
      'Phone: ' + phone + '\n' +
      'Roughly how many pages: ' + pages + '\n' +
      'What bothers them about the current site: ' + notes + '\n' +
      '\nFrom: ' + site + (referer ? '\nPage: ' + referer : '');
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Authorization': 'Bearer ' + env.RESEND_API_KEY,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ from: from, to: to, subject: subject, text: text })
    });
    if (!res.ok) {
      const detail = await res.text();
      return Response.json({ ok: false, error: 'send failed', detail: detail.slice(0, 300) }, { status: 502 });
    }
    // Best-effort confirmation to the customer. A failure here must not
    // undo the request itself, so it is sent after the main email and
    // its result is ignored.
    try {
      await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'Authorization': 'Bearer ' + env.RESEND_API_KEY,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          from: from,
          to: email,
          subject: 'We got your website — RevampWright',
          text: 'Hi,\n\nThanks — we received your website (' + siteUrl + ').\n\nWe review every site ourselves and reply within one business day with our assessment and your free 1–2 page design.\n\nIf you love the design, the full rebuild is $499 one-time, including the first 12 months of hosting and care.\n\n— The RevampWright studio\nhello@revampwright.com'
        })
      });
    } catch (e) { /* confirmation is best-effort; request already recorded */ }
    return Response.json({ ok: true });
  } catch (err) {
    return Response.json({ ok: false, error: String(err).slice(0, 300) }, { status: 500 });
  }
}
