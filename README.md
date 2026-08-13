# Ideation Inc — Website

A single-file, interactive marketing site for **Ideation Inc**, a Toronto-based product design and strategy consultancy that transforms complexity into clarity for enterprise organizations.

## Overview

The entire site lives in one self-contained file — `index.html` — with all CSS and JavaScript inlined and all imagery embedded, so it runs anywhere with no build step, dependencies, or network access.

## Pages

Client-side (hash) routing serves seven pages behind a sticky header:

- **Home** — hero, auto-scrolling client logo carousel, case-study cards, and core capabilities
- **What We Do** — capability overview
- **Our Approach** — methodology with a 5-phase process carousel
- **Industries** — domain-expertise grid
- **AI Experience Design** — enterprise AI applications and design approach
- **About Ideation** — the Ideation ethos
- **Contact** — inquiry form with inline validation

## Features

- Fully responsive, mobile-first layout with a hamburger menu
- Accessible by design: skip link, semantic landmarks, `aria-current` navigation, focus management on route change, keyboard-operable carousel, form error associations, and a `prefers-reduced-motion` fallback
- Auto-scrolling greyscale client logo carousel (pauses on hover)
- Interactive 5-phase process carousel with prev/next controls
- Contact form with client-side validation and a success state

## Layout

```
public/index.html   the entire site
functions/index.js  submitContact — stores the enquiry and emails a notification
firebase.json       hosting config; rewrites /api/contact to the function
firestore.rules     locked down; only the function (Admin SDK) touches data
```

## Contact form

Submissions POST to `/api/contact`, which Firebase Hosting rewrites to the
`submitContact` Cloud Function. The function validates the payload, writes it to
the `contacts` Firestore collection, then emails a notification to
**ali@ideation.design** via Gmail SMTP (nodemailer). The reply-to is set to the
submitter, so replying to the notification reaches them directly.

The enquiry is stored *before* the email is attempted, so a mail failure never
loses a lead — such records land in Firestore with `emailed: false` and an
`emailError` field.

Protections: a hidden honeypot field, per-IP rate limiting (5 per hour), length
caps, and control-character stripping on every field.

### Credentials

Gmail credentials live in Secret Manager, not in this repo:

```bash
firebase functions:secrets:set GMAIL_USER          # the sending Gmail address
firebase functions:secrets:set GMAIL_APP_PASSWORD  # 16-char Google App Password
```

## Running it

```bash
firebase emulators:start    # local hosting + functions
```

Or open `public/index.html` directly for a static preview (the form will not send).

## Deploying

```bash
firebase deploy
```

Publishes to Firebase Hosting on project `ideation-inc-bceb9`.

## Tech

Plain HTML, CSS, and vanilla JavaScript. Type is set in Playfair Display (headings) and Inter (body).
