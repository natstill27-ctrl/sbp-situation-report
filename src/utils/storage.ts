import { DEFAULT_SETTINGS } from '../data/defaults';
import type { AppSettings, IncidentRecord, WatchAlertRecord } from '../types/incident';
import type { DailyLogRecord } from '../types/news';

const DB_NAME = 'sbp_intelligence_report_db';
const DB_VERSION = 3;
const STORE_INCIDENTS = 'incidents';
const STORE_SETTINGS = 'settings';
const STORE_WATCH_ALERTS = 'watch_alerts';
const STORE_DAILY_LOGS = 'daily_logs';
const LS_INCIDENTS_KEY = 'sbp_incidents_fallback_v1';
const LS_SETTINGS_KEY = 'sbp_settings_fallback_v1';
const LS_WATCH_ALERTS_KEY = 'sbp_watch_alerts_fallback_v1';
const LS_DAILY_LOGS_KEY = 'w56_daily_logs_fallback_v1';
const CCTV_CATEGORY_LABEL = 'ทำลายกล้อง CCTV';
const MIGRANT_CATEGORY_LABEL = 'แรงงานต่างด้าว/หลบหนีเข้าเมือง';
const WATCH_CATEGORY_LABEL = 'ข่าวสารความเคลื่อนไหว/เฝ้าระวัง';

function ensureBuiltinCategories(categories?: string[]): string[] {
  const base = categories?.length ? [...categories] : [...DEFAULT_SETTINGS.categories];
  if (!base.includes(CCTV_CATEGORY_LABEL)) {
    const insertBefore = ['อุบัติเหตุ/ภัยพิบัติ', MIGRANT_CATEGORY_LABEL, WATCH_CATEGORY_LABEL, 'อื่นๆ']
      .map((label) => base.indexOf(label))
      .find((idx) => idx >= 0);
    if (insertBefore !== undefined) {
      base.splice(insertBefore, 0, CCTV_CATEGORY_LABEL);
    } else {
      base.push(CCTV_CATEGORY_LABEL);
    }
  }
  if (!base.includes(MIGRANT_CATEGORY_LABEL)) {
    const insertBefore = [WATCH_CATEGORY_LABEL, 'อื่นๆ']
      .map((label) => base.indexOf(label))
      .find((idx) => idx >= 0);
    if (insertBefore !== undefined) {
      base.splice(insertBefore, 0, MIGRANT_CATEGORY_LABEL);
    } else {
      base.push(MIGRANT_CATEGORY_LABEL);
    }
  }
  if (!base.includes(WATCH_CATEGORY_LABEL)) {
    const otherIdx = base.indexOf('อื่นๆ');
    if (otherIdx >= 0) {
      base.splice(otherIdx, 0, WATCH_CATEGORY_LABEL);
    } else {
      base.push(WATCH_CATEGORY_LABEL);
    }
  }
  return base;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function safeLocalStorageSet(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Ignore QuotaExceededError or SecurityError in restricted environments
  }
}

function safeLocalStorageRemove(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // Ignore SecurityError
  }
}

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      dbPromise = null;
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_INCIDENTS)) {
        db.createObjectStore(STORE_INCIDENTS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_SETTINGS)) {
        db.createObjectStore(STORE_SETTINGS, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(STORE_WATCH_ALERTS)) {
        db.createObjectStore(STORE_WATCH_ALERTS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_DAILY_LOGS)) {
        db.createObjectStore(STORE_DAILY_LOGS, { keyPath: 'id' });
      }
    };
    req.onblocked = () => {
      dbPromise = null;
      reject(new Error('IndexedDB upgrade blocked by another tab'));
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      db.onclose = () => {
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      dbPromise = null;
      reject(req.error || new Error('Failed to open IndexedDB'));
    };
  });

  return dbPromise;
}

function sortIncidentsDesc(items: IncidentRecord[]): IncidentRecord[] {
  return [...items].sort((a, b) => {
    const tA = new Date(a.occurredAt || a.createdAt).getTime();
    const tB = new Date(b.occurredAt || b.createdAt).getTime();
    return tB - tA;
  });
}

function sortWatchAlertsDesc(items: WatchAlertRecord[]): WatchAlertRecord[] {
  return [...items].sort((a, b) => {
    const tA = new Date(a.watchStart || a.reportedAt || a.createdAt).getTime();
    const tB = new Date(b.watchStart || b.reportedAt || b.createdAt).getTime();
    return tB - tA;
  });
}

export async function loadIncidents(): Promise<IncidentRecord[]> {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_INCIDENTS, 'readonly');
      const store = tx.objectStore(STORE_INCIDENTS);
      const req = store.getAll();
      req.onsuccess = () => resolve(sortIncidentsDesc((req.result as IncidentRecord[]) || []));
      req.onerror = () => reject(req.error);
    });
  } catch {
    try {
      const raw = localStorage.getItem(LS_INCIDENTS_KEY);
      return raw ? sortIncidentsDesc(JSON.parse(raw) as IncidentRecord[]) : [];
    } catch {
      return [];
    }
  }
}

export async function saveIncident(record: IncidentRecord): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_INCIDENTS, 'readwrite');
      tx.objectStore(STORE_INCIDENTS).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    const current = await loadIncidents();
    const next = current.filter((item) => item.id !== record.id);
    next.unshift(record);
    safeLocalStorageSet(LS_INCIDENTS_KEY, JSON.stringify(next));
  }
}

export async function saveIncidentsBatch(records: IncidentRecord[]): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_INCIDENTS, 'readwrite');
      const store = tx.objectStore(STORE_INCIDENTS);
      for (const r of records) {
        store.put(r);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    const current = await loadIncidents();
    const map = new Map(current.map((c) => [c.id, c]));
    for (const r of records) map.set(r.id, r);
    safeLocalStorageSet(LS_INCIDENTS_KEY, JSON.stringify(sortIncidentsDesc(Array.from(map.values()))));
  }
}

export async function deleteIncident(id: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_INCIDENTS, 'readwrite');
      tx.objectStore(STORE_INCIDENTS).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    const current = await loadIncidents();
    const next = current.filter((item) => item.id !== id);
    safeLocalStorageSet(LS_INCIDENTS_KEY, JSON.stringify(next));
  }
}

export async function clearAllIncidents(): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_INCIDENTS, 'readwrite');
      tx.objectStore(STORE_INCIDENTS).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    safeLocalStorageRemove(LS_INCIDENTS_KEY);
  }
}

export async function loadWatchAlerts(): Promise<WatchAlertRecord[]> {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_WATCH_ALERTS, 'readonly');
      const store = tx.objectStore(STORE_WATCH_ALERTS);
      const req = store.getAll();
      req.onsuccess = () => resolve(sortWatchAlertsDesc((req.result as WatchAlertRecord[]) || []));
      req.onerror = () => reject(req.error);
    });
  } catch {
    try {
      const raw = localStorage.getItem(LS_WATCH_ALERTS_KEY);
      return raw ? sortWatchAlertsDesc(JSON.parse(raw) as WatchAlertRecord[]) : [];
    } catch {
      return [];
    }
  }
}

export async function saveWatchAlert(record: WatchAlertRecord): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_WATCH_ALERTS, 'readwrite');
      tx.objectStore(STORE_WATCH_ALERTS).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    const current = await loadWatchAlerts();
    const next = current.filter((item) => item.id !== record.id);
    next.unshift(record);
    safeLocalStorageSet(LS_WATCH_ALERTS_KEY, JSON.stringify(sortWatchAlertsDesc(next)));
  }
}

export async function saveWatchAlertsBatch(records: WatchAlertRecord[]): Promise<void> {
  if (records.length === 0) return;
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_WATCH_ALERTS, 'readwrite');
      const store = tx.objectStore(STORE_WATCH_ALERTS);
      for (const r of records) {
        store.put(r);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    const current = await loadWatchAlerts();
    const map = new Map(current.map((c) => [c.id, c]));
    for (const r of records) map.set(r.id, r);
    safeLocalStorageSet(
      LS_WATCH_ALERTS_KEY,
      JSON.stringify(sortWatchAlertsDesc(Array.from(map.values())))
    );
  }
}

export async function deleteWatchAlert(id: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_WATCH_ALERTS, 'readwrite');
      tx.objectStore(STORE_WATCH_ALERTS).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    const current = await loadWatchAlerts();
    const next = current.filter((item) => item.id !== id);
    safeLocalStorageSet(LS_WATCH_ALERTS_KEY, JSON.stringify(next));
  }
}

const LEGACY_SYSTEM_TITLES = new Set([
  'ระบบรายงานสถานการณ์ 3 จังหวัดชายแดนภาคใต้',
  'ศูนย์บริการด้านการข่าวกรอง ผขว.บก.บน.56',
]);
const LEGACY_AGENCY_NAMES = new Set([
  'ศูนย์ข้อมูลสถานการณ์และสถิติเพื่อการวิเคราะห์ IPB (Standalone)',
  'แผนกข่าวกรอง กองบังคับการ กองบิน 56',
]);
const LEGACY_AGENCY_SUBTITLES = new Set([
  'พื้นที่รับผิดชอบ 3 จังหวัดชายแดนภาคใต้ และ 4 อำเภอ จังหวัดสงขลา',
]);

function migrateSavedSettings(parsed: Partial<AppSettings>): AppSettings {
  return {
    ...DEFAULT_SETTINGS,
    ...parsed,
    systemTitle:
      !parsed.systemTitle || LEGACY_SYSTEM_TITLES.has(parsed.systemTitle)
        ? DEFAULT_SETTINGS.systemTitle
        : parsed.systemTitle,
    agencyName:
      !parsed.agencyName || LEGACY_AGENCY_NAMES.has(parsed.agencyName)
        ? DEFAULT_SETTINGS.agencyName
        : parsed.agencyName,
    agencySubtitle:
      !parsed.agencySubtitle || LEGACY_AGENCY_SUBTITLES.has(parsed.agencySubtitle)
        ? DEFAULT_SETTINGS.agencySubtitle
        : parsed.agencySubtitle,
    fieldMapping: {
      ...DEFAULT_SETTINGS.fieldMapping,
      ...(parsed.fieldMapping || {}),
    },
    categories: ensureBuiltinCategories(parsed.categories),
  };
}

export async function loadSettings(): Promise<AppSettings> {
  try {
    const db = await openDb();
    const saved = await new Promise<AppSettings | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_SETTINGS, 'readonly');
      const req = tx.objectStore(STORE_SETTINGS).get('app_settings');
      req.onsuccess = () => resolve(req.result?.value as AppSettings | undefined);
      req.onerror = () => reject(req.error);
    });
    if (!saved) return DEFAULT_SETTINGS;
    return migrateSavedSettings(saved);
  } catch {
    try {
      const raw = localStorage.getItem(LS_SETTINGS_KEY);
      if (!raw) return DEFAULT_SETTINGS;
      const parsed = JSON.parse(raw) as Partial<AppSettings>;
      return migrateSavedSettings(parsed);
    } catch {
      return DEFAULT_SETTINGS;
    }
  }
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_SETTINGS, 'readwrite');
      tx.objectStore(STORE_SETTINGS).put({ key: 'app_settings', value: settings });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    safeLocalStorageSet(LS_SETTINGS_KEY, JSON.stringify(settings));
  }
}

function sortDailyLogsDesc(items: DailyLogRecord[]): DailyLogRecord[] {
  return [...items].sort((a, b) => {
    const tA = new Date(a.occurredAt || a.createdAt).getTime();
    const tB = new Date(b.occurredAt || b.createdAt).getTime();
    return tB - tA;
  });
}

export async function loadDailyLogs(): Promise<DailyLogRecord[]> {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_DAILY_LOGS, 'readonly');
      const store = tx.objectStore(STORE_DAILY_LOGS);
      const req = store.getAll();
      req.onsuccess = () => resolve(sortDailyLogsDesc((req.result as DailyLogRecord[]) || []));
      req.onerror = () => reject(req.error);
    });
  } catch {
    try {
      const raw = localStorage.getItem(LS_DAILY_LOGS_KEY);
      return raw ? sortDailyLogsDesc(JSON.parse(raw) as DailyLogRecord[]) : [];
    } catch {
      return [];
    }
  }
}

export async function saveDailyLog(record: DailyLogRecord): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_DAILY_LOGS, 'readwrite');
      tx.objectStore(STORE_DAILY_LOGS).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    const current = await loadDailyLogs();
    const next = current.filter((item) => item.id !== record.id);
    next.unshift(record);
    safeLocalStorageSet(LS_DAILY_LOGS_KEY, JSON.stringify(sortDailyLogsDesc(next)));
  }
}

export async function saveDailyLogsBatch(records: DailyLogRecord[]): Promise<void> {
  if (records.length === 0) return;
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_DAILY_LOGS, 'readwrite');
      const store = tx.objectStore(STORE_DAILY_LOGS);
      for (const r of records) {
        store.put(r);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    const current = await loadDailyLogs();
    const map = new Map(current.map((c) => [c.id, c]));
    for (const r of records) map.set(r.id, r);
    safeLocalStorageSet(
      LS_DAILY_LOGS_KEY,
      JSON.stringify(sortDailyLogsDesc(Array.from(map.values())))
    );
  }
}

export async function deleteDailyLog(id: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_DAILY_LOGS, 'readwrite');
      tx.objectStore(STORE_DAILY_LOGS).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    const current = await loadDailyLogs();
    const next = current.filter((item) => item.id !== id);
    safeLocalStorageSet(LS_DAILY_LOGS_KEY, JSON.stringify(next));
  }
}
