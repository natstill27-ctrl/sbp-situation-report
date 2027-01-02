import { describe, expect, it, vi } from 'vitest';
import {
  decodeGoogleNewsUrl,
  decodeLegacyGoogleNewsArticleId,
  enrichItemsWithImages,
  extractArticleMetaImage,
  fetchArticleImageUrl,
  isGoogleNewsUrl,
  sanitizeArticleImageUrl,
} from '../newsImageResolver.mjs';

function makeResponse(body, { ok = true, status = 200, url = '', headers = {} } = {}) {
  const map = new Map(
    Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v)])
  );
  return {
    ok,
    status,
    url,
    headers: {
      get: (name) => map.get(String(name).toLowerCase()) ?? null,
    },
    text: async () => body,
  };
}

describe('newsImageResolver', () => {
  it('detects Google News redirect URLs and rejects publisher or invalid URLs', () => {
    expect(isGoogleNewsUrl('https://news.google.com/rss/articles/CBMiAbc123?oc=5')).toBe(true);
    expect(isGoogleNewsUrl('https://news.google.com/articles/CBMiAbc123')).toBe(true);
    expect(isGoogleNewsUrl('https://news.google.com/read/CBMiAbc123')).toBe(true);
    expect(isGoogleNewsUrl('https://news.example.org/story/123')).toBe(false);
    expect(isGoogleNewsUrl('https://news.google.com/topics/CAAq')).toBe(false);
    expect(isGoogleNewsUrl('not-a-valid-url')).toBe(false);
  });

  it('sanitizes article image URLs and filters insecure, Google News, and placeholder images', () => {
    expect(
      sanitizeArticleImageUrl('https://cdn.example.org/photos/story-1.jpg?w=1200&amp;q=80')
    ).toBe('https://cdn.example.org/photos/story-1.jpg?w=1200&q=80');
    expect(
      sanitizeArticleImageUrl('/uploads/2026/12/photo.webp', 'https://news.example.org/article/1')
    ).toBe('https://news.example.org/uploads/2026/12/photo.webp');

    const rejected = [
      'http://cdn.example.org/photo.jpg',
      'javascript:alert(1)',
      'data:image/png;base64,AAAA',
      'https://cdn.example.org/assets/icon.svg',
      'https://cdn.example.org/favicon.ico',
      'https://cdn.example.org/static/site-logo.png',
      'https://cdn.example.org/static/logo.png',
      'https://cdn.example.org/img/default-og.jpg',
      'https://cdn.example.org/img/og_default.jpg',
      'https://cdn.example.org/img/placeholder.webp',
      'https://cdn.example.org/share/share-light.jpg',
      'https://news.google.com/images/brand.png',
      'https://lh3.googleusercontent.com/proxy/abc123',
    ];

    for (const url of rejected) {
      expect(sanitizeArticleImageUrl(url)).toBe('');
    }
  });

  it('extracts meta images across attribute orders, deep HTML, and fallbacks', () => {
    const ogHtml = `
      <html><head>
        <meta data-rh="true" content="https://cdn.example.org/a.jpg" property="og:image" />
      </head></html>
    `;
    expect(extractArticleMetaImage(ogHtml, 'https://news.example.org/a')).toBe(
      'https://cdn.example.org/a.jpg'
    );

    const secureOgHtml = `
      <html><head>
        <meta property="og:image:secure_url" content="https://cdn.example.org/secure.webp" />
        <meta name="twitter:image" content="https://cdn.example.org/tw.jpg" />
      </head></html>
    `;
    expect(extractArticleMetaImage(secureOgHtml, 'https://news.example.org/b')).toBe(
      'https://cdn.example.org/secure.webp'
    );

    const fallbackToTwitterHtml = `
      <html><head>
        <meta property="og:image" content="https://cdn.example.org/assets/default-og.png" />
        <meta name="twitter:image:src" content="https://cdn.example.org/real-photo.jpg" />
      </head></html>
    `;
    expect(extractArticleMetaImage(fallbackToTwitterHtml, 'https://news.example.org/c')).toBe(
      'https://cdn.example.org/real-photo.jpg'
    );

    const linkImageSrcHtml = `
      <html><head>
        <link rel="image_src" href="/images/feature.jpeg" />
      </head></html>
    `;
    expect(extractArticleMetaImage(linkImageSrcHtml, 'https://news.example.org/d')).toBe(
      'https://news.example.org/images/feature.jpeg'
    );

    // Ensure full HTML scanning beyond 200KB (e.g. large SSR payloads)
    const padding = 'x'.repeat(220_000);
    const deepHtml = `<html><head>${padding}<meta property="og:image" content="https://cdn.example.org/deep.jpg"/></head></html>`;
    expect(extractArticleMetaImage(deepHtml, 'https://news.example.org/deep')).toBe(
      'https://cdn.example.org/deep.jpg'
    );
  });

  it('decodes legacy base64 Google News article IDs and ignores AU_yqL tokens', () => {
    const legacyPayload = Buffer.from('\x08\x13\x22https://news.example.org/story/123\x00', 'latin1')
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    expect(decodeLegacyGoogleNewsArticleId(legacyPayload)).toBe(
      'https://news.example.org/story/123'
    );

    const modernPayload = Buffer.from('AU_yqL_mock_token_payload', 'latin1')
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    expect(decodeLegacyGoogleNewsArticleId(modernPayload)).toBeNull();
  });

  it('decodes Google News via two-step batchexecute and enriches items gracefully', async () => {
    const modernId = Buffer.from('AU_yqL_synthetic_token', 'latin1')
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');

    const mockFetch = vi.fn(async (url) => {
      const target = String(url);
      if (target === `https://news.google.com/rss/articles/${modernId}`) {
        return makeResponse(
          '<div data-n-a-sg="sig-123" data-n-a-ts="1798000000"></div>',
          { url: target, headers: { 'content-type': 'text/html; charset=utf-8' } }
        );
      }
      if (target === 'https://news.google.com/_/DotsSplashUi/data/batchexecute') {
        const inner = JSON.stringify(['garturlres', 'https://news.example.org/articles/42']);
        const line = JSON.stringify([['wrb.fr', 'Fbv4je', inner]]);
        return makeResponse(`)]}'\n\n${line}\n`, {
          url: target,
          headers: { 'content-type': 'text/plain; charset=utf-8' },
        });
      }
      if (target === 'https://news.example.org/articles/42') {
        return makeResponse(
          '<meta property="og:image" content="https://cdn.example.org/story-42.jpg" />',
          { url: target, headers: { 'content-type': 'text/html; charset=utf-8' } }
        );
      }
      if (target === 'https://publisher.example.org/direct-99') {
        return makeResponse(
          '<meta name="twitter:image" content="https://cdn.example.org/direct-99.webp" />',
          { url: target, headers: { 'content-type': 'text/html' } }
        );
      }
      if (target === 'https://blocked.example.org/story-403') {
        return makeResponse('Forbidden', {
          ok: false,
          status: 403,
          url: target,
          headers: { 'content-type': 'text/html' },
        });
      }
      throw new Error(`Unexpected fetch: ${target}`);
    });

    const decoded = await decodeGoogleNewsUrl(
      `https://news.google.com/rss/articles/${modernId}?oc=5`,
      mockFetch
    );
    expect(decoded).toBe('https://news.example.org/articles/42');

    const items = [
      {
        id: 'SYN-1',
        title: 'Synthetic Google News item',
        link: `https://news.google.com/rss/articles/${modernId}?oc=5`,
      },
      {
        id: 'SYN-2',
        title: 'Synthetic direct publisher item',
        link: 'https://publisher.example.org/direct-99',
      },
      {
        id: 'SYN-3',
        title: 'Synthetic already has image',
        link: 'https://should-not-fetch.example.org/skip',
        imageUrl: 'https://cdn.example.org/existing.jpg',
      },
      {
        id: 'SYN-4',
        title: 'Synthetic blocked publisher',
        link: 'https://blocked.example.org/story-403',
      },
    ];

    const stats = await enrichItemsWithImages(items, {
      concurrency: 2,
      maxItems: 10,
      maxGnewsDecodes: 10,
      gnewsDelayMs: 0,
      budgetMs: 10_000,
      fetchImpl: mockFetch,
    });

    expect(stats).toEqual({
      attempted: 3,
      resolvedUrls: 1,
      imagesFound: 2,
      skippedBudget: 0,
      rateLimited: false,
    });
    expect(items[0].link).toBe('https://news.example.org/articles/42');
    expect(items[0].imageUrl).toBe('https://cdn.example.org/story-42.jpg');
    expect(items[1].imageUrl).toBe('https://cdn.example.org/direct-99.webp');
    expect(items[2].imageUrl).toBe('https://cdn.example.org/existing.jpg');
    expect(items[3].imageUrl).toBeUndefined();
    expect(mockFetch).not.toHaveBeenCalledWith(
      'https://should-not-fetch.example.org/skip',
      expect.anything()
    );
  });

  it('stops Google News decoding on first HTTP 429 while still enriching direct URLs', async () => {
    const makeModernId = (tag) =>
      Buffer.from(`AU_yqL_${tag}`, 'latin1')
        .toString('base64')
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '');

    const id1 = makeModernId('rate_1');
    const id2 = makeModernId('rate_2');
    const id3 = makeModernId('rate_3');

    const requestedGnews = [];
    const mockFetch = vi.fn(async (url) => {
      const target = String(url);
      if (target.startsWith('https://news.google.com/rss/articles/')) {
        requestedGnews.push(target);
        return makeResponse('Too Many Requests', {
          ok: false,
          status: 429,
          url: target,
          headers: { 'content-type': 'text/html' },
        });
      }
      if (target === 'https://direct.example.org/story-ok') {
        return makeResponse(
          '<meta property="og:image" content="https://cdn.example.org/direct-ok.jpg" />',
          { url: target, headers: { 'content-type': 'text/html; charset=utf-8' } }
        );
      }
      throw new Error(`Unexpected fetch: ${target}`);
    });

    const items = [
      { id: 'G-1', title: 'G1', link: `https://news.google.com/rss/articles/${id1}?oc=5` },
      { id: 'G-2', title: 'G2', link: `https://news.google.com/rss/articles/${id2}?oc=5` },
      { id: 'G-3', title: 'G3', link: `https://news.google.com/rss/articles/${id3}?oc=5` },
      { id: 'D-1', title: 'D1', link: 'https://direct.example.org/story-ok' },
    ];

    const stats = await enrichItemsWithImages(items, {
      concurrency: 2,
      maxItems: 10,
      maxGnewsDecodes: 10,
      gnewsDelayMs: 0,
      budgetMs: 10_000,
      fetchImpl: mockFetch,
    });

    expect(stats).toEqual({
      attempted: 2,
      resolvedUrls: 0,
      imagesFound: 1,
      skippedBudget: 0,
      rateLimited: true,
    });
    expect(requestedGnews).toEqual([`https://news.google.com/rss/articles/${id1}`]);
    expect(items[0].imageUrl).toBeUndefined();
    expect(items[1].imageUrl).toBeUndefined();
    expect(items[2].imageUrl).toBeUndefined();
    expect(items[3].imageUrl).toBe('https://cdn.example.org/direct-ok.jpg');
  });

  it('retries fetchArticleImageUrl once on transient 5xx or timeout and extracts CMS img fallback', async () => {
    let calls503 = 0;
    const mock503Fetch = vi.fn(async (url) => {
      calls503++;
      if (calls503 === 1) {
        return makeResponse('Service Unavailable', {
          ok: false,
          status: 503,
          url: String(url),
          headers: { 'content-type': 'text/html' },
        });
      }
      return makeResponse(
        '<meta property="og:image" content="https://cdn.example.org/recovered.jpg" />',
        { url: String(url), headers: { 'content-type': 'text/html; charset=utf-8' } }
      );
    });
    expect(
      await fetchArticleImageUrl('https://news.example.org/retry-503', mock503Fetch, {
        retries: 1,
        retryDelayMs: 0,
      })
    ).toBe('https://cdn.example.org/recovered.jpg');
    expect(calls503).toBe(2);

    let callsErr = 0;
    const mockErrFetch = vi.fn(async (url) => {
      callsErr++;
      if (callsErr === 1) throw new Error('Simulated timeout');
      return makeResponse(
        '<img src="/web-upload/202701/logo.png" /><img src="/web-upload/202701/event-photo.jpg" />',
        { url: String(url), headers: { 'content-type': 'text/html' } }
      );
    });
    expect(
      await fetchArticleImageUrl('https://agency.example.org/cms-page', mockErrFetch, {
        retries: 1,
        retryDelayMs: 0,
      })
    ).toBe('https://agency.example.org/web-upload/202701/event-photo.jpg');
    expect(callsErr).toBe(2);

    // 403 should fail immediately without retrying
    const mock403Fetch = vi.fn(async (url) =>
      makeResponse('Forbidden', {
        ok: false,
        status: 403,
        url: String(url),
        headers: { 'content-type': 'text/html' },
      })
    );
    expect(
      await fetchArticleImageUrl('https://blocked.example.org/403', mock403Fetch, {
        retries: 1,
        retryDelayMs: 0,
      })
    ).toBe('');
    expect(mock403Fetch).toHaveBeenCalledTimes(1);
  });
});
