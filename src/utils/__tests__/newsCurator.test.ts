import { describe, expect, it } from 'vitest';
import { DEFAULT_CATEGORIES } from '../../data/defaults';
import {
  classifyNewsCategory,
  curateRawNewsItems,
  evaluateNewsSource,
  extractWing56Provinces,
  isPublishedInBangkokDateRange,
  isTabloidOrDramaNews,
  mapNewsCategoryToIncidentCategory,
} from '../newsCurator';

describe('News Source & Editorial Quality Gate', () => {
  it('accepts official/public, credible mainstream, and neutral local sources', () => {
    expect(evaluateNewsSource('Thai PBS')).toEqual({
      accepted: true,
      tier: 'official-public',
      normalizedName: 'Thai PBS',
    });
    expect(evaluateNewsSource('กรุงเทพธุรกิจ')).toEqual({
      accepted: true,
      tier: 'mainstream-credible',
      normalizedName: 'กรุงเทพธุรกิจ',
    });
    expect(evaluateNewsSource('HATYAI FOCUS')).toEqual({
      accepted: true,
      tier: 'local-neutral',
      normalizedName: 'HATYAI FOCUS',
    });
  });

  it('rejects social media, aggregators, partisan tabloids, and unvetted outlets', () => {
    for (const outlet of [
      'Facebook',
      'Vietnam.vn',
      'Head Topics',
      'LINE TODAY',
      'www.topnews.co.th',
      'Tnews - ทีนิวส์',
      'อมรินทร์ทีวี ช่อง 34',
      'บล็อกข่าวลือท้องถิ่น',
    ]) {
      expect(evaluateNewsSource(outlet).accepted).toBe(false);
    }
  });

  it('rejects village drama, superstition/lottery, celebrity, procurement, and routine PR visits', () => {
    expect(isTabloidOrDramaNews('ชาวเน็ตจวกยับ ดราม่าโซเชียลผัวเมียทะเลาะหน้าตลาดหาดใหญ่')).toBe(
      true
    );
    expect(isTabloidOrDramaNews('แห่ส่องเลขเด็ดงวดนี้ ต้นตะเคียนคู่ จ.พัทลุง')).toBe(true);
    expect(isTabloidOrDramaNews('กู้ภัยจับงูเหลือมยักษ์เข้าบ้านชาวบ้าน จ.ตรัง')).toBe(true);
    expect(
      isTabloidOrDramaNews(
        'ประกาศ กองอำนวยการรักษาความมั่นคงภายในภาค 4 ส่วนหน้า เรื่อง ประกาศผู้ชนะการเสนอราคา ซื้อน้ำมันเชื้อเพลิง'
      )
    ).toBe(true);
    expect(
      isTabloidOrDramaNews('ฉก.ยะลา ลงพื้นที่เยี่ยมเยียนผู้ป่วยติดเตียงและกลุ่มเปราะบาง')
    ).toBe(true);
    expect(
      isTabloidOrDramaNews('กอ.รมน.ภาค 4 สน. แถลงผลการตรวจยึดอาวุธและขยายผลด้านความมั่นคงในพื้นที่')
    ).toBe(false);
  });
});

describe('Wing 56 7-Province Detection & 5-Category Classification', () => {
  it('extracts all 7 provinces directly and via district/landmark aliases', () => {
    expect(
      extractWing56Provinces('ประชุมความร่วมมือเศรษฐกิจด่านสะเดา สงขลา เชื่อมโยงท่าเรือกันตัง ตรัง')
    ).toEqual(['สงขลา', 'ตรัง']);
    expect(extractWing56Provinces('ฝนตกหนัก อ.ควนขนุน และ อ.ละงู')).toEqual(['พัทลุง', 'สตูล']);
    expect(extractWing56Provinces('หน่วยเฉพาะกิจปฏิบัติภารกิจใน อ.เบตง และ อ.สุไหงโก-ลก')).toEqual([
      'ยะลา',
      'นราธิวาส',
    ]);
  });

  it('classifies the 7 intelligence categories accurately including weather and migrant labor', () => {
    expect(
      classifyNewsCategory(
        'ผู้ว่าฯ สงขลา ประชุมติดตามสถานการณ์น้ำท่วมและแผนอพยพผู้ประสบภัย',
        ''
      ).category
    ).toBe('weather');

    expect(
      classifyNewsCategory(
        'กรมอุตุนิยมวิทยาเตือนภาคใต้ฝั่งตะวันออกฝนตกหนักและคลื่นลมแรง',
        ''
      ).category
    ).toBe('weather');

    expect(
      classifyNewsCategory(
        'ตม.ปัตตานีกวดขันจับกุมแรงงานต่างด้าวหลบหนีเข้าเมืองผิดกฎหมาย',
        ''
      ).category
    ).toBe('migrant');

    expect(
      classifyNewsCategory(
        'กรมควบคุมโรคติดตามสถานการณ์โรคระบาดและเร่งฉีดวัคซีนในพื้นที่',
        ''
      ).category
    ).toBe('social');

    expect(
      classifyNewsCategory(
        'สนธิกำลังจับกุมเครือข่ายยาบ้าและช่อดอกกัญชาลักลอบข้ามแดน',
        ''
      ).category
    ).toBe('narcotics');

    expect(
      classifyNewsCategory(
        'ด่านศุลกากรสะเดาเร่งผลักดันการค้าชายแดนและส่งออกยางพารา',
        ''
      ).category
    ).toBe('economy');

    expect(
      classifyNewsCategory(
        'กกต.จังหวัดปัตตานีเตรียมความพร้อมเลือกตั้งท้องถิ่นและตรวจสอบการซื้อเสียง',
        ''
      ).category
    ).toBe('politics');

    expect(
      classifyNewsCategory(
        'กอ.รมน.ภาค 4 สน. ปิดล้อมตรวจค้นและชุด EOD เข้าตรวจสอบวัตถุต้องสงสัย',
        ''
      ).category
    ).toBe('security');
  });

  it('curates candidates with freshness window and deduplication favoring higher-tier sources', () => {
    const now = new Date('2026-11-27T12:00:00Z').getTime();
    const result = curateRawNewsItems(
      [
        {
          title: 'การค้าชายแดนด่านสะเดา จ.สงขลา ขยายตัวต่อเนื่องรับนโยบายเศรษฐกิจภาคใต้',
          link: 'https://example.com/1',
          sourceName: 'HATYAI FOCUS',
          publishedAt: '2026-11-27T08:00:00Z',
        },
        {
          title: 'การค้าชายแดนด่านสะเดา จ.สงขลา ขยายตัวต่อเนื่องรับนโยบายเศรษฐกิจภาคใต้',
          link: 'https://example.com/2',
          sourceName: 'Thai PBS',
          publishedAt: '2026-11-27T09:00:00Z',
        },
        {
          title: 'ดราม่าโซเชียลคู่รักทะเลาะกลางตลาด จ.สงขลา',
          link: 'https://example.com/3',
          sourceName: 'มติชน',
          publishedAt: '2026-11-27T07:00:00Z',
        },
        {
          title: 'ข่าวเก่าเกินกรอบเวลา การเลือกตั้งท้องถิ่น จ.ตรัง',
          link: 'https://example.com/4',
          sourceName: 'สยามรัฐ',
          publishedAt: '2026-11-20T07:00:00Z',
        },
        {
          title: 'ข่าวนอกพื้นที่การค้าชายแดน จ.เชียงราย',
          link: 'https://example.com/5',
          sourceName: 'กรุงเทพธุรกิจ',
          publishedAt: '2026-11-27T07:00:00Z',
        },
      ],
      { nowMs: now, windowHours: 72 }
    );

    expect(result.items).toHaveLength(1);
    expect(result.items[0].sourceName).toBe('Thai PBS');
    expect(result.items[0].category).toBe('economy');
    expect(result.stats.excludedDramaCount).toBe(1);
    expect(result.stats.excludedStaleCount).toBe(1);
    expect(result.stats.excludedOutOfAreaCount).toBe(1);
    expect(result.stats.excludedDuplicateCount).toBe(1);

    const mappedCat = mapNewsCategoryToIncidentCategory(result.items[0], DEFAULT_CATEGORIES);
    expect(mappedCat).toBe('ข่าวสารความเคลื่อนไหว/เฝ้าระวัง');
  });

  it('filters news by Bangkok (UTC+7) date range and retains 30-day window items', () => {
    // 2026-11-26T18:00:00Z is 2026-11-27 01:00 in Asia/Bangkok
    expect(
      isPublishedInBangkokDateRange('2026-11-26T18:00:00Z', '2026-11-27', '2026-11-27')
    ).toBe(true);
    expect(
      isPublishedInBangkokDateRange('2026-11-26T16:59:00Z', '2026-11-27', '2026-11-27')
    ).toBe(false);
    expect(isPublishedInBangkokDateRange('2026-11-20T05:00:00Z', '2026-11-18', '')).toBe(true);
    expect(isPublishedInBangkokDateRange('2026-11-15T05:00:00Z', '', '2026-11-18')).toBe(true);
    expect(isPublishedInBangkokDateRange('2026-11-20T05:00:00Z', '', '')).toBe(true);
    expect(isPublishedInBangkokDateRange('invalid-date', '2026-11-01', '2026-11-30')).toBe(false);

    const now = new Date('2026-12-29T03:00:00Z').getTime();
    const res30d = curateRawNewsItems(
      [
        {
          title: 'การค้าชายแดนด่านสะเดา จ.สงขลา ขยายตัวต่อเนื่อง (ข่าว 25 วันก่อน)',
          link: 'https://example.com/recent-25d',
          sourceName: 'Thai PBS',
          publishedAt: new Date(now - 25 * 24 * 60 * 60 * 1000).toISOString(),
        },
        {
          title: 'การค้าชายแดนด่านสะเดา จ.สงขลา ขยายตัวต่อเนื่อง (ข่าว 35 วันก่อน)',
          link: 'https://example.com/old-35d',
          sourceName: 'Thai PBS',
          publishedAt: new Date(now - 35 * 24 * 60 * 60 * 1000).toISOString(),
        },
      ],
      { nowMs: now, windowHours: 720 }
    );
    expect(res30d.items).toHaveLength(1);
    expect(res30d.items[0].link).toBe('https://example.com/recent-25d');
    expect(res30d.stats.excludedStaleCount).toBe(1);
  });

  it('keeps only https imageUrl values and backfills images across duplicate stories', () => {
    const now = new Date('2026-12-29T03:00:00Z').getTime();
    const res = curateRawNewsItems(
      [
        {
          title: 'ประชุมแผนพัฒนาเศรษฐกิจชายแดน จ.สงขลา ประจำปีงบประมาณใหม่',
          link: 'https://example.com/a',
          sourceName: 'Thai PBS',
          publishedAt: new Date(now - 3600_000).toISOString(),
          imageUrl: 'javascript:alert(1)',
        },
        {
          title: 'ประชุมแผนพัฒนาเศรษฐกิจชายแดน จ.สงขลา ประจำปีงบประมาณใหม่',
          link: 'https://example.com/b',
          sourceName: 'HATYAI FOCUS',
          publishedAt: new Date(now - 7200_000).toISOString(),
          imageUrl: 'https://cdn.example.org/valid-photo.jpg',
        },
        {
          title: 'กรมอุตุฯ เตือนคลื่นลมแรง จ.ตรัง ช่วงปลายสัปดาห์นี้',
          link: 'https://example.com/c',
          sourceName: 'Thai PBS',
          publishedAt: new Date(now - 3600_000).toISOString(),
          imageUrl: 'http://insecure.example.org/photo.jpg',
        },
      ],
      { nowMs: now, windowHours: 720 }
    );

    expect(res.items).toHaveLength(2);
    const econ = res.items.find((i) => i.category === 'economy');
    const weather = res.items.find((i) => i.category === 'weather');
    expect(econ?.sourceName).toBe('Thai PBS');
    expect(econ?.imageUrl).toBe('https://cdn.example.org/valid-photo.jpg');
    expect(weather?.imageUrl).toBeUndefined();
  });
});
