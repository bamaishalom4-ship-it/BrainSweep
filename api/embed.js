import fs from 'node:fs';
import path from 'node:path';
import { getSql } from './_db.js';
import {
  isValidPubKey,
  buildFrameAncestorsDirective,
  replaceFrameAncestors,
} from './_licensing.js';

const BASE_CSP =
  "default-src 'self'; script-src 'self' https://cloud.umami.is https://plausible.io; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self' data:; connect-src 'self' https://script.google.com https://script.googleusercontent.com https://cloud.umami.is https://api-gateway.umami.dev https://plausible.io; frame-src 'self'; frame-ancestors 'self';";

let cachedHtml = null;

function readIndexHtml() {
  if (cachedHtml) return cachedHtml;
  const candidates = [
    path.join(process.cwd(), 'dist', 'index.html'),
    path.join(process.cwd(), 'index.html'),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      cachedHtml = fs.readFileSync(p, 'utf8');
      return cachedHtml;
    }
  }
  throw new Error('index.html not found');
}

export default async function handler(req, res) {
  const legacyAllowed = String(process.env.LEGACY_NO_KEY_ALLOWED || '').toLowerCase() === 'true';
  const pubRaw = req.query && typeof req.query.pub === 'string' ? req.query.pub.trim() : '';

  let frameDirective = legacyAllowed ? 'frame-ancestors *' : "frame-ancestors 'self'";

  if (pubRaw) {
    if (isValidPubKey(pubRaw)) {
      try {
        const sql = getSql();
        const pubs = await sql`
          select id, status, allow_localhost
          from publishers
          where pub_key = ${pubRaw}
          limit 1
        `;
        if (pubs.length > 0 && pubs[0].status === 'active') {
          const domRows = await sql`
            select domain
            from publisher_domains
            where publisher_id = ${pubs[0].id}
          `;
          const domains = domRows.map((r) => r.domain);
          frameDirective = buildFrameAncestorsDirective(domains, {
            allowLocalhost: Boolean(pubs[0].allow_localhost),
          });
        } else {
          frameDirective = legacyAllowed ? 'frame-ancestors *' : "frame-ancestors 'self'";
        }
      } catch {
        frameDirective = "frame-ancestors 'self'";
      }
    } else {
      frameDirective = legacyAllowed ? 'frame-ancestors *' : "frame-ancestors 'self'";
    }
  }

  const html = readIndexHtml();
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Content-Security-Policy', replaceFrameAncestors(BASE_CSP, frameDirective));
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Cache-Control', 'public, s-maxage=60');
  res.status(200).send(html);
}
