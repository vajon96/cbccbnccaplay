/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { 
  auth,
  db, 
  collection, 
  doc, 
  setDoc, 
  getDocs, 
  deleteDoc, 
  writeBatch,
  query,
  where,
  reportFirestoreListenerError,
  verifyFirestoreConfigReachable,
  OperationType
} from "../firebase";
import { apiFetch } from "../lib/api";
import { getServerAuthHeaders } from "../lib/auth";
import { 
  CMSContentItem, 
  CMSSectionConfig, 
  CMSCadetProfile, 
  CMSInchargeRecord, 
  CMSCommanderProfile, 
  CMSNoticeItem, 
  CMSActivityItem, 
  CMSGalleryMediaItem, 
  CMSSiteSettings, 
  CMSBackupData 
} from "../types/cms";
import { 
  DEFAULT_CMS_SETTINGS, 
  DEFAULT_UNIVERSAL_TEXT_ITEMS, 
  DEFAULT_CMS_SECTIONS, 
  DEFAULT_CMS_CADETS, 
  DEFAULT_CMS_INCHARGES, 
  DEFAULT_CMS_COMMANDER, 
  DEFAULT_CMS_NOTICES, 
  DEFAULT_CMS_ACTIVITIES, 
  DEFAULT_CMS_GALLERY 
} from "../data/cmsDefaults";

const LS_SETTINGS_KEY = "cbcc_cms_settings";
const LS_CONTENT_KEY = "cbcc_cms_content";
const LS_SECTIONS_KEY = "cbcc_cms_sections";
const LS_CADETS_KEY = "cbcc_cms_cadets";
const LS_INCHARGES_KEY = "cbcc_cms_incharges";
const LS_COMMANDER_KEY = "cbcc_cms_commander";
const LS_NOTICES_KEY = "cbcc_cms_notices";
const LS_ACTIVITIES_KEY = "cbcc_cms_activities";
const LS_GALLERY_KEY = "cbcc_cms_gallery";

interface ServerCmsState {
  settings?: Partial<CMSSiteSettings>;
  contentItems?: CMSContentItem[];
  sections?: CMSSectionConfig[];
  cadets?: CMSCadetProfile[];
  incharges?: CMSInchargeRecord[];
  commander?: Partial<CMSCommanderProfile>;
  notices?: CMSNoticeItem[];
  activities?: CMSActivityItem[];
  gallery?: CMSGalleryMediaItem[];
}

export function sanitizeCmsDocId(rawId: string, fallbackPrefix: string = "doc"): string {
  const cleaned = String(rawId || "")
    .trim()
    .replace(/[^a-zA-Z0-9_.:-]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (!cleaned) {
    return `${fallbackPrefix}_${Date.now()}`;
  }
  return cleaned.slice(0, 128);
}

export class CMSService {
  private static syncListener: ((error: string | null) => void) | null = null;
  private static serverStateCache: { data: ServerCmsState; fetchedAt: number } | null = null;
  private static serverStatePromise: Promise<ServerCmsState> | null = null;
  private static slicePromises = new Map<string, Promise<unknown>>();
  private static sliceCache = new Map<string, { value: unknown; fetchedAt: number }>();
  private static firestoreReachableCache: { ok: boolean; checkedAt: number } | null = null;
  private static firestoreReachablePromise: Promise<boolean> | null = null;

  private static async canQueryFirestoreNow(): Promise<boolean> {
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      return false;
    }
    const now = Date.now();
    if (this.firestoreReachableCache && now - this.firestoreReachableCache.checkedAt < 15000) {
      return this.firestoreReachableCache.ok;
    }
    if (this.firestoreReachablePromise) {
      return this.firestoreReachablePromise;
    }
    this.firestoreReachablePromise = verifyFirestoreConfigReachable()
      .then((res) => {
        const ok = res === "valid";
        this.firestoreReachableCache = { ok, checkedAt: Date.now() };
        return ok;
      })
      .catch(() => false)
      .finally(() => {
        this.firestoreReachablePromise = null;
      });
    return this.firestoreReachablePromise;
  }

  static setSyncListener(listener: ((error: string | null) => void) | null) {
    this.syncListener = listener;
  }

  private static notifySyncOk() {
    this.syncListener?.(null);
  }

  private static notifyServerSyncFailure() {
    this.syncListener?.(
      "সার্ভার সিঙ্ক সম্পন্ন করা যায়নি — অনুগ্রহ করে অ্যাডমিন সেশন যাচাই করুন। লোকাল ড্রাফট সংরক্ষিত রয়েছে।"
    );
  }

  private static notifySyncError(op: string, e: any, path?: string) {
    reportFirestoreListenerError(e, OperationType.WRITE, path || op);
    const reason = e?.code === "permission-denied"
      ? "ক্লাউড সিঙ্ক অনুমতি নেই — অ্যাডমিন অ্যাকাউন্ট দিয়ে লগইন করুন। লোকাল ড্রাফট সংরক্ষিত রয়েছে।"
      : `ক্লাউড সিঙ্ক ব্যর্থ হয়েছে (${op})। লোকাল ড্রাফট সংরক্ষিত রয়েছে।`;
    console.warn(`CMS ${op} Firestore error:`, e);
    this.syncListener?.(reason);
  }

  private static invalidateServerStateCache() {
    this.serverStateCache = null;
  }

  private static setCachedSlice<T>(key: string, value: T) {
    this.sliceCache.set(key, { value, fetchedAt: Date.now() });
  }

  private static invalidateSliceCache(key?: string) {
    if (key) {
      this.sliceCache.delete(key);
    } else {
      this.sliceCache.clear();
    }
  }

  private static async dedupeRead<T>(key: string, loader: () => Promise<T>): Promise<T> {
    const now = Date.now();
    const cached = this.sliceCache.get(key);
    if (cached && now - cached.fetchedAt < 2500) {
      return cached.value as T;
    }
    const existing = this.slicePromises.get(key);
    if (existing) {
      return existing as Promise<T>;
    }
    const promise = loader()
      .then((result) => {
        this.setCachedSlice(key, result);
        return result;
      })
      .finally(() => {
        this.slicePromises.delete(key);
      });
    this.slicePromises.set(key, promise);
    return promise;
  }

  private static async fetchServerCmsState(): Promise<ServerCmsState> {
    const now = Date.now();
    if (this.serverStateCache && now - this.serverStateCache.fetchedAt < 1500) {
      return this.serverStateCache.data;
    }
    if (this.serverStatePromise) {
      return this.serverStatePromise;
    }
    this.serverStatePromise = (async () => {
      try {
        const res = await apiFetch("/api/cms/state", { method: "GET" });
        if (!res.ok) return {};
        const parsed = (await res.json().catch(() => ({}))) as ServerCmsState;
        const data = parsed && typeof parsed === "object" ? parsed : {};
        this.serverStateCache = { data, fetchedAt: Date.now() };
        return data;
      } catch {
        return {};
      } finally {
        this.serverStatePromise = null;
      }
    })();
    return this.serverStatePromise;
  }

  private static async syncSettingsToServer(settings: CMSSiteSettings): Promise<boolean> {
    this.invalidateServerStateCache();
    try {
      const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
      const res = await apiFetch("/api/cms/settings", {
        method: "PUT",
        headers,
        credentials: "include",
        body: JSON.stringify(settings),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  private static async syncSliceToServer(
    payload: Partial<ServerCmsState> & { reset?: boolean }
  ): Promise<boolean> {
    this.invalidateServerStateCache();
    try {
      const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
      const res = await apiFetch("/api/cms/sync", {
        method: "POST",
        headers,
        credentials: "include",
        body: JSON.stringify(payload),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  private static async commitFirestoreWrite(
    op: string,
    path: string,
    serverOk: boolean,
    writeFn: () => Promise<void>
  ): Promise<void> {
    if (!auth.currentUser) {
      if (serverOk) {
        this.notifySyncOk();
      } else {
        this.notifyServerSyncFailure();
      }
      return;
    }

    try {
      await writeFn();
      this.notifySyncOk();
    } catch (e: any) {
      if (serverOk && e?.code === "permission-denied") {
        this.notifySyncOk();
        return;
      }
      this.notifySyncError(op, e, path);
    }
  }

  // 1. Settings (reads server store first, then falls back to system_settings/cms_settings)
  static async getSettings(): Promise<CMSSiteSettings> {
    return this.dedupeRead("settings", async () => {
      const serverState = await this.fetchServerCmsState();
      const serverSettings = serverState?.settings;
      const serverHasKeys = Boolean(serverSettings && Object.keys(serverSettings).length > 0);
      if (serverHasKeys) {
        const merged: CMSSiteSettings = { ...DEFAULT_CMS_SETTINGS, ...serverSettings };
        localStorage.setItem(LS_SETTINGS_KEY, JSON.stringify(merged));
        return merged;
      }

      let firestoreSettings: Partial<CMSSiteSettings> | undefined;
      if (await this.canQueryFirestoreNow()) {
        try {
          const sysSnap = await getDocs(collection(db, "system_settings"));
          if (!sysSnap.empty) {
            firestoreSettings = sysSnap.docs[0].data() as Partial<CMSSiteSettings>;
          } else {
            const cmsSnap = await getDocs(collection(db, "cms_settings"));
            if (!cmsSnap.empty) {
              firestoreSettings = cmsSnap.docs[0].data() as Partial<CMSSiteSettings>;
            }
          }
        } catch (err) {
          console.warn("CMS settings Firestore fallback failed:", err);
        }
      }

      if (firestoreSettings) {
        const merged: CMSSiteSettings = { ...DEFAULT_CMS_SETTINGS, ...firestoreSettings };
        localStorage.setItem(LS_SETTINGS_KEY, JSON.stringify(merged));
        return merged;
      }

      const cached = localStorage.getItem(LS_SETTINGS_KEY);
      if (cached) {
        try {
          return { ...DEFAULT_CMS_SETTINGS, ...JSON.parse(cached) };
        } catch (err) {
          console.error(err);
        }
      }
      return DEFAULT_CMS_SETTINGS;
    });
  }

  static async saveSettings(settings: CMSSiteSettings): Promise<void> {
    const updated: CMSSiteSettings = {
      ...settings,
      lastUpdated: new Date().toISOString()
    };
    localStorage.setItem(LS_SETTINGS_KEY, JSON.stringify(updated));
    this.setCachedSlice("settings", updated);
    const serverOk = await this.syncSettingsToServer(updated);

    await this.commitFirestoreWrite("saveSettings", "system_settings/portal_config", serverOk, async () => {
      await Promise.all([
        setDoc(doc(db, "cms_settings", "global_config"), updated),
        setDoc(doc(db, "system_settings", "portal_config"), updated),
      ]);
    });
  }

  // 2. Universal Content Items
  static async getContentItems(): Promise<CMSContentItem[]> {
    return this.dedupeRead("contentItems", async () => {
      const serverState = await this.fetchServerCmsState();
      if (Array.isArray(serverState?.contentItems) && serverState.contentItems.length > 0) {
        const map = new Map<string, CMSContentItem>();
        DEFAULT_UNIVERSAL_TEXT_ITEMS.forEach(d => map.set(d.id, d));
        serverState.contentItems.forEach(it => map.set(it.id, it));
        const merged = Array.from(map.values());
        localStorage.setItem(LS_CONTENT_KEY, JSON.stringify(merged));
        return merged;
      }

      if (await this.canQueryFirestoreNow()) {
        try {
          const fsSnap = await getDocs(collection(db, "cms_content"));
          if (!fsSnap.empty) {
            const map = new Map<string, CMSContentItem>();
            DEFAULT_UNIVERSAL_TEXT_ITEMS.forEach(d => map.set(d.id, d));
            fsSnap.docs.forEach(d => {
              const it = d.data() as CMSContentItem;
              map.set(it.id, it);
            });
            const merged = Array.from(map.values());
            localStorage.setItem(LS_CONTENT_KEY, JSON.stringify(merged));
            return merged;
          }
        } catch (err) {
          console.warn("CMS content Firestore fallback failed:", err);
        }
      }

      const cached = localStorage.getItem(LS_CONTENT_KEY);
      if (cached) {
        try {
          const items = JSON.parse(cached) as CMSContentItem[];
          const map = new Map<string, CMSContentItem>();
          DEFAULT_UNIVERSAL_TEXT_ITEMS.forEach(d => map.set(d.id, d));
          items.forEach(it => map.set(it.id, it));
          return Array.from(map.values());
        } catch (err) {
          console.error(err);
        }
      }
      return DEFAULT_UNIVERSAL_TEXT_ITEMS;
    });
  }

  static async saveContentItem(item: CMSContentItem): Promise<void> {
    const updated = {
      ...item,
      lastModified: new Date().toISOString()
    };
    const current = await this.getContentItems();
    const next = [...current];
    const idx = next.findIndex(c => c.id === item.id);
    if (idx >= 0) {
      next[idx] = updated;
    } else {
      next.push(updated);
    }
    localStorage.setItem(LS_CONTENT_KEY, JSON.stringify(next));
    this.setCachedSlice("contentItems", next);
    const serverOk = await this.syncSliceToServer({ contentItems: next });

    const safeId = sanitizeCmsDocId(item.id, "content");
    await this.commitFirestoreWrite("saveContentItem", `cms_content/${safeId}`, serverOk, async () => {
      await setDoc(doc(db, "cms_content", safeId), updated);
    });
  }

  // 3. Sections
  static async getSections(): Promise<CMSSectionConfig[]> {
    return this.dedupeRead("sections", async () => {
      const serverState = await this.fetchServerCmsState();
      if (Array.isArray(serverState?.sections) && serverState.sections.length > 0) {
        const map = new Map<string, CMSSectionConfig>();
        DEFAULT_CMS_SECTIONS.forEach(s => map.set(s.id, s));
        serverState.sections.forEach(s => map.set(s.id, s));
        const list = Array.from(map.values()).sort((a, b) => a.order - b.order);
        localStorage.setItem(LS_SECTIONS_KEY, JSON.stringify(list));
        return list;
      }

      if (await this.canQueryFirestoreNow()) {
        try {
          const fsSnap = await getDocs(collection(db, "cms_sections"));
          if (!fsSnap.empty) {
            const map = new Map<string, CMSSectionConfig>();
            DEFAULT_CMS_SECTIONS.forEach(s => map.set(s.id, s));
            fsSnap.docs.forEach(d => {
              const s = d.data() as CMSSectionConfig;
              map.set(s.id, s);
            });
            const list = Array.from(map.values()).sort((a, b) => a.order - b.order);
            localStorage.setItem(LS_SECTIONS_KEY, JSON.stringify(list));
            return list;
          }
        } catch (err) {
          console.warn("CMS sections Firestore fallback failed:", err);
        }
      }

      const cached = localStorage.getItem(LS_SECTIONS_KEY);
      if (cached) {
        try {
          return JSON.parse(cached);
        } catch (err) {
          console.error(err);
        }
      }
      return DEFAULT_CMS_SECTIONS;
    });
  }

  static async saveSection(section: CMSSectionConfig): Promise<void> {
    const current = await this.getSections();
    const sections = [...current];
    const idx = sections.findIndex(s => s.id === section.id);
    if (idx >= 0) sections[idx] = section;
    else sections.push(section);
    localStorage.setItem(LS_SECTIONS_KEY, JSON.stringify(sections));
    this.setCachedSlice("sections", sections);
    const serverOk = await this.syncSliceToServer({ sections });

    const safeId = sanitizeCmsDocId(section.id, "section");
    await this.commitFirestoreWrite("saveSection", `cms_sections/${safeId}`, serverOk, async () => {
      await setDoc(doc(db, "cms_sections", safeId), section);
    });
  }

  // 4. Cadets
  static async getCadets(): Promise<CMSCadetProfile[]> {
    return this.dedupeRead("cadets", async () => {
      const serverState = await this.fetchServerCmsState();
      if (Array.isArray(serverState?.cadets)) {
        const list = serverState.cadets;
        localStorage.setItem(LS_CADETS_KEY, JSON.stringify(list));
        return list;
      }

      if (await this.canQueryFirestoreNow()) {
        try {
          const fsSnap = await getDocs(collection(db, "cms_cadets"));
          if (!fsSnap.empty) {
            const items = fsSnap.docs.map(d => d.data() as CMSCadetProfile);
            const map = new Map<string, CMSCadetProfile>();
            DEFAULT_CMS_CADETS.forEach(c => map.set(c.id, c));
            items.forEach(c => map.set(c.id, c));
            const list = Array.from(map.values());
            localStorage.setItem(LS_CADETS_KEY, JSON.stringify(list));
            return list;
          }
        } catch (err) {
          console.warn("CMS cadets Firestore fallback failed:", err);
        }
      }

      const cached = localStorage.getItem(LS_CADETS_KEY);
      if (cached) {
        try {
          return JSON.parse(cached);
        } catch (err) {
          console.error(err);
        }
      }
      return DEFAULT_CMS_CADETS;
    });
  }

  static async saveCadet(cadet: CMSCadetProfile): Promise<void> {
    const current = await this.getCadets();
    const cadets = [...current];
    const idx = cadets.findIndex(c => c.id === cadet.id);
    const updated = {
      ...cadet,
      updatedAt: new Date().toISOString()
    };
    if (idx >= 0) cadets[idx] = updated;
    else cadets.unshift(updated);
    localStorage.setItem(LS_CADETS_KEY, JSON.stringify(cadets));
    this.setCachedSlice("cadets", cadets);
    const serverOk = await this.syncSliceToServer({ cadets });

    const safeId = sanitizeCmsDocId(cadet.id, "cadet");
    await this.commitFirestoreWrite("saveCadet", `cms_cadets/${safeId}`, serverOk, async () => {
      await setDoc(doc(db, "cms_cadets", safeId), updated);
    });
  }

  static async deleteCadet(id: string): Promise<void> {
    const cadets = await this.getCadets();
    const filtered = cadets.filter(c => c.id !== id);
    localStorage.setItem(LS_CADETS_KEY, JSON.stringify(filtered));
    this.setCachedSlice("cadets", filtered);
    const serverOk = await this.syncSliceToServer({ cadets: filtered });

    const safeId = sanitizeCmsDocId(id, "cadet");
    await this.commitFirestoreWrite("deleteCadet", `cms_cadets/${safeId}`, serverOk, async () => {
      await deleteDoc(doc(db, "cms_cadets", safeId));
    });
  }

  // 5. In-charges & Commander
  static async getIncharges(): Promise<CMSInchargeRecord[]> {
    return this.dedupeRead("incharges", async () => {
      const serverState = await this.fetchServerCmsState();
      if (Array.isArray(serverState?.incharges)) {
        const list = [...serverState.incharges].sort((a, b) => a.order - b.order);
        localStorage.setItem(LS_INCHARGES_KEY, JSON.stringify(list));
        return list;
      }

      if (await this.canQueryFirestoreNow()) {
        try {
          const fsSnap = await getDocs(collection(db, "cms_incharges"));
          if (!fsSnap.empty) {
            const items = fsSnap.docs.map(d => d.data() as CMSInchargeRecord);
            const map = new Map<string, CMSInchargeRecord>();
            DEFAULT_CMS_INCHARGES.forEach(i => map.set(i.id, i));
            items.forEach(i => map.set(i.id, i));
            const list = Array.from(map.values()).sort((a, b) => a.order - b.order);
            localStorage.setItem(LS_INCHARGES_KEY, JSON.stringify(list));
            return list;
          }
        } catch (err) {
          console.warn("CMS incharges Firestore fallback failed:", err);
        }
      }

      const cached = localStorage.getItem(LS_INCHARGES_KEY);
      if (cached) {
        try {
          return JSON.parse(cached);
        } catch (err) {
          console.error(err);
        }
      }
      return DEFAULT_CMS_INCHARGES;
    });
  }

  static async saveIncharge(incharge: CMSInchargeRecord): Promise<void> {
    const current = await this.getIncharges();
    const list = [...current];
    const idx = list.findIndex(i => i.id === incharge.id);
    if (idx >= 0) list[idx] = incharge;
    else list.push(incharge);
    localStorage.setItem(LS_INCHARGES_KEY, JSON.stringify(list));
    this.setCachedSlice("incharges", list);
    const serverOk = await this.syncSliceToServer({ incharges: list });

    const safeId = sanitizeCmsDocId(incharge.id, "incharge");
    await this.commitFirestoreWrite("saveIncharge", `cms_incharges/${safeId}`, serverOk, async () => {
      await setDoc(doc(db, "cms_incharges", safeId), incharge);
    });
  }

  static async deleteIncharge(id: string): Promise<void> {
    const list = await this.getIncharges();
    const filtered = list.filter(i => i.id !== id);
    localStorage.setItem(LS_INCHARGES_KEY, JSON.stringify(filtered));
    this.setCachedSlice("incharges", filtered);
    const serverOk = await this.syncSliceToServer({ incharges: filtered });

    const safeId = sanitizeCmsDocId(id, "incharge");
    await this.commitFirestoreWrite("deleteIncharge", `cms_incharges/${safeId}`, serverOk, async () => {
      await deleteDoc(doc(db, "cms_incharges", safeId));
    });
  }

  static async getCommander(): Promise<CMSCommanderProfile> {
    return this.dedupeRead("commander", async () => {
      const serverState = await this.fetchServerCmsState();
      const serverCommander = serverState?.commander;
      if (serverCommander && Object.keys(serverCommander).length > 0) {
        const merged: CMSCommanderProfile = {
          ...DEFAULT_CMS_COMMANDER,
          ...serverCommander,
        };
        localStorage.setItem(LS_COMMANDER_KEY, JSON.stringify(merged));
        return merged;
      }

      if (await this.canQueryFirestoreNow()) {
        try {
          const fsSnap = await getDocs(collection(db, "cms_commander"));
          if (!fsSnap.empty) {
            const fsCommander = fsSnap.docs[0].data() as Partial<CMSCommanderProfile>;
            const merged: CMSCommanderProfile = {
              ...DEFAULT_CMS_COMMANDER,
              ...fsCommander,
            };
            localStorage.setItem(LS_COMMANDER_KEY, JSON.stringify(merged));
            return merged;
          }
        } catch (err) {
          console.warn("CMS commander Firestore fallback failed:", err);
        }
      }

      const cached = localStorage.getItem(LS_COMMANDER_KEY);
      if (cached) {
        try {
          return { ...DEFAULT_CMS_COMMANDER, ...JSON.parse(cached) };
        } catch (err) {
          console.error(err);
        }
      }
      return DEFAULT_CMS_COMMANDER;
    });
  }

  static async saveCommander(commander: CMSCommanderProfile): Promise<void> {
    localStorage.setItem(LS_COMMANDER_KEY, JSON.stringify(commander));
    this.setCachedSlice("commander", commander);
    const serverOk = await this.syncSliceToServer({ commander });

    await this.commitFirestoreWrite("saveCommander", "cms_commander/commander_profile", serverOk, async () => {
      await setDoc(doc(db, "cms_commander", "commander_profile"), commander);
    });
  }

  // 6. Notices
  static async getNotices(): Promise<CMSNoticeItem[]> {
    return this.dedupeRead("notices", async () => {
      const serverState = await this.fetchServerCmsState();
      if (Array.isArray(serverState?.notices)) {
        const list = serverState.notices;
        localStorage.setItem(LS_NOTICES_KEY, JSON.stringify(list));
        return list;
      }

      if (await this.canQueryFirestoreNow()) {
        try {
          const fsSnap = await getDocs(collection(db, "cms_notices"));
          if (!fsSnap.empty) {
            const items = fsSnap.docs.map(d => d.data() as CMSNoticeItem);
            const map = new Map<string, CMSNoticeItem>();
            DEFAULT_CMS_NOTICES.forEach(n => map.set(n.id, n));
            items.forEach(n => map.set(n.id, n));
            const list = Array.from(map.values());
            localStorage.setItem(LS_NOTICES_KEY, JSON.stringify(list));
            return list;
          }
        } catch (err) {
          console.warn("CMS notices Firestore fallback failed:", err);
        }
      }

      const cached = localStorage.getItem(LS_NOTICES_KEY);
      if (cached) {
        try {
          return JSON.parse(cached);
        } catch (err) {
          console.error(err);
        }
      }
      return DEFAULT_CMS_NOTICES;
    });
  }

  static async saveNotice(notice: CMSNoticeItem): Promise<void> {
    const current = await this.getNotices();
    const notices = [...current];
    const idx = notices.findIndex(n => n.id === notice.id);
    if (idx >= 0) notices[idx] = notice;
    else notices.unshift(notice);
    localStorage.setItem(LS_NOTICES_KEY, JSON.stringify(notices));
    this.setCachedSlice("notices", notices);
    const serverOk = await this.syncSliceToServer({ notices });

    const safeId = sanitizeCmsDocId(notice.id, "notice");
    await this.commitFirestoreWrite("saveNotice", `cms_notices/${safeId}`, serverOk, async () => {
      await setDoc(doc(db, "cms_notices", safeId), notice);
    });
  }

  static async deleteNotice(id: string): Promise<void> {
    const notices = await this.getNotices();
    const filtered = notices.filter(n => n.id !== id);
    localStorage.setItem(LS_NOTICES_KEY, JSON.stringify(filtered));
    this.setCachedSlice("notices", filtered);
    const serverOk = await this.syncSliceToServer({ notices: filtered });

    const safeId = sanitizeCmsDocId(id, "notice");
    await this.commitFirestoreWrite("deleteNotice", `cms_notices/${safeId}`, serverOk, async () => {
      await deleteDoc(doc(db, "cms_notices", safeId));
    });
  }

  // 7. Activities
  static async getActivities(): Promise<CMSActivityItem[]> {
    return this.dedupeRead("activities", async () => {
      const serverState = await this.fetchServerCmsState();
      if (Array.isArray(serverState?.activities)) {
        const list = serverState.activities;
        localStorage.setItem(LS_ACTIVITIES_KEY, JSON.stringify(list));
        return list;
      }

      if (await this.canQueryFirestoreNow()) {
        try {
          const fsSnap = await getDocs(collection(db, "cms_activities"));
          if (!fsSnap.empty) {
            const items = fsSnap.docs.map(d => d.data() as CMSActivityItem);
            const map = new Map<string, CMSActivityItem>();
            DEFAULT_CMS_ACTIVITIES.forEach(a => map.set(a.id, a));
            items.forEach(a => map.set(a.id, a));
            const list = Array.from(map.values());
            localStorage.setItem(LS_ACTIVITIES_KEY, JSON.stringify(list));
            return list;
          }
        } catch (err) {
          console.warn("CMS activities Firestore fallback failed:", err);
        }
      }

      const cached = localStorage.getItem(LS_ACTIVITIES_KEY);
      if (cached) {
        try {
          return JSON.parse(cached);
        } catch (err) {
          console.error(err);
        }
      }
      return DEFAULT_CMS_ACTIVITIES;
    });
  }

  static async saveActivity(activity: CMSActivityItem): Promise<void> {
    const current = await this.getActivities();
    const list = [...current];
    const idx = list.findIndex(a => a.id === activity.id);
    if (idx >= 0) list[idx] = activity;
    else list.push(activity);
    localStorage.setItem(LS_ACTIVITIES_KEY, JSON.stringify(list));
    this.setCachedSlice("activities", list);
    const serverOk = await this.syncSliceToServer({ activities: list });

    const safeId = sanitizeCmsDocId(activity.id, "activity");
    await this.commitFirestoreWrite("saveActivity", `cms_activities/${safeId}`, serverOk, async () => {
      await setDoc(doc(db, "cms_activities", safeId), activity);
    });
  }

  static async deleteActivity(id: string): Promise<void> {
    const list = await this.getActivities();
    const filtered = list.filter(a => a.id !== id);
    localStorage.setItem(LS_ACTIVITIES_KEY, JSON.stringify(filtered));
    this.setCachedSlice("activities", filtered);
    const serverOk = await this.syncSliceToServer({ activities: filtered });

    const safeId = sanitizeCmsDocId(id, "activity");
    await this.commitFirestoreWrite("deleteActivity", `cms_activities/${safeId}`, serverOk, async () => {
      await deleteDoc(doc(db, "cms_activities", safeId));
    });
  }

  // 8. Gallery
  static async getGallery(): Promise<CMSGalleryMediaItem[]> {
    const cacheKey = auth.currentUser ? "gallery_auth" : "gallery_public";
    return this.dedupeRead(cacheKey, async () => {
      const serverState = await this.fetchServerCmsState();
      if (Array.isArray(serverState?.gallery)) {
        const list = serverState.gallery;
        localStorage.setItem(LS_GALLERY_KEY, JSON.stringify(list));
        return list;
      }

      if (await this.canQueryFirestoreNow()) {
        try {
          const galleryQuery = auth.currentUser
            ? collection(db, "cms_gallery")
            : query(collection(db, "cms_gallery"), where("visibility", "==", "Public"));
          const fsSnap = await getDocs(galleryQuery);
          if (!fsSnap.empty) {
            const items = fsSnap.docs.map(d => d.data() as CMSGalleryMediaItem);
            const map = new Map<string, CMSGalleryMediaItem>();
            DEFAULT_CMS_GALLERY.forEach(g => map.set(g.id, g));
            items.forEach(g => map.set(g.id, g));
            const list = Array.from(map.values());
            localStorage.setItem(LS_GALLERY_KEY, JSON.stringify(list));
            return list;
          }
        } catch (err) {
          console.warn("CMS gallery Firestore fallback failed:", err);
        }
      }

      const cached = localStorage.getItem(LS_GALLERY_KEY);
      if (cached) {
        try {
          return JSON.parse(cached);
        } catch (err) {
          console.error(err);
        }
      }
      return DEFAULT_CMS_GALLERY;
    });
  }

  static async saveGalleryItem(item: CMSGalleryMediaItem): Promise<void> {
    const current = await this.getGallery();
    const list = [...current];
    const idx = list.findIndex(g => g.id === item.id);
    if (idx >= 0) list[idx] = item;
    else list.unshift(item);
    localStorage.setItem(LS_GALLERY_KEY, JSON.stringify(list));
    this.setCachedSlice("gallery_auth", list);
    this.setCachedSlice("gallery_public", list.filter(g => g.visibility !== "Private"));
    const serverOk = await this.syncSliceToServer({ gallery: list });

    const safeId = sanitizeCmsDocId(item.id, "gallery");
    await this.commitFirestoreWrite("saveGalleryItem", `cms_gallery/${safeId}`, serverOk, async () => {
      await setDoc(doc(db, "cms_gallery", safeId), item);
    });
  }

  static async deleteGalleryItem(id: string): Promise<void> {
    const list = await this.getGallery();
    const filtered = list.filter(g => g.id !== id);
    localStorage.setItem(LS_GALLERY_KEY, JSON.stringify(filtered));
    this.setCachedSlice("gallery_auth", filtered);
    this.setCachedSlice("gallery_public", filtered.filter(g => g.visibility !== "Private"));
    const serverOk = await this.syncSliceToServer({ gallery: filtered });

    const safeId = sanitizeCmsDocId(id, "gallery");
    await this.commitFirestoreWrite("deleteGalleryItem", `cms_gallery/${safeId}`, serverOk, async () => {
      await deleteDoc(doc(db, "cms_gallery", safeId));
    });
  }

  static invalidateGalleryCache(updatedList?: CMSGalleryMediaItem[]): void {
    this.invalidateServerStateCache();
    this.invalidateSliceCache("gallery_auth");
    this.invalidateSliceCache("gallery_public");
    if (Array.isArray(updatedList)) {
      localStorage.setItem(LS_GALLERY_KEY, JSON.stringify(updatedList));
      this.setCachedSlice("gallery_auth", updatedList);
      this.setCachedSlice("gallery_public", updatedList.filter(g => g.visibility !== "Private"));
    }
  }

  // 9. Full Backup Export & Import
  static async exportBackup(): Promise<CMSBackupData> {
    const [
      settings,
      contentItems,
      sections,
      cadets,
      incharges,
      commander,
      notices,
      activities,
      gallery
    ] = await Promise.all([
      this.getSettings(),
      this.getContentItems(),
      this.getSections(),
      this.getCadets(),
      this.getIncharges(),
      this.getCommander(),
      this.getNotices(),
      this.getActivities(),
      this.getGallery()
    ]);

    return {
      version: "1.0.0",
      exportedAt: new Date().toISOString(),
      exportedBy: "Super Admin",
      settings,
      contentItems,
      sections,
      cadets,
      incharges,
      commander,
      notices,
      activities,
      gallery
    };
  }

  static async importBackup(backup: CMSBackupData): Promise<void> {
    this.invalidateServerStateCache();
    this.invalidateSliceCache();
    const nowIso = new Date().toISOString();
    const serverPayload: Partial<ServerCmsState> = {};

    if (backup.settings) {
      const updatedSettings = { ...backup.settings, lastUpdated: nowIso };
      localStorage.setItem(LS_SETTINGS_KEY, JSON.stringify(updatedSettings));
      serverPayload.settings = updatedSettings;
    }
    if (backup.commander) {
      localStorage.setItem(LS_COMMANDER_KEY, JSON.stringify(backup.commander));
      serverPayload.commander = backup.commander;
    }
    if (Array.isArray(backup.contentItems)) {
      localStorage.setItem(LS_CONTENT_KEY, JSON.stringify(backup.contentItems));
      serverPayload.contentItems = backup.contentItems;
    }
    if (Array.isArray(backup.sections)) {
      localStorage.setItem(LS_SECTIONS_KEY, JSON.stringify(backup.sections));
      serverPayload.sections = backup.sections;
    }
    if (Array.isArray(backup.cadets)) {
      localStorage.setItem(LS_CADETS_KEY, JSON.stringify(backup.cadets));
      serverPayload.cadets = backup.cadets;
    }
    if (Array.isArray(backup.incharges)) {
      localStorage.setItem(LS_INCHARGES_KEY, JSON.stringify(backup.incharges));
      serverPayload.incharges = backup.incharges;
    }
    if (Array.isArray(backup.notices)) {
      localStorage.setItem(LS_NOTICES_KEY, JSON.stringify(backup.notices));
      serverPayload.notices = backup.notices;
    }
    if (Array.isArray(backup.activities)) {
      localStorage.setItem(LS_ACTIVITIES_KEY, JSON.stringify(backup.activities));
      serverPayload.activities = backup.activities;
    }
    if (Array.isArray(backup.gallery)) {
      localStorage.setItem(LS_GALLERY_KEY, JSON.stringify(backup.gallery));
      serverPayload.gallery = backup.gallery;
    }

    const serverOk = await this.syncSliceToServer(serverPayload);

    await this.commitFirestoreWrite("importBackup", "cms_settings/global_config", serverOk, async () => {
      const pendingWrites: Array<{ ref: ReturnType<typeof doc>; data: Record<string, any> }> = [];

      if (serverPayload.settings) {
        pendingWrites.push({
          ref: doc(db, "cms_settings", "global_config"),
          data: serverPayload.settings,
        });
        pendingWrites.push({
          ref: doc(db, "system_settings", "portal_config"),
          data: serverPayload.settings,
        });
      }
      if (backup.commander) {
        pendingWrites.push({
          ref: doc(db, "cms_commander", "commander_profile"),
          data: backup.commander,
        });
      }
      if (Array.isArray(backup.contentItems)) {
        backup.contentItems.forEach((item) => {
          pendingWrites.push({
            ref: doc(db, "cms_content", sanitizeCmsDocId(item.id, "content")),
            data: item,
          });
        });
      }
      if (Array.isArray(backup.sections)) {
        backup.sections.forEach((sec) => {
          pendingWrites.push({
            ref: doc(db, "cms_sections", sanitizeCmsDocId(sec.id, "section")),
            data: sec,
          });
        });
      }
      if (Array.isArray(backup.cadets)) {
        backup.cadets.forEach((c) => {
          pendingWrites.push({
            ref: doc(db, "cms_cadets", sanitizeCmsDocId(c.id, "cadet")),
            data: c,
          });
        });
      }
      if (Array.isArray(backup.incharges)) {
        backup.incharges.forEach((i) => {
          pendingWrites.push({
            ref: doc(db, "cms_incharges", sanitizeCmsDocId(i.id, "incharge")),
            data: i,
          });
        });
      }
      if (Array.isArray(backup.notices)) {
        backup.notices.forEach((n) => {
          pendingWrites.push({
            ref: doc(db, "cms_notices", sanitizeCmsDocId(n.id, "notice")),
            data: n,
          });
        });
      }
      if (Array.isArray(backup.activities)) {
        backup.activities.forEach((a) => {
          pendingWrites.push({
            ref: doc(db, "cms_activities", sanitizeCmsDocId(a.id, "activity")),
            data: a,
          });
        });
      }
      if (Array.isArray(backup.gallery)) {
        backup.gallery.forEach((g) => {
          pendingWrites.push({
            ref: doc(db, "cms_gallery", sanitizeCmsDocId(g.id, "gallery")),
            data: g,
          });
        });
      }

      const CHUNK_SIZE = 350;
      for (let i = 0; i < pendingWrites.length; i += CHUNK_SIZE) {
        const batch = writeBatch(db);
        const chunk = pendingWrites.slice(i, i + CHUNK_SIZE);
        chunk.forEach(({ ref, data }) => {
          batch.set(ref, data, { merge: true });
        });
        await batch.commit();
      }
    });
  }

  static async seedAllDefaultsToFirestore(
    overwrite: boolean = false
  ): Promise<{ seededCount: number; collections: Record<string, number> }> {
    const nowIso = new Date().toISOString();
    const collectionsReport: Record<string, number> = {};
    const pendingWrites: Array<{ ref: ReturnType<typeof doc>; data: Record<string, any> }> = [];

    const queueCollection = async <T extends Record<string, any>>(
      collectionName: string,
      items: Array<{ docId: string; payload: T }>
    ) => {
      let existingIds = new Set<string>();
      if (!overwrite) {
        const snap = await getDocs(collection(db, collectionName));
        existingIds = new Set(snap.docs.map((d) => d.id));
      }
      let added = 0;
      items.forEach(({ docId, payload }) => {
        const safeId = sanitizeCmsDocId(docId, collectionName);
        if (overwrite || !existingIds.has(safeId)) {
          pendingWrites.push({ ref: doc(db, collectionName, safeId), data: payload });
          added += 1;
        }
      });
      collectionsReport[collectionName] = added;
    };

    const settingsPayload = { ...DEFAULT_CMS_SETTINGS, lastUpdated: nowIso };
    await Promise.all([
      queueCollection("system_settings", [{ docId: "portal_config", payload: settingsPayload }]),
      queueCollection("cms_settings", [{ docId: "global_config", payload: settingsPayload }]),
      queueCollection("cms_commander", [{ docId: "commander_profile", payload: DEFAULT_CMS_COMMANDER }]),
      queueCollection(
        "cms_content",
        DEFAULT_UNIVERSAL_TEXT_ITEMS.map((item) => ({ docId: item.id, payload: item }))
      ),
      queueCollection(
        "cms_sections",
        DEFAULT_CMS_SECTIONS.map((sec) => ({ docId: sec.id, payload: sec }))
      ),
      queueCollection(
        "cms_cadets",
        DEFAULT_CMS_CADETS.map((c) => ({ docId: c.id, payload: c }))
      ),
      queueCollection(
        "cms_incharges",
        DEFAULT_CMS_INCHARGES.map((i) => ({ docId: i.id, payload: i }))
      ),
      queueCollection(
        "cms_notices",
        DEFAULT_CMS_NOTICES.map((n) => ({ docId: n.id, payload: n }))
      ),
      queueCollection(
        "cms_activities",
        DEFAULT_CMS_ACTIVITIES.map((a) => ({ docId: a.id, payload: a }))
      ),
      queueCollection(
        "cms_gallery",
        DEFAULT_CMS_GALLERY.map((g) => ({ docId: g.id, payload: g }))
      ),
    ]);

    const CHUNK_SIZE = 350;
    for (let i = 0; i < pendingWrites.length; i += CHUNK_SIZE) {
      const batch = writeBatch(db);
      const chunk = pendingWrites.slice(i, i + CHUNK_SIZE);
      chunk.forEach(({ ref, data }) => {
        batch.set(ref, data, { merge: true });
      });
      await batch.commit();
    }

    this.notifySyncOk();
    return { seededCount: pendingWrites.length, collections: collectionsReport };
  }

  static async resetToDefault(): Promise<void> {
    this.invalidateServerStateCache();
    this.invalidateSliceCache();
    localStorage.removeItem(LS_SETTINGS_KEY);
    localStorage.removeItem(LS_CONTENT_KEY);
    localStorage.removeItem(LS_SECTIONS_KEY);
    localStorage.removeItem(LS_CADETS_KEY);
    localStorage.removeItem(LS_INCHARGES_KEY);
    localStorage.removeItem(LS_COMMANDER_KEY);
    localStorage.removeItem(LS_NOTICES_KEY);
    localStorage.removeItem(LS_ACTIVITIES_KEY);
    localStorage.removeItem(LS_GALLERY_KEY);

    const serverOk = await this.syncSliceToServer({ reset: true });

    await this.commitFirestoreWrite("resetToDefault", "cms_settings/global_config", serverOk, async () => {
      await this.seedAllDefaultsToFirestore(true);
    });
  }
}
