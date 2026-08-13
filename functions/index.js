import { onRequest } from 'firebase-functions/v2/https';
import { defineSecret } from 'firebase-functions/params';
import { initializeApp } from 'firebase-admin/app';
import { getFirestore, FieldValue, Timestamp } from 'firebase-admin/firestore';
import nodemailer from 'nodemailer';

const GMAIL_USER = defineSecret('GMAIL_USER');
const GMAIL_APP_PASSWORD = defineSecret('GMAIL_APP_PASSWORD');

const NOTIFY_TO = 'ali@ideation.design';

initializeApp();
const db = getFirestore();

/* ---------- helpers ---------- */

const LIMITS = { firstName: 100, lastName: 100, email: 254, company: 200, interest: 60, message: 5000 };

function clean(value, max) {
  if (typeof value !== 'string') return '';
  // Strip control characters that would let a submitter forge mail headers.
  let out = "";
  for (const ch of value) {
    const code = ch.charCodeAt(0);
    out += code < 32 || code === 127 ? " " : ch;
  }
  return out.trim().slice(0, max);
}

function validEmail(v) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
}

function esc(v) {
  return v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// Cheap per-IP throttle so a script can't flood the inbox.
const RATE_LIMIT = { max: 5, windowMs: 60 * 60 * 1000 };

async function rateLimited(ip) {
  if (!ip) return false;
  const ref = db.collection('rateLimits').doc(ip.replace(/[^a-zA-Z0-9.:_-]/g, '_'));
  const cutoff = Timestamp.fromMillis(Date.now() - RATE_LIMIT.windowMs);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const hits = (snap.exists ? snap.data().hits || [] : []).filter((t) => t.toMillis() > cutoff.toMillis());
    if (hits.length >= RATE_LIMIT.max) return true;
    hits.push(Timestamp.now());
    tx.set(ref, { hits, updatedAt: FieldValue.serverTimestamp() });
    return false;
  });
}

/* ---------- function ---------- */

export const submitContact = onRequest(
  {
    region: 'us-central1',
    secrets: [GMAIL_USER, GMAIL_APP_PASSWORD],
    cors: true,
    maxInstances: 10,
    memory: '256MiB',
  },
  async (req, res) => {
    if (req.method === 'OPTIONS') return res.status(204).send('');
    if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method not allowed' });

    const body = req.body || {};

    // Honeypot: real users never fill this hidden field.
    if (clean(body.website, 100)) return res.status(200).json({ ok: true });

    const data = {
      firstName: clean(body.firstName, LIMITS.firstName),
      lastName: clean(body.lastName, LIMITS.lastName),
      email: clean(body.email, LIMITS.email),
      company: clean(body.company, LIMITS.company),
      interest: clean(body.interest, LIMITS.interest),
      message: clean(body.message, LIMITS.message),
    };

    const missing = [];
    if (!data.firstName) missing.push('firstName');
    if (!data.lastName) missing.push('lastName');
    if (!validEmail(data.email)) missing.push('email');
    if (!data.message) missing.push('message');
    if (missing.length) return res.status(400).json({ ok: false, error: 'Invalid submission', fields: missing });

    const ip = (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.ip || '';
    if (await rateLimited(ip)) {
      return res.status(429).json({ ok: false, error: 'Too many submissions. Please try again later.' });
    }

    // Persist first, so an email failure never loses the lead.
    const doc = await db.collection('contacts').add({
      ...data,
      ip,
      userAgent: clean(req.headers['user-agent'], 400),
      createdAt: FieldValue.serverTimestamp(),
      emailed: false,
    });

    const name = `${data.firstName} ${data.lastName}`;
    const rows = [
      ['Name', name],
      ['Email', data.email],
      ['Company', data.company || '—'],
      ['Area of interest', data.interest || '—'],
    ];

    const html = `
      <div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;max-width:600px;color:#111">
        <h2 style="margin:0 0 4px;font-size:18px">New enquiry from ideation.design</h2>
        <p style="margin:0 0 20px;color:#666;font-size:13px">Submitted via the website contact form</p>
        <table style="border-collapse:collapse;width:100%;font-size:14px">
          ${rows
            .map(
              ([k, v]) =>
                `<tr><td style="padding:8px 12px 8px 0;color:#666;white-space:nowrap;vertical-align:top;border-bottom:1px solid #eee">${esc(
                  k
                )}</td><td style="padding:8px 0;border-bottom:1px solid #eee">${esc(v)}</td></tr>`
            )
            .join('')}
        </table>
        <p style="margin:20px 0 6px;color:#666;font-size:14px">Message</p>
        <div style="white-space:pre-wrap;background:#f7f7f7;padding:14px;border-radius:6px;font-size:14px;line-height:1.5">${esc(
          data.message
        )}</div>
        <p style="margin-top:20px;font-size:12px;color:#999">Reply directly to this email to reach ${esc(
          data.firstName
        )}. Record: ${doc.id}</p>
      </div>`;

    const text = [...rows.map(([k, v]) => `${k}: ${v}`), '', 'Message:', data.message].join('\n');

    try {
      const transporter = nodemailer.createTransport({
        service: 'gmail',
        auth: { user: GMAIL_USER.value(), pass: GMAIL_APP_PASSWORD.value() },
      });

      await transporter.sendMail({
        from: `"Ideation Website" <${GMAIL_USER.value()}>`,
        to: NOTIFY_TO,
        replyTo: `"${name}" <${data.email}>`,
        subject: `New enquiry — ${name}${data.company ? ` (${data.company})` : ''}`,
        text,
        html,
      });

      await doc.update({ emailed: true, emailedAt: FieldValue.serverTimestamp() });
    } catch (err) {
      console.error('Failed to send notification email', err);
      await doc.update({ emailed: false, emailError: String(err && err.message ? err.message : err) });
      // The submission is safely stored, so still report success to the visitor.
    }

    return res.status(200).json({ ok: true, id: doc.id });
  }
);
