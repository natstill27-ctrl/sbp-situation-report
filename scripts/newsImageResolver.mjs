const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const ACCEPT_LANGUAGE = 'th-TH,th;q=0.9,en;q=0.8';
const FETCH_TIMEOUT_MS = 7000;
const ARTICLE_FETCH_TIMEOUT_MS = 11_000;
const MAX_HTML_BYTES = 4_000_000;

const BLOCKED_IMAGE_HOSTS = ['news.google.com', 'lh3.googleusercontent.com'];

const NON_ARTICLE_IMAGE_EXT_RE = /\.(?:svg|ico)(?:$|\?)/i;

const PLACEHOLDER_IMAGE_TOKEN_RE =
  /(?:^|[/._-])(favicon|apple-touch-icon|site-logo|logo|default[-_]?og|og[-_]?default|no[-_]?image|placeholder|blank|spacer|pixel|1x1|avatar|share-light|share-dark|default-share)(?:[/._-]|$)/i;

const GOOGLE_NEWS_PATH_RE = /^\/(?:rss\/)?(?:articles|read)\/([^/]+)/i;

function isBlockedImageHost(hostname) {
  const lower = String(hostname || '').toLowerCase();
  return BLOCKED_IMAGE_HOSTS.some((blocked) => lower === blocked || lower.endsWith(`.${blocked}`));
}

function isGoogleNewsHost(hostname) {
  const lower = String(hostname || '').toLowerCase();
  return lower === 'news.google.com' || lower.endsWith('.news.google.com');
}

function parseAttributes(tag) {
  const attrs = {};
  const attrRe = /([a-zA-Z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let match;
  while ((match = attrRe.exec(tag)) !== null) {
    attrs[match[1].toLowerCase()] = match[2] ?? match[3] ?? '';
  }
  return attrs;
}

export function isGoogleNewsUrl(rawUrl) {
  const clean = String(rawUrl || '').trim();
  if (!clean) return false;
  try {
    const parsed = new URL(clean);
    return parsed.hostname.toLowerCase() === 'news.google.com' && GOOGLE_NEWS_PATH_RE.test(parsed.pathname);
  } catch {
    return false;
  }
}

export function sanitizeArticleImageUrl(rawUrl, baseUrl) {
  const clean = String(rawUrl || '')
    .replace(/&amp;/g, '&')
    .trim();
  if (!clean) return '';

  let parsed;
  try {
    parsed = baseUrl ? new URL(clean, baseUrl) : new URL(clean);
  } catch {
    return '';
  }

  if (parsed.protocol !== 'https:') return '';
  if (isBlockedImageHost(parsed.hostname)) return '';
  if (NON_ARTICLE_IMAGE_EXT_RE.test(parsed.pathname)) return '';
  if (PLACEHOLDER_IMAGE_TOKEN_RE.test(parsed.pathname)) return '';

  return parsed.href;
}

export function extractArticleMetaImage(html, pageUrl) {
  const source = String(html || '');
  if (!source) return '';

  const ogCandidates = [];
  const twitterCandidates = [];
  const linkCandidates = [];

  const metaTagRe = /<meta\b[^>]*>/gi;
  let match;
  while ((match = metaTagRe.exec(source)) !== null) {
    const attrs = parseAttributes(match[0]);
    const key = (attrs.property || attrs.name || '').trim().toLowerCase();
    const content = attrs.content || '';
    if (!key || !content) continue;

    if (key === 'og:image:secure_url' || key === 'og:image') {
      ogCandidates.push(content);
    } else if (key === 'twitter:image' || key === 'twitter:image:src') {
      twitterCandidates.push(content);
    }
  }

  const linkTagRe = /<link\b[^>]*>/gi;
  while ((match = linkTagRe.exec(source)) !== null) {
    const attrs = parseAttributes(match[0]);
    const rel = (attrs.rel || '').trim().toLowerCase();
    const href = attrs.href || '';
    if (rel === 'image_src' && href) {
      linkCandidates.push(href);
    }
  }

  const imgTagRe = /<img\b[^>]*>/gi;
  const cmsImageCandidates = [];
  while ((match = imgTagRe.exec(source)) !== null) {
    const attrs = parseAttributes(match[0]);
    const src = attrs.src || attrs['data-src'] || '';
    if (!src) continue;
    if (/\/(?:web-upload|wp-content\/uploads)\//i.test(src)) {
      cmsImageCandidates.push(src);
    }
  }

  for (const candidate of [
    ...ogCandidates,
    ...twitterCandidates,
    ...linkCandidates,
    ...cmsImageCandidates,
  ]) {
    const sanitized = sanitizeArticleImageUrl(candidate, pageUrl);
    if (sanitized) return sanitized;
  }

  return '';
}

export function decodeLegacyGoogleNewsArticleId(articleId) {
  const clean = String(articleId || '').trim();
  if (!clean) return null;
  try {
    let b64 = clean.replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4) b64 += '=';
    const decoded = Buffer.from(b64, 'base64').toString('latin1');
    if (decoded.includes('AU_yqL')) return null;

    const urlMatch = decoded.match(/https?:\/\/[^\s\x00-\x1f"'<>]+/);
    if (!urlMatch) return null;

    const candidate = new URL(urlMatch[0]);
    if (isGoogleNewsHost(candidate.hostname)) return null;
    if (candidate.protocol !== 'https:' && candidate.protocol !== 'http:') return null;
    return candidate.href;
  } catch {
    return null;
  }
}

async function decodeGoogleNewsUrlWithStatus(sourceUrl, fetchImpl = fetch) {
  let articleId = '';
  try {
    const parsed = new URL(String(sourceUrl || '').trim());
    if (!isGoogleNewsHost(parsed.hostname)) return { url: null, rateLimited: false };
    const match = parsed.pathname.match(GOOGLE_NEWS_PATH_RE);
    if (!match || !match[1]) return { url: null, rateLimited: false };
    articleId = match[1];
  } catch {
    return { url: null, rateLimited: false };
  }

  const legacy = decodeLegacyGoogleNewsArticleId(articleId);
  if (legacy) return { url: legacy, rateLimited: false };

  try {
    const pageRes = await fetchImpl(`https://news.google.com/rss/articles/${articleId}`, {
      headers: {
        'User-Agent': BROWSER_USER_AGENT,
        'Accept-Language': ACCEPT_LANGUAGE,
      },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (pageRes.status === 429) return { url: null, rateLimited: true };
    if (!pageRes.ok) return { url: null, rateLimited: false };

    const html = await pageRes.text();
    const sgMatch = html.match(/data-n-a-sg="([^"]+)"/);
    const tsMatch = html.match(/data-n-a-ts="([^"]+)"/);
    if (!sgMatch || !tsMatch) return { url: null, rateLimited: false };

    const payload = [
      'Fbv4je',
      JSON.stringify([
        'garturlreq',
        [
          ['X', 'X', ['X', 'X'], null, null, 1, 1, 'TH:th', null, 1, null, null, null, null, null, 0, 1],
          'X',
          'X',
          1,
          [1, 1, 1],
          1,
          1,
          null,
          0,
          0,
          null,
          0,
        ],
        articleId,
        Number(tsMatch[1]),
        sgMatch[1],
      ]),
    ];

    const body = `f.req=${encodeURIComponent(JSON.stringify([[payload]]))}`;
    const batchRes = await fetchImpl('https://news.google.com/_/DotsSplashUi/data/batchexecute', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        'User-Agent': BROWSER_USER_AGENT,
        'Accept-Language': ACCEPT_LANGUAGE,
      },
      body,
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (batchRes.status === 429) return { url: null, rateLimited: true };
    if (!batchRes.ok) return { url: null, rateLimited: false };

    const batchText = await batchRes.text();
    for (const line of batchText.split('\n')) {
      if (!line.includes('garturlres')) continue;
      try {
        const outer = JSON.parse(line);
        const inner = JSON.parse(outer?.[0]?.[2]);
        if (typeof inner?.[1] === 'string' && inner[1].startsWith('http')) {
          const decodedUrl = new URL(inner[1]);
          if (isGoogleNewsHost(decodedUrl.hostname)) return { url: null, rateLimited: false };
          if (decodedUrl.protocol === 'https:' || decodedUrl.protocol === 'http:') {
            return { url: decodedUrl.href, rateLimited: false };
          }
        }
      } catch {
        // Keep scanning subsequent lines
      }
    }
  } catch {
    return { url: null, rateLimited: false };
  }

  return { url: null, rateLimited: false };
}

export async function decodeGoogleNewsUrl(sourceUrl, fetchImpl = fetch) {
  const result = await decodeGoogleNewsUrlWithStatus(sourceUrl, fetchImpl);
  return result.url;
}

export async function fetchArticleImageUrl(articleUrl, fetchImpl = fetch, options = {}) {
  const clean = String(articleUrl || '').trim();
  if (!clean) return '';

  const {
    retries = 1,
    retryDelayMs = 400,
    timeoutMs = ARTICLE_FETCH_TIMEOUT_MS,
    sleepImpl = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  } = options;

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetchImpl(clean, {
        headers: {
          'User-Agent': BROWSER_USER_AGENT,
          Accept: 'text/html,application/xhtml+xml',
          'Accept-Language': ACCEPT_LANGUAGE,
        },
        redirect: 'follow',
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) {
        if (res.status >= 500 && attempt < retries) {
          if (retryDelayMs > 0) await sleepImpl(retryDelayMs);
          continue;
        }
        return '';
      }

      const contentType = String(res.headers?.get?.('content-type') || '').toLowerCase();
      if (!contentType.includes('html')) return '';

      const rawLength = res.headers?.get?.('content-length');
      if (rawLength && Number(rawLength) > MAX_HTML_BYTES) return '';

      const html = await res.text();
      return extractArticleMetaImage(html, res.url || clean);
    } catch {
      if (attempt < retries) {
        if (retryDelayMs > 0) await sleepImpl(retryDelayMs);
        continue;
      }
      return '';
    }
  }

  return '';
}

export async function enrichItemsWithImages(items, options = {}) {
  const {
    concurrency = 5,
    maxItems = 220,
    maxGnewsDecodes = 35,
    gnewsDelayMs = 1000,
    budgetMs = 90_000,
    fetchImpl = fetch,
    sleepImpl = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  } = options;

  const directTargets = [];
  const gnewsTargets = [];
  let collected = 0;

  for (const item of items || []) {
    if (!item || item.imageUrl || !item.link) continue;
    if (isGoogleNewsUrl(item.link)) {
      if (gnewsTargets.length < maxGnewsDecodes) {
        gnewsTargets.push(item);
        collected++;
      }
    } else {
      directTargets.push(item);
      collected++;
    }
    if (collected >= maxItems) break;
  }

  const stats = {
    attempted: 0,
    resolvedUrls: 0,
    imagesFound: 0,
    skippedBudget: 0,
    rateLimited: false,
  };

  if (directTargets.length === 0 && gnewsTargets.length === 0) return stats;

  const startMs = Date.now();

  const runDirectLane = async () => {
    if (directTargets.length === 0) return;
    let nextIndex = 0;

    const worker = async () => {
      while (true) {
        const idx = nextIndex++;
        if (idx >= directTargets.length) return;

        if (Date.now() - startMs >= budgetMs) {
          stats.skippedBudget++;
          continue;
        }

        const item = directTargets[idx];
        stats.attempted++;

        try {
          const imageUrl = await fetchArticleImageUrl(item.link, fetchImpl);
          if (imageUrl) {
            item.imageUrl = imageUrl;
            stats.imagesFound++;
          }
        } catch {
          // Ignore individual network or parse failures
        }
      }
    };

    const workerCount = Math.max(1, Math.min(concurrency, directTargets.length));
    await Promise.all(Array.from({ length: workerCount }, () => worker()));
  };

  const runGnewsLane = async () => {
    for (let i = 0; i < gnewsTargets.length; i++) {
      if (Date.now() - startMs >= budgetMs) {
        stats.skippedBudget += gnewsTargets.length - i;
        break;
      }

      const item = gnewsTargets[i];
      stats.attempted++;

      try {
        const { url: decoded, rateLimited } = await decodeGoogleNewsUrlWithStatus(
          item.link,
          fetchImpl
        );
        if (rateLimited) {
          stats.rateLimited = true;
          break;
        }
        if (decoded) {
          if (decoded.startsWith('https://')) {
            item.link = decoded;
            stats.resolvedUrls++;
          }
          const imageUrl = await fetchArticleImageUrl(decoded, fetchImpl);
          if (imageUrl) {
            item.imageUrl = imageUrl;
            stats.imagesFound++;
          }
        }
      } catch {
        // Ignore individual network or parse failures
      }

      if (gnewsDelayMs > 0 && i < gnewsTargets.length - 1 && Date.now() - startMs < budgetMs) {
        await sleepImpl(gnewsDelayMs);
      }
    }
  };

  await Promise.all([runDirectLane(), runGnewsLane()]);

  return stats;
}
