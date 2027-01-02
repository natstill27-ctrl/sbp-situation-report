import { useEffect, useMemo, useState } from 'react';
import {
  AlignLeft,
  Calendar,
  Check,
  ChevronDown,
  ChevronUp,
  ClipboardCopy,
  Clock,
  ExternalLink,
  FilePlus2,
  Filter,
  Globe2,
  HelpCircle,
  Link2,
  ListChecks,
  Newspaper,
  NotebookPen,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { TARGET_PROVINCES } from '../data/geoMeta';
import type { AppSettings } from '../types/incident';
import type {
  CuratedNewsItem,
  DailyLogDraft,
  DailyNewsFeed,
  NewsCategoryId,
  NewsToIncidentDraft,
  SidebarNewsSummary,
  SourceTier,
} from '../types/news';
import { copyTextToClipboard } from '../utils/clipboard';
import {
  buildIntelBrief5W1H,
  buildNiaProseSummary,
  formatDailyOsintDigestForCopy,
  formatIntelBrief5W1HText,
  formatNiaSummaryForCopy,
  getSourceReliabilityCode,
} from '../utils/intelBrief5w1h';
import {
  NEWS_CATEGORIES,
  NEWS_CATEGORY_MAP,
  SOURCE_TIER_LABELS,
  isPublishedInBangkokDateRange,
  mapNewsCategoryToIncidentCategory,
} from '../utils/newsCurator';
import { fetchDailyNewsFeed, getVettedSourcesSummary } from '../utils/newsFeedClient';
import { sanitizeHttpUrl } from '../utils/safeHtml';
import { formatThaiDateTime, getBangkokYmd, toBangkokIso16 } from '../utils/thaiDateFormat';

interface NewsHubPageProps {
  settings: AppSettings;
  staffUnlocked?: boolean;
  requestedCategory?: 'all' | NewsCategoryId | null;
  onConsumeRequestedCategory?: () => void;
  onCategoryChange?: (category: 'all' | NewsCategoryId) => void;
  requestedProvince?: string | null;
  onConsumeRequestedProvince?: () => void;
  onProvinceChange?: (province: string) => void;
  requestedIsocOnly?: boolean | null;
  onConsumeRequestedIsocOnly?: () => void;
  onIsocOnlyChange?: (isocOnly: boolean) => void;
  onFeedSummaryChange?: (summary: SidebarNewsSummary) => void;
  onOpenUnifiedMap?: () => void;
  onOpenHelp?: () => void;
  onImportToDailyLog?: (draft: DailyLogDraft) => void;
  onImportToIncident: (draft: NewsToIncidentDraft) => void;
}

function formatRelativeAge(isoString: string, nowMs: number): string {
  const pubMs = new Date(isoString).getTime();
  if (Number.isNaN(pubMs)) return '-';
  const diffMin = Math.max(0, Math.floor((nowMs - pubMs) / 60000));
  if (diffMin < 60) return `${diffMin} นาทีที่แล้ว`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} ชม. ที่แล้ว`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay} วันที่แล้ว`;
}

function getSafeHttpsImage(url?: string): string | null {
  const safe = sanitizeHttpUrl(url);
  if (!safe || !safe.startsWith('https://')) return null;
  return safe;
}

function NewsThumbnail({
  item,
  variant = 'card',
}: {
  item: CuratedNewsItem;
  variant?: 'lead' | 'card';
}) {
  const safeImg = getSafeHttpsImage(item.imageUrl);
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [safeImg]);

  if (!safeImg || imgFailed) {
    return null;
  }

  return (
    <div className={`newsroom-thumb-wrap ${variant === 'lead' ? 'is-lead' : ''}`}>
      <img
        src={safeImg}
        alt=""
        loading={variant === 'lead' ? 'eager' : 'lazy'}
        decoding="async"
        referrerPolicy="no-referrer"
        className="newsroom-thumb-img"
        onError={() => setImgFailed(true)}
      />
      <div className="newsroom-thumb-scrim" aria-hidden="true" />
      <span className="newsroom-photo-credit">ภาพ: {item.sourceName}</span>
    </div>
  );
}

export function NewsHubPage({
  settings,
  staffUnlocked = false,
  requestedCategory,
  onConsumeRequestedCategory,
  onCategoryChange,
  requestedProvince,
  onConsumeRequestedProvince,
  onProvinceChange,
  requestedIsocOnly,
  onConsumeRequestedIsocOnly,
  onIsocOnlyChange,
  onFeedSummaryChange,
  onOpenUnifiedMap,
  onOpenHelp,
  onImportToDailyLog,
  onImportToIncident,
}: NewsHubPageProps) {
  const [feed, setFeed] = useState<DailyNewsFeed | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState('');

  const [briefView, setBriefView] = useState<'nia' | '5w1h'>('nia');
  const [copiedNewsId, setCopiedNewsId] = useState<string | null>(null);
  const [copiedLinkNewsId, setCopiedLinkNewsId] = useState<string | null>(null);
  const [copiedDigest, setCopiedDigest] = useState(false);
  const [deepLinkHandled, setDeepLinkHandled] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState<'all' | NewsCategoryId>('all');
  const [isocOnly, setIsocOnly] = useState(false);
  const [provinceFilter, setProvinceFilter] = useState('');
  const [freshnessHours, setFreshnessHours] = useState<24 | 48 | 72 | 168 | 720>(720);
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [tierFilter, setTierFilter] = useState<'' | SourceTier>('');
  const [searchQuery, setSearchQuery] = useState('');
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);
  const [showTransparency, setShowTransparency] = useState(false);
  const [visibleCount, setVisibleCount] = useState(12);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const provinces = useMemo<string[]>(() => [...TARGET_PROVINCES], []);
  const vettedSources = useMemo(() => getVettedSourcesSummary(), []);
  const hasGasUrl = Boolean((settings.gasFetchUrl || settings.gasWebhookUrl).trim());
  const todayYmd = useMemo(() => getBangkokYmd(new Date(nowMs)), [nowMs]);
  const hasDateRange = Boolean(dateFrom || dateTo);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    setVisibleCount(12);
  }, [categoryFilter, isocOnly, provinceFilter, freshnessHours, dateFrom, dateTo, tierFilter, searchQuery]);

  useEffect(() => {
    if (requestedCategory) {
      setCategoryFilter(requestedCategory);
      onConsumeRequestedCategory?.();
    }
  }, [requestedCategory, onConsumeRequestedCategory]);

  useEffect(() => {
    onCategoryChange?.(categoryFilter);
  }, [categoryFilter, onCategoryChange]);

  useEffect(() => {
    if (requestedProvince !== null && requestedProvince !== undefined) {
      setProvinceFilter(requestedProvince);
      onConsumeRequestedProvince?.();
    }
  }, [requestedProvince, onConsumeRequestedProvince]);

  useEffect(() => {
    onProvinceChange?.(provinceFilter);
  }, [provinceFilter, onProvinceChange]);

  useEffect(() => {
    onIsocOnlyChange?.(isocOnly);
  }, [isocOnly, onIsocOnlyChange]);

  const loadNews = async (opts: { preferLiveGas?: boolean; bustCache?: boolean } = {}) => {
    setLoadError('');
    const result = await fetchDailyNewsFeed(settings, opts);
    setFeed(result.feed);
    setNowMs(Date.now());
    if (result.error) {
      setLoadError(result.error);
    }
  };

  useEffect(() => {
    let active = true;
    (async () => {
      setLoading(true);
      const result = await fetchDailyNewsFeed(settings, { preferLiveGas: hasGasUrl });
      if (!active) return;
      setFeed(result.feed);
      setNowMs(Date.now());
      if (result.error) setLoadError(result.error);
      setLoading(false);
    })();
    return () => {
      active = false;
    };
  }, [hasGasUrl]);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await loadNews({ preferLiveGas: hasGasUrl, bustCache: true });
    } finally {
      setRefreshing(false);
    }
  };

  const itemsInWindow = useMemo(() => {
    if (!feed) return [];
    if (hasDateRange) {
      return feed.items.filter((item) =>
        isPublishedInBangkokDateRange(item.publishedAt, dateFrom, dateTo)
      );
    }
    const cutoff = nowMs - freshnessHours * 60 * 60 * 1000;
    return feed.items.filter((item) => {
      const t = new Date(item.publishedAt).getTime();
      return !Number.isNaN(t) && t >= cutoff;
    });
  }, [feed, hasDateRange, dateFrom, dateTo, freshnessHours, nowMs]);

  const categoryCounts = useMemo(() => {
    const counts: Record<NewsCategoryId, number> = {
      politics: 0,
      economy: 0,
      social: 0,
      narcotics: 0,
      security: 0,
      weather: 0,
      migrant: 0,
    };
    for (const item of itemsInWindow) {
      counts[item.category] = (counts[item.category] || 0) + 1;
    }
    return counts;
  }, [itemsInWindow]);

  const isocCount = useMemo(
    () =>
      itemsInWindow.filter(
        (item) => item.sourceName.includes('กอ.รมน') || item.sourceName.includes('southpeace')
      ).length,
    [itemsInWindow]
  );

  useEffect(() => {
    if (requestedIsocOnly !== null && requestedIsocOnly !== undefined) {
      setIsocOnly(requestedIsocOnly);
      if (requestedIsocOnly && !loading && isocCount === 0 && !hasDateRange && freshnessHours < 168) {
        setFreshnessHours(168);
      }
      onConsumeRequestedIsocOnly?.();
    }
  }, [requestedIsocOnly, loading, isocCount, hasDateRange, freshnessHours, onConsumeRequestedIsocOnly]);

  const feedSummary = useMemo<SidebarNewsSummary | null>(() => {
    if (!feed) return null;
    const provCounts: Record<string, number> = {};
    for (const p of provinces) {
      provCounts[p] = 0;
    }
    for (const item of itemsInWindow) {
      for (const p of item.provinces) {
        if (p in provCounts) {
          provCounts[p] += 1;
        }
      }
    }
    const windowLabel = hasDateRange
      ? 'กำหนดช่วงวันที่'
      : freshnessHours === 24
        ? 'วันนี้ (24 ชม.)'
        : freshnessHours === 168
          ? '7 วันล่าสุด'
          : freshnessHours === 720
            ? '30 วันล่าสุด'
            : `${freshnessHours} ชม. ล่าสุด`;

    return {
      totalCount: itemsInWindow.length,
      isocCount,
      generatedAt: feed.generatedAt,
      windowLabel,
      categoryCounts: { ...categoryCounts },
      provinceCounts: provCounts,
    };
  }, [feed, itemsInWindow, categoryCounts, isocCount, provinces, hasDateRange, freshnessHours]);

  useEffect(() => {
    if (feedSummary) {
      onFeedSummaryChange?.(feedSummary);
    }
  }, [feedSummary, onFeedSummaryChange]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return itemsInWindow.filter((item) => {
      if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;
      if (isocOnly && !item.sourceName.includes('กอ.รมน') && !item.sourceName.includes('southpeace')) {
        return false;
      }
      if (provinceFilter && !item.provinces.includes(provinceFilter)) return false;
      if (tierFilter && item.sourceTier !== tierFilter) return false;
      if (q) {
        const hay = `${item.title} ${item.summary} ${item.sourceName} ${item.provinces.join(' ')} ${
          item.districtHint || ''
        }`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [itemsInWindow, categoryFilter, isocOnly, provinceFilter, tierFilter, searchQuery]);

  const handleImportDailyLog = (item: CuratedNewsItem) => {
    if (!onImportToDailyLog) return;
    const matchedProvince = item.provinces.find((p) => provinces.includes(p)) || '';
    const nia = buildNiaProseSummary(item);
    const reliability = getSourceReliabilityCode(item.sourceTier);
    onImportToDailyLog({
      newsId: item.id,
      category: item.category,
      occurredAt: item.publishedAt,
      title: nia.headline,
      summary: nia.paragraph,
      province: matchedProvince,
      district: item.districtHint || '',
      sourceName: item.sourceName,
      sourceLink: item.link,
      reliabilityCode: reliability.code,
      entryOrigin: 'news',
    });
  };

  const handleImport = (item: CuratedNewsItem) => {
    const matchedProvince = item.provinces.find((p) => provinces.includes(p)) || '';
    const mappedIncidentCategory = mapNewsCategoryToIncidentCategory(item, settings.categories);
    const nia = buildNiaProseSummary(item);
    onImportToIncident({
      newsId: item.id,
      title: nia.headline,
      summary: nia.paragraph,
      link: item.link,
      sourceName: item.sourceName,
      publishedAt: item.publishedAt,
      newsCategory: item.category,
      mappedIncidentCategory,
      province: matchedProvince,
      district: item.districtHint || '',
    });
  };

  const handleCopyBrief = async (item: CuratedNewsItem) => {
    const text =
      briefView === 'nia' ? formatNiaSummaryForCopy(item) : formatIntelBrief5W1HText(item);
    const ok = await copyTextToClipboard(text);
    if (ok) {
      setCopiedNewsId(item.id);
      window.setTimeout(() => {
        setCopiedNewsId((prev) => (prev === item.id ? null : prev));
      }, 2000);
    }
  };

  const handleCopyLink = async (item: CuratedNewsItem) => {
    const deepUrl = `${window.location.origin}${window.location.pathname}?news=${encodeURIComponent(item.id)}`;
    const ok = await copyTextToClipboard(deepUrl);
    if (ok) {
      setCopiedLinkNewsId(item.id);
      window.setTimeout(() => {
        setCopiedLinkNewsId((prev) => (prev === item.id ? null : prev));
      }, 2000);
    }
  };

  const handleCopyDigest = async () => {
    if (filteredItems.length === 0) return;
    const scopeParts: string[] = [];
    scopeParts.push(provinceFilter ? `จ.${provinceFilter}` : '7 จังหวัดภาคใต้ตอนล่าง');
    if (categoryFilter !== 'all') {
      scopeParts.push(`หมวด${NEWS_CATEGORY_MAP[categoryFilter].shortLabel}`);
    }
    if (isocOnly) {
      scopeParts.push('เฉพาะ กอ.รมน.ภาค 4 สน.');
    }
    if (hasDateRange) {
      scopeParts.push(`วันที่ ${dateFrom || 'เริ่มต้น'} ถึง ${dateTo || 'ปัจจุบัน'}`);
    } else if (freshnessHours === 24) {
      scopeParts.push('วันนี้ (24 ชม.)');
    } else if (freshnessHours === 168) {
      scopeParts.push('7 วันล่าสุด');
    } else if (freshnessHours === 720) {
      scopeParts.push('30 วันล่าสุด');
    } else {
      scopeParts.push(`${freshnessHours} ชม. ล่าสุด`);
    }

    const text = formatDailyOsintDigestForCopy(filteredItems, {
      scopeLabel: scopeParts.join(' | '),
      maxItems: 15,
      portalUrl: `${window.location.origin}${window.location.pathname}`,
      nowMs,
    });
    const ok = await copyTextToClipboard(text);
    if (ok) {
      setCopiedDigest(true);
      window.setTimeout(() => setCopiedDigest(false), 2500);
    }
  };

  const generatedBkkIso = toBangkokIso16(feed?.generatedAt);
  const generatedLabel = generatedBkkIso
    ? formatThaiDateTime(generatedBkkIso, { shortMonth: true })
    : '-';
  const hasActiveFilter =
    categoryFilter !== 'all' ||
    isocOnly ||
    Boolean(provinceFilter) ||
    Boolean(tierFilter) ||
    searchQuery.trim() !== '' ||
    hasDateRange ||
    freshnessHours !== 720;

  const resetAllFilters = () => {
    setCategoryFilter('all');
    setIsocOnly(false);
    setProvinceFilter('');
    setTierFilter('');
    setSearchQuery('');
    setDateFrom('');
    setDateTo('');
    setFreshnessHours(720);
  };

  const handleSelectWindow = (hours: 24 | 48 | 72 | 168 | 720) => {
    setDateFrom('');
    setDateTo('');
    setFreshnessHours(hours);
  };

  const handleDateFromChange = (nextFrom: string) => {
    setDateFrom(nextFrom);
    if (nextFrom && dateTo && nextFrom > dateTo) {
      setDateTo(nextFrom);
    }
  };

  const handleDateToChange = (nextTo: string) => {
    setDateTo(nextTo);
    if (nextTo && dateFrom && nextTo < dateFrom) {
      setDateFrom(nextTo);
    }
  };

  const { leadItem, subLeadItems, archiveItems, latestFive } = useMemo(() => {
    if (filteredItems.length === 0) {
      return {
        leadItem: null as CuratedNewsItem | null,
        subLeadItems: [] as CuratedNewsItem[],
        archiveItems: [] as CuratedNewsItem[],
        latestFive: [] as CuratedNewsItem[],
      };
    }
    const leadCandidate =
      filteredItems.slice(0, 20).find((i) => Boolean(getSafeHttpsImage(i.imageUrl))) ||
      filteredItems[0];
    const rest = filteredItems.filter((i) => i.id !== leadCandidate.id);
    return {
      leadItem: leadCandidate,
      subLeadItems: rest.slice(0, 2),
      archiveItems: rest.slice(2),
      latestFive: filteredItems.slice(0, 5),
    };
  }, [filteredItems]);

  useEffect(() => {
    if (deepLinkHandled || !feed || feed.items.length === 0) return;
    const params = new URLSearchParams(window.location.search);
    const targetId = params.get('news')?.trim();
    if (!targetId) {
      setDeepLinkHandled(true);
      return;
    }
    const exists = feed.items.some((i) => i.id === targetId);
    if (!exists) {
      setDeepLinkHandled(true);
      return;
    }
    setCategoryFilter('all');
    setIsocOnly(false);
    setProvinceFilter('');
    setTierFilter('');
    setSearchQuery('');
    setDateFrom('');
    setDateTo('');
    setFreshnessHours(720);
    setDeepLinkHandled(true);

    const archiveIdx = archiveItems.findIndex((i) => i.id === targetId);
    if (archiveIdx >= visibleCount) {
      setVisibleCount(archiveIdx + 6);
    }
    window.setTimeout(() => {
      const el = document.getElementById(`news-card-${targetId}`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        setHighlightedId(targetId);
        window.setTimeout(() => {
          setHighlightedId((prev) => (prev === targetId ? null : prev));
        }, 2000);
      }
    }, 180);
  }, [deepLinkHandled, feed, archiveItems, visibleCount]);

  const handleJumpToCard = (id: string) => {
    const archiveIdx = archiveItems.findIndex((i) => i.id === id);
    if (archiveIdx >= visibleCount) {
      setVisibleCount(archiveIdx + 6);
    }
    window.setTimeout(() => {
      const el = document.getElementById(`news-card-${id}`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        setHighlightedId(id);
        window.setTimeout(() => {
          setHighlightedId((prev) => (prev === id ? null : prev));
        }, 1400);
      }
    }, 60);
  };

  const tickerItem = itemsInWindow[0] || null;

  const renderNewsCard = (item: CuratedNewsItem, variant: 'lead' | 'sub' | 'grid') => {
    const meta = NEWS_CATEGORY_MAP[item.category];
    const nia = buildNiaProseSummary(item);
    const brief = buildIntelBrief5W1H(item);
    const reliability = getSourceReliabilityCode(item.sourceTier);
    const safeLink = sanitizeHttpUrl(item.link);
    const friendlyTier =
      item.sourceTier === 'official-public'
        ? 'สื่อทางการ'
        : item.sourceTier === 'mainstream-credible'
          ? 'สื่อหลัก'
          : 'สื่อท้องถิ่น';
    const isHighlighted = highlightedId === item.id;
    const isLead = variant === 'lead';

    return (
      <article
        key={item.id}
        id={`news-card-${item.id}`}
        data-cat={item.category}
        className={`gov-card news-item-card newsroom-card ${isLead ? 'newsroom-lead-card' : ''} ${
          isHighlighted ? 'newsroom-card-flash' : ''
        }`}
      >
        <NewsThumbnail item={item} variant={isLead ? 'lead' : 'card'} />

        <div className="newsroom-card-body">
          <div className="news-card-meta-top">
            <div className="news-card-tags">
              <span className="news-cat-badge" data-cat={item.category}>
                {meta.label}
              </span>
              {item.provinces.map((p) => (
                <span key={p} className="news-prov-chip">
                  จ.{p}
                </span>
              ))}
            </div>
            <span className="news-age-text">{formatRelativeAge(item.publishedAt, nowMs)}</span>
          </div>

          {briefView === 'nia' ? (
            <div className="news-nia-body">
              <h3 className={`news-card-title ${isLead ? 'newsroom-lead-title' : ''}`}>
                {nia.headline}
              </h3>
              <div className="news-meta-list">
                <span className="news-meta-item">เผยแพร่เมื่อ {nia.publishedLabel}</span>
                <span className="news-meta-item">แหล่งข่าว {item.sourceName}</span>
                <span
                  className="news-meta-item news-source-tier-inline"
                  title={`แหล่งข่าวระดับ ${reliability.code}: ${reliability.label}`}
                >
                  {friendlyTier} ({reliability.code})
                </span>
              </div>
              <p className={`news-nia-prose ${variant === 'grid' ? 'newsroom-clamp-prose' : ''}`}>
                {nia.paragraph}
              </p>
            </div>
          ) : (
            <div className="news-5w1h-list" aria-label="แยกหัวข้อสรุปข่าว">
              <div className="news-meta-list">
                <span className="news-meta-item">เผยแพร่เมื่อ {nia.publishedLabel}</span>
                <span className="news-meta-item">แหล่งข่าว {item.sourceName}</span>
                <span
                  className="news-meta-item news-source-tier-inline"
                  title={`แหล่งข่าวระดับ ${reliability.code}: ${reliability.label}`}
                >
                  {friendlyTier} ({reliability.code})
                </span>
              </div>
              <div className="news-5w1h-row">
                <span className="news-5w1h-tag tag-what">เรื่องหลัก</span>
                <span className="news-5w1h-text strong">{brief.what}</span>
              </div>
              <div className="news-5w1h-row">
                <span className="news-5w1h-tag tag-who">ผู้เกี่ยวข้อง</span>
                <span className="news-5w1h-text">{brief.who}</span>
              </div>
              <div className="news-5w1h-row">
                <span className="news-5w1h-tag tag-where">พื้นที่/เวลา</span>
                <span className="news-5w1h-text">{brief.whereWhen}</span>
              </div>
              <div className="news-5w1h-row">
                <span className="news-5w1h-tag tag-why">รายละเอียด</span>
                <span className="news-5w1h-text">{brief.whyHow}</span>
              </div>
              <div className="news-5w1h-row row-assess">
                <span className="news-5w1h-tag tag-assess">ข้อควรติดตาม</span>
                <span className="news-5w1h-text">{brief.assessment}</span>
              </div>
            </div>
          )}

          <div className="news-card-footer">
            <div className="news-footer-group">
              {safeLink && (
                <a
                  href={safeLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-sm btn-outline"
                >
                  <ExternalLink size={14} aria-hidden="true" />
                  <span>อ่านข่าวเต็ม</span>
                </a>
              )}
              <button
                type="button"
                className={`btn btn-sm btn-outline ${copiedNewsId === item.id ? 'btn-copied' : ''}`}
                onClick={() => handleCopyBrief(item)}
                title="คัดลอกสรุปข่าวส่งต่อทาง LINE"
              >
                {copiedNewsId === item.id ? (
                  <Check size={14} aria-hidden="true" />
                ) : (
                  <ClipboardCopy size={14} aria-hidden="true" />
                )}
                <span>{copiedNewsId === item.id ? 'คัดลอกแล้ว' : 'คัดลอกส่ง LINE'}</span>
              </button>
              <button
                type="button"
                className={`btn btn-sm btn-outline ${copiedLinkNewsId === item.id ? 'btn-copied' : ''}`}
                onClick={() => handleCopyLink(item)}
                title="คัดลอกลิงก์เปิดตรงไปยังข่าวนี้"
              >
                {copiedLinkNewsId === item.id ? (
                  <Check size={14} aria-hidden="true" />
                ) : (
                  <Link2 size={14} aria-hidden="true" />
                )}
                <span>{copiedLinkNewsId === item.id ? 'คัดลอกลิงก์แล้ว' : 'คัดลอกลิงก์'}</span>
              </button>
            </div>
            {staffUnlocked && (
              <div className="news-footer-group">
                {onImportToDailyLog && (
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={() => handleImportDailyLog(item)}
                  >
                    <NotebookPen size={14} aria-hidden="true" />
                    <span>สรุปเข้าชีทประจำวัน</span>
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-sm btn-outline"
                  onClick={() => handleImport(item)}
                >
                  <FilePlus2 size={14} aria-hidden="true" />
                  <span>ส่งเข้า IPB</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </article>
    );
  };

  return (
    <section aria-labelledby="news-hub-heading" className="page-section">
      {/* Compact Editorial Hero + Ticker + Single-Row Category Strip */}
      <div className="gov-card news-hub-hero">
        <div className="news-hub-hero-top">
          <div>
            <h2 id="news-hub-heading" className="section-title">
              ข่าวกรองรายวัน 7 จังหวัดภาคใต้ตอนล่าง
            </h2>
            <p className="section-subtitle">
              คัดกรองเฉพาะแหล่งข่าวเชื่อถือได้ พร้อมภาพข่าวจริงและสรุปกระชับอ่านจบไว
            </p>
          </div>
          <div className="news-hub-actions">
            <span className="news-updated-badge">
              <Clock size={14} aria-hidden="true" />
              <span>อัปเดต {generatedLabel}</span>
            </span>
            {onOpenUnifiedMap && (
              <button type="button" className="btn btn-outline" onClick={onOpenUnifiedMap}>
                <Globe2 size={16} aria-hidden="true" />
                <span>ดูแผนที่ 7 จังหวัด</span>
              </button>
            )}
            {onOpenHelp && (
              <button
                type="button"
                className="btn btn-outline"
                onClick={onOpenHelp}
                title="วิธีใช้งานเบื้องต้น"
              >
                <HelpCircle size={16} aria-hidden="true" />
                <span>คู่มือ</span>
              </button>
            )}
            <button
              type="button"
              className={`btn btn-outline ${copiedDigest ? 'btn-copied' : ''}`}
              onClick={handleCopyDigest}
              disabled={filteredItems.length === 0 || loading}
              title="คัดลอกสรุปข่าวรวมตามตัวกรองปัจจุบันสำหรับส่ง LINE"
            >
              {copiedDigest ? (
                <Check size={16} aria-hidden="true" />
              ) : (
                <ClipboardCopy size={16} aria-hidden="true" />
              )}
              <span>{copiedDigest ? 'คัดลอกสรุปรวมแล้ว' : 'คัดลอกสรุปส่ง LINE'}</span>
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={handleRefresh}
              disabled={refreshing || loading}
            >
              <RefreshCw size={16} className={refreshing ? 'spin' : ''} aria-hidden="true" />
              <span>{refreshing ? 'กำลังอัปเดต…' : 'อัปเดตข่าวล่าสุด'}</span>
            </button>
          </div>
        </div>

        {tickerItem && (
          <div className="newsroom-ticker" role="region" aria-label="ข่าวอัปเดตล่าสุด">
            <span className="newsroom-ticker-badge">อัปเดตล่าสุด</span>
            <button
              type="button"
              className="newsroom-ticker-link"
              onClick={() => handleJumpToCard(tickerItem.id)}
              title="กดเพื่อเลื่อนไปยังข่าวนี้"
            >
              [{tickerItem.provinces[0] ? `จ.${tickerItem.provinces[0]}` : 'ภาคใต้ตอนล่าง'}]{' '}
              {tickerItem.title}
            </button>
            <button
              type="button"
              className={`news-cat-pill newsroom-ticker-isoc ${isocOnly ? 'active' : ''}`}
              aria-pressed={isocOnly}
              onClick={() => {
                const next = !isocOnly;
                setIsocOnly(next);
                if (next && !hasDateRange && freshnessHours < 168) {
                  setFreshnessHours(168);
                }
              }}
            >
              <span>กอ.รมน.ภาค 4 สน. ({isocCount})</span>
            </button>
          </div>
        )}

        {/* Single Unified 4x2 Category Selector Strip (replaces duplicate KPI grid + pills) */}
        <div className="news-cat-strip" role="group" aria-label="ตัวกรองหมวดข่าวกรอง">
          <button
            type="button"
            data-cat="all"
            className={`news-cat-tile ${categoryFilter === 'all' ? 'active' : ''}`}
            onClick={() => setCategoryFilter('all')}
            aria-pressed={categoryFilter === 'all'}
            title="แสดงข่าวคัดกรองทั้ง 7 หมวดใน 7 จังหวัดภาคใต้ตอนล่าง"
          >
            <span className="news-cat-tile-left">
              <span className="news-cat-tile-dot" aria-hidden="true" />
              <span className="news-cat-tile-label">ทั้งหมดทุกหมวด</span>
            </span>
            <span className="news-cat-tile-count">{itemsInWindow.length}</span>
          </button>
          {NEWS_CATEGORIES.map((cat) => {
            const active = categoryFilter === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                data-cat={cat.id}
                className={`news-cat-tile ${active ? 'active' : ''}`}
                onClick={() => setCategoryFilter(active ? 'all' : cat.id)}
                aria-pressed={active}
                title={`${cat.label}: ${cat.description}`}
              >
                <span className="news-cat-tile-left">
                  <span className="news-cat-tile-dot" aria-hidden="true" />
                  <span className="news-cat-tile-label">{cat.shortLabel}</span>
                </span>
                <span className="news-cat-tile-count">{categoryCounts[cat.id]}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Unified Sleek Filter & Utility Bar */}
      <div className="gov-card news-filter-bar">
        <div className="news-filter-primary-row">
          <div className="search-box-wrap">
            <label htmlFor="news-search" className="sub-label">
              ค้นหาหัวข้อข่าว / อำเภอ / แหล่งข่าว
            </label>
            <div className={`input-with-icon ${searchQuery ? 'has-clear' : ''}`}>
              <Search size={16} aria-hidden="true" />
              <input
                id="news-search"
                type="text"
                className="form-input"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="เช่น กอ.รมน., หาดใหญ่, ยางพารา, ยาบ้า…"
              />
              {searchQuery && (
                <button
                  type="button"
                  className="input-clear-btn"
                  onClick={() => setSearchQuery('')}
                  aria-label="ล้างคำค้นหา"
                  title="ล้างคำค้นหา"
                >
                  <X size={14} aria-hidden="true" />
                </button>
              )}
            </div>
          </div>

          <div>
            <label htmlFor="news-province-filter" className="sub-label">
              จังหวัดพื้นที่รับผิดชอบ
            </label>
            <select
              id="news-province-filter"
              className="form-select"
              value={provinceFilter}
              onChange={(e) => setProvinceFilter(e.target.value)}
            >
              <option value="">ทุกจังหวัด (7 จังหวัด)</option>
              {provinces.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
              <option value="ภาคใต้ตอนล่าง">ภาพรวมภาคใต้ตอนล่าง</option>
            </select>
          </div>

          <div className="news-filter-presets-wrap">
            <span className="sub-label">ช่วงเวลาด่วน</span>
            <div className="news-date-presets" role="group" aria-label="เลือกช่วงวันที่ด่วน" style={{ marginLeft: 0 }}>
              <button
                type="button"
                className={`news-preset-btn ${!hasDateRange && freshnessHours === 24 ? 'active' : ''}`}
                aria-pressed={!hasDateRange && freshnessHours === 24}
                onClick={() => handleSelectWindow(24)}
              >
                วันนี้
              </button>
              <button
                type="button"
                className={`news-preset-btn ${!hasDateRange && freshnessHours === 168 ? 'active' : ''}`}
                aria-pressed={!hasDateRange && freshnessHours === 168}
                onClick={() => handleSelectWindow(168)}
              >
                7 วัน
              </button>
              <button
                type="button"
                className={`news-preset-btn ${!hasDateRange && freshnessHours === 720 ? 'active' : ''}`}
                aria-pressed={!hasDateRange && freshnessHours === 720}
                onClick={() => handleSelectWindow(720)}
              >
                30 วัน
              </button>
              <button
                type="button"
                className="btn btn-sm btn-outline news-adv-toggle"
                aria-expanded={
                  showAdvancedFilters ||
                  hasDateRange ||
                  Boolean(tierFilter) ||
                  (freshnessHours !== 24 && freshnessHours !== 168 && freshnessHours !== 720)
                }
                onClick={() => setShowAdvancedFilters((prev) => !prev)}
              >
                <Calendar size={14} aria-hidden="true" />
                <span>ตัวกรองขั้นสูง</span>
                {showAdvancedFilters ||
                hasDateRange ||
                Boolean(tierFilter) ||
                (freshnessHours !== 24 && freshnessHours !== 168 && freshnessHours !== 720) ? (
                  <ChevronUp size={14} aria-hidden="true" />
                ) : (
                  <ChevronDown size={14} aria-hidden="true" />
                )}
              </button>
            </div>
          </div>
        </div>

        {(showAdvancedFilters ||
          hasDateRange ||
          Boolean(tierFilter) ||
          (freshnessHours !== 24 && freshnessHours !== 168 && freshnessHours !== 720)) && (
          <div className="news-adv-drawer">
            <div>
              <label htmlFor="news-freshness-filter" className="sub-label">
                ช่วงเวลาย้อนหลัง
              </label>
              <select
                id="news-freshness-filter"
                className="form-select"
                value={hasDateRange ? 'custom' : String(freshnessHours)}
                onChange={(e) => {
                  if (e.target.value === 'custom') return;
                  handleSelectWindow(Number(e.target.value) as 24 | 48 | 72 | 168 | 720);
                }}
              >
                <option value="24">24 ชั่วโมงล่าสุด (วันนี้)</option>
                <option value="48">48 ชั่วโมงล่าสุด</option>
                <option value="72">3 วันล่าสุด (72 ชม.)</option>
                <option value="168">7 วันล่าสุด</option>
                <option value="720">30 วันล่าสุด (ย้อนหลัง 30 วัน)</option>
                {hasDateRange && <option value="custom">กำหนดช่วงวันที่เอง</option>}
              </select>
            </div>

            <div>
              <label htmlFor="news-tier-filter" className="sub-label">
                ระดับแหล่งข่าว
              </label>
              <select
                id="news-tier-filter"
                className="form-select"
                value={tierFilter}
                onChange={(e) => setTierFilter(e.target.value as '' | SourceTier)}
              >
                <option value="">ทุกแหล่งข่าวที่ผ่านเกณฑ์</option>
                <option value="official-public">{SOURCE_TIER_LABELS['official-public']}</option>
                <option value="mainstream-credible">{SOURCE_TIER_LABELS['mainstream-credible']}</option>
                <option value="local-neutral">{SOURCE_TIER_LABELS['local-neutral']}</option>
              </select>
            </div>

            <div>
              <label htmlFor="news-date-from" className="sub-label">
                ตั้งแต่วันที่
              </label>
              <input
                id="news-date-from"
                type="date"
                className="form-input"
                value={dateFrom}
                max={dateTo || todayYmd}
                onChange={(e) => handleDateFromChange(e.target.value)}
              />
            </div>

            <div>
              <label htmlFor="news-date-to" className="sub-label">
                ถึงวันที่
              </label>
              <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center' }}>
                <input
                  id="news-date-to"
                  type="date"
                  className="form-input"
                  value={dateTo}
                  min={dateFrom || undefined}
                  max={todayYmd}
                  onChange={(e) => handleDateToChange(e.target.value)}
                />
                {hasDateRange && (
                  <button
                    type="button"
                    className="btn btn-sm btn-outline"
                    onClick={() => {
                      setDateFrom('');
                      setDateTo('');
                    }}
                    aria-label="ล้างช่วงวันที่"
                  >
                    <X size={13} aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        <div className="news-utility-bar">
          <div className="news-utility-left">
            <span className="news-result-count">
              พบ <strong>{filteredItems.length}</strong> จาก {itemsInWindow.length} ข่าว
            </span>
            {categoryFilter !== 'all' && (
              <button
                type="button"
                data-cat={categoryFilter}
                className="news-active-cat-chip"
                onClick={() => setCategoryFilter('all')}
                title="กดเพื่อล้างตัวกรองหมวดข่าวและดูทั้งหมด"
              >
                <span>หมวด: {NEWS_CATEGORY_MAP[categoryFilter].shortLabel}</span>
                <X size={13} aria-hidden="true" />
              </button>
            )}
            <button
              type="button"
              className={`news-cat-pill ${isocOnly ? 'active' : ''}`}
              aria-pressed={isocOnly}
              onClick={() => {
                const next = !isocOnly;
                setIsocOnly(next);
                if (next && !hasDateRange && freshnessHours < 168) {
                  setFreshnessHours(168);
                }
              }}
              title="กรองเฉพาะข่าวทางการจากศูนย์ประชาสัมพันธ์ กอ.รมน.ภาค 4 สน."
            >
              <span>เฉพาะ กอ.รมน.ภาค 4 สน.</span>
              <span className="news-pill-count">{isocCount}</span>
            </button>
            {hasActiveFilter && (
              <button type="button" className="btn btn-sm btn-outline" onClick={resetAllFilters}>
                <Filter size={14} aria-hidden="true" />
                <span>ล้างตัวกรอง</span>
              </button>
            )}
          </div>

          <div className="w56-segmented" role="group" aria-label="รูปแบบการแสดงสรุปข่าว">
            <button
              type="button"
              className={`w56-seg-btn ${briefView === 'nia' ? 'active' : ''}`}
              aria-pressed={briefView === 'nia'}
              onClick={() => setBriefView('nia')}
            >
              <AlignLeft size={14} aria-hidden="true" />
              <span>ย่อหน้าเดียว</span>
            </button>
            <button
              type="button"
              className={`w56-seg-btn ${briefView === '5w1h' ? 'active' : ''}`}
              aria-pressed={briefView === '5w1h'}
              onClick={() => setBriefView('5w1h')}
            >
              <ListChecks size={14} aria-hidden="true" />
              <span>แยกหัวข้อ 5W1H</span>
            </button>
          </div>
        </div>
      </div>

      {loadError && (
        <div className="inline-alert warn" role="alert">
          <span>{loadError}</span>
        </div>
      )}

      {/* News Feed List */}
      {loading ? (
        <div className="news-skeleton-grid" role="status" aria-busy="true">
          <span className="sr-only">กำลังโหลดและคัดกรองข่าวสารรายวัน…</span>
          {[0, 1, 2, 3].map((idx) => (
            <div key={idx} className="gov-card news-skeleton-card" aria-hidden="true">
              <div className="skel-line skel-sm" />
              <div className="skel-line skel-title" />
              <div className="skel-line skel-md" />
              <div className="skel-line skel-lg" />
              <div className="skel-line skel-lg short" />
            </div>
          ))}
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="gov-card empty-state-card">
          <Newspaper size={36} aria-hidden="true" />
          <h3>ไม่พบข่าวที่ตรงตามตัวกรอง</h3>
          <p>
            ลองขยายกรอบเวลาเป็น 30 วัน หรือล้างตัวกรองวันที่ / เลือกดูทุกจังหวัด / ทุกหมวดข่าว (ระบบคัดกรองเฉพาะข่าวที่มีเนื้อหาสาระจากสื่อที่ผ่านเกณฑ์เท่านั้น)
          </p>
          {hasActiveFilter && (
            <button type="button" className="btn btn-outline" onClick={resetAllFilters}>
              <Filter size={15} aria-hidden="true" />
              <span>ล้างตัวกรองทั้งหมด</span>
            </button>
          )}
        </div>
      ) : (
        <div className="newsroom-content-stack">
          {/* Asymmetric Newsroom Frontpage: 8-col Lead + 2 Sub-Leads | 4-col Latest Rail + 7-Prov Pills */}
          <div className="newsroom-frontpage">
            <div className="newsroom-lead-col">
              <div className="newsroom-section-rule">
                <h3 className="newsroom-section-heading">ประเด็นเด่นประจำวัน</h3>
              </div>
              {leadItem && renderNewsCard(leadItem, 'lead')}
              {subLeadItems.length > 0 && (
                <div className="newsroom-subleads-grid">
                  {subLeadItems.map((item) => renderNewsCard(item, 'sub'))}
                </div>
              )}
            </div>

            <aside className="newsroom-rail-col" aria-label="ข่าวล่าสุดและเลือกจังหวัดด่วน">
              <div className="gov-card newsroom-latest-rail">
                <div className="newsroom-rail-header">
                  <h3 className="newsroom-rail-title">ข่าวล่าสุด 5 อันดับ</h3>
                </div>
                <ol className="newsroom-rail-list">
                  {latestFive.map((item, idx) => {
                    const meta = NEWS_CATEGORY_MAP[item.category];
                    return (
                      <li key={item.id}>
                        <button
                          type="button"
                          className="newsroom-rail-item"
                          onClick={() => handleJumpToCard(item.id)}
                        >
                          <span className="newsroom-rail-num">
                            {String(idx + 1).padStart(2, '0')}
                          </span>
                          <span className="newsroom-rail-text">
                            <span
                              className="newsroom-rail-meta"
                              style={{ color: meta.color }}
                            >
                              {meta.shortLabel} • จ.{item.provinces[0] || 'ภาคใต้'}
                            </span>
                            <span className="newsroom-rail-headline">{item.title}</span>
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ol>
              </div>

              <div className="gov-card newsroom-prov-box">
                <div className="newsroom-prov-head">
                  <h3 className="newsroom-rail-title">เจาะดูรายจังหวัด (7 จว.)</h3>
                  <span className="news-age-text">กด 1 ครั้ง</span>
                </div>
                <div className="newsroom-prov-pills" role="group" aria-label="เลือกจังหวัดด่วน">
                  <button
                    type="button"
                    className={`newsroom-prov-btn ${provinceFilter === '' ? 'active' : ''}`}
                    aria-pressed={provinceFilter === ''}
                    onClick={() => setProvinceFilter('')}
                  >
                    ทั้งหมด
                  </button>
                  {provinces.map((p) => (
                    <button
                      key={p}
                      type="button"
                      className={`newsroom-prov-btn ${provinceFilter === p ? 'active' : ''}`}
                      aria-pressed={provinceFilter === p}
                      onClick={() => setProvinceFilter(provinceFilter === p ? '' : p)}
                    >
                      {p}
                    </button>
                  ))}
                </div>
              </div>
            </aside>
          </div>

          {/* Remaining 30-Day Archive Grid */}
          {archiveItems.length > 0 && (
            <div className="newsroom-archive-section">
              <div className="newsroom-section-rule">
                <h3 className="newsroom-section-heading">
                  ข่าวคัดกรองเพิ่มเติม ({archiveItems.length} ข่าว)
                </h3>
              </div>
              <div className="newsroom-grid">
                {archiveItems.slice(0, visibleCount).map((item) => renderNewsCard(item, 'grid'))}
              </div>
              {archiveItems.length > visibleCount && (
                <div className="news-load-more-bar">
                  <button
                    type="button"
                    className="btn btn-outline"
                    onClick={() => setVisibleCount((c) => c + 12)}
                  >
                    ดูข่าวเพิ่มเติม (+12 ข่าว • แสดงแล้ว {Math.min(visibleCount, archiveItems.length)} จาก{' '}
                    {archiveItems.length} ข่าว)
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline"
                    onClick={() => setVisibleCount(archiveItems.length)}
                  >
                    แสดงทั้งหมด
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Editorial Transparency Panel */}
      <div className="gov-card news-transparency-card">
        <button
          type="button"
          className="news-transparency-toggle"
          aria-expanded={showTransparency}
          onClick={() => setShowTransparency((prev) => !prev)}
        >
          <span className="news-transparency-title">
            <Sparkles size={16} aria-hidden="true" />
            <span>
              เกณฑ์การคัดกรองและสถิติแหล่งข่าวรอบล่าสุด
              {feed
                ? ` (ตรวจ ${feed.stats.totalChecked} • ผ่าน ${feed.stats.acceptedCount} • ตัดดราม่า/ข่าวชาวบ้าน ${feed.stats.excludedDramaCount} • ตัดแหล่งข่าวไม่ผ่านเกณฑ์ ${feed.stats.excludedSourceCount})`
                : ''}
            </span>
          </span>
          {showTransparency ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
        </button>

        {showTransparency && (
          <div className="news-transparency-body">
            <div className="news-5w1h-doctrine-note">
              <strong>มาตรฐานการสรุปข่าวกรอง 5 บรรทัด (อ้างอิงหลัก BLUF + 5W1H ของสำนักข่าวกรองแห่งชาติ):</strong>
              <ul className="gov-policy-list" style={{ margin: '0.45rem 0 0', paddingLeft: '1.15rem' }}>
                <li><code>WHAT</code> ระบุข้อเท็จจริงหลักแบบไร้คำพาดหัวหวือหวา</li>
                <li><code>WHO</code> ระบุหน่วยหรือบุคคลที่เกี่ยวข้อง</li>
                <li><code>WHERE/WHEN</code> ระบุพื้นที่และห้วงเวลา พ.ศ.</li>
                <li><code>WHY/HOW</code> ระบุสาเหตุ วิธีการ และผลปฏิบัติ</li>
                <li>
                  <code>นัยข่าวกรอง</code> ประเมินผลกระทบต่อพื้นที่รับผิดชอบ บก.บน.56 พร้อมรหัสความน่าเชื่อถือ{' '}
                  <code>B2</code> (สื่อรัฐ/สาธารณะ), <code>C2</code> (สื่อหลักระดับประเทศ), <code>C3</code> (สื่อท้องถิ่นเป็นกลาง)
                </li>
              </ul>
            </div>
            <div className="news-sources-grid">
              <div>
                <h4>1. สื่อสาธารณะ / หน่วยงานราชการ (รหัส B2)</h4>
                <p>{vettedSources.official.join(', ')}</p>
              </div>
              <div>
                <h4>2. สื่อหลักระดับประเทศที่รายงานตรงไปตรงมา (รหัส C2)</h4>
                <p>{vettedSources.mainstream.join(', ')}</p>
              </div>
              <div>
                <h4>3. สื่อท้องถิ่นภาคใต้ที่เป็นกลาง (รหัส C3)</h4>
                <p>{vettedSources.local.join(', ')}</p>
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
