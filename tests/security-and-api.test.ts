import { describe, it, expect, vi, beforeEach } from 'vitest';
import { escapeHtml, sanitizeHeader } from '../src/lib/server/email';
import { renderPortableText } from '../src/lib/portableText';
import { getEmbedUrl } from '../src/lib/utils';
import {
  getRecipesPagePath,
  getRecipesTotalPages,
  parsePositivePageParam,
} from '../src/lib/recipesPagination';
import { POST as submitContact } from '../src/pages/api/contact/submit';
import { POST as submitRum } from '../src/pages/api/rum/web-vitals';
import newsletterHandler from '../netlify/functions/newsletter';

describe('Email security helpers', () => {
  it('escapes HTML special characters against XSS', () => {
    expect(escapeHtml('<script>alert("xss")</script> & \'test\'')).toBe(
      '&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt; &amp; &#39;test&#39;'
    );
  });

  it('strips CR/LF characters against header injection', () => {
    expect(sanitizeHeader('Hello\r\nBcc: evil@test.com\nX-Foo: bar')).toBe(
      'Hello Bcc: evil@test.com X-Foo: bar'
    );
  });
});

describe('PortableText renderer', () => {
  it('escapes raw HTML in spans and blocks javascript: links', () => {
    const html = renderPortableText([
      {
        _type: 'block',
        style: 'normal',
        children: [
          { _type: 'span', text: '<b>safe</b> ', marks: [] },
          { _type: 'span', text: 'evil link', marks: ['lnk1'] },
        ],
        markDefs: [{ _key: 'lnk1', _type: 'link', href: 'javascript:alert(1)' }],
      },
    ]);
    expect(html).toContain('&lt;b&gt;safe&lt;/b&gt;');
    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('<a ');
  });

  it('uses list-decimal when switching from ul to ol', () => {
    const html = renderPortableText([
      {
        _type: 'block',
        listItem: 'bullet',
        children: [{ _type: 'span', text: 'Item A', marks: [] }],
      },
      {
        _type: 'block',
        listItem: 'number',
        children: [{ _type: 'span', text: 'Step 1', marks: [] }],
      },
    ]);
    expect(html).toContain('<ul class="list-disc');
    expect(html).toContain('</ul><ol class="list-decimal');
  });
});

describe('Media & Pagination helpers', () => {
  it('converts YouTube and Vimeo URLs into embed URLs', () => {
    expect(getEmbedUrl('https://youtu.be/dQw4w9WgXcQ')).toBe(
      'https://www.youtube.com/embed/dQw4w9WgXcQ'
    );
    expect(getEmbedUrl('https://vimeo.com/123456789')).toBe(
      'https://player.vimeo.com/video/123456789'
    );
  });

  it('computes recipe pagination safely', () => {
    expect(getRecipesTotalPages(84, 12)).toBe(7);
    expect(getRecipesPagePath(1)).toBe('/recettes/');
    expect(getRecipesPagePath(3)).toBe('/recettes/page/3/');
    expect(parsePositivePageParam('2')).toBe(2);
    expect(parsePositivePageParam('0')).toBeNull();
    expect(parsePositivePageParam('abc')).toBeNull();
  });
});

describe('API validation & honeypot guards', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('accepts honeypot silently on /api/contact/submit', async () => {
    const req = new Request('https://murielcruysmans.com/api/contact/submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-nf-client-connection-ip': '10.0.0.1' },
      body: JSON.stringify({ name: 'Bot', email: 'bot@test.com', need: 'autre', website: 'spam' }),
    });
    const res = await submitContact({ request: req });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
  });

  it('rejects removed premium need on /api/contact/submit', async () => {
    const req = new Request('https://murielcruysmans.com/api/contact/submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-nf-client-connection-ip': '10.0.0.2' },
      body: JSON.stringify({ name: 'Alice', email: 'alice@example.com', need: 'premium' }),
    });
    const res = await submitContact({ request: req });
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.code).toBe('VALIDATION_ERROR');
    expect(data.errors.need).toBeDefined();
  });

  it('rejects invalid metric and oversized payload on /api/rum/web-vitals', async () => {
    const invalidReq = new Request('https://murielcruysmans.com/api/rum/web-vitals', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-nf-client-connection-ip': '10.0.0.3' },
      body: JSON.stringify({ name: 'UNKNOWN', value: 100 }),
    });
    const invalidRes = await submitRum({ request: invalidReq } as Parameters<typeof submitRum>[0]);
    expect(invalidRes.status).toBe(400);

    const hugeReq = new Request('https://murielcruysmans.com/api/rum/web-vitals', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-nf-client-connection-ip': '10.0.0.4' },
      body: 'x'.repeat(20_000),
    });
    const hugeRes = await submitRum({ request: hugeReq } as Parameters<typeof submitRum>[0]);
    expect(hugeRes.status).toBe(400);
  });

  it('rejects non-POST methods on newsletter function', async () => {
    const req = new Request('https://murielcruysmans.com/.netlify/functions/newsletter', {
      method: 'GET',
    });
    const res = await newsletterHandler(req);
    expect(res.status).toBe(405);
  });
});
