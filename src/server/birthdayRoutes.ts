import type express from "express";
import fs from "fs";
import path from "path";
import { buildHistoricalCentralCadetsSeed } from "../data/historicalCadetsSeed";
import {
  extractBirthdayDataFromHtml,
  extractEligibleBirthdayCadetsFromCollections,
} from "../lib/birthdayHtmlGenerator";
import {
  BIRTHDAY_REMINDER_MILESTONES,
  type AdminBirthdayReminder,
  type AdminBirthdayRemindersResponse,
  type BirthdayReminderMilestone,
  type PublicBirthdayCadet,
  type UpcomingBirthdayPreview,
  computeUpcomingBirthdayInfo,
  formatRemainingDaysLabel,
  getDhakaDateParts,
  isBirthdayOnDhakaDate,
  sanitizeBirthdayPhotoUrl,
} from "../lib/cadetBirthday";
import type { CentralCadetRecord } from "../types/centralCadet";
import {
  getExistingBirthdayHtmlMeta,
  readExistingBirthdayCardHtml,
  syncBirthdayHtmlFromDiskStores,
  syncBirthdayHtmlSnapshot,
} from "./birthdayHtmlStore";

export interface RegisterBirthdayRoutesParams {
  app: express.Express;
  dataRootDir: string;
  requireAuth: (allowedRoles?: string[]) => express.RequestHandler;
  rateLimit: (windowMs: number, maxRequests: number) => express.RequestHandler;
  verifySameOriginMutation: (req: express.Request) => boolean;
  safeCleanText: (input: unknown, maxLen?: number) => string;
  fullAdminRoles: string[];
  readCadetSystemStore: () => any;
}

interface BirthdayRemindersStore {
  reminders: AdminBirthdayReminder[];
  lastEvaluatedDhakaDate: string;
  lastEvaluatedAt: string;
}

interface NormalizedEligibleCadet extends PublicBirthdayCadet {
  dedupKey: string;
  cadetRecordId: string;
}

function emptyRemindersStore(): BirthdayRemindersStore {
  return {
    reminders: [],
    lastEvaluatedDhakaDate: "",
    lastEvaluatedAt: "",
  };
}

export function registerBirthdayRoutes(params: RegisterBirthdayRoutesParams) {
  const {
    app,
    dataRootDir,
    requireAuth,
    rateLimit,
    verifySameOriginMutation,
    safeCleanText,
    fullAdminRoles,
    readCadetSystemStore,
  } = params;

  const CENTRAL_CADETS_FILE = path.join(dataRootDir, "central-cadets.json");
  const DELETED_ACCOUNTS_FILE = path.join(dataRootDir, "deleted-accounts.json");
  const BIRTHDAY_REMINDERS_FILE = path.join(dataRootDir, "birthday-reminders.json");

  function readDeletedAccountsRaw(): any[] {
    try {
      if (fs.existsSync(DELETED_ACCOUNTS_FILE)) {
        const parsed = JSON.parse(fs.readFileSync(DELETED_ACCOUNTS_FILE, "utf8"));
        return Array.isArray(parsed) ? parsed : [];
      }
    } catch {
      // Ignore unreadable archive
    }
    return [];
  }

  function readCentralRecordsSafe(): CentralCadetRecord[] {
    try {
      if (fs.existsSync(CENTRAL_CADETS_FILE)) {
        const parsed = JSON.parse(fs.readFileSync(CENTRAL_CADETS_FILE, "utf8"));
        if (Array.isArray(parsed?.records) && parsed.records.length > 0) {
          return parsed.records as CentralCadetRecord[];
        }
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed as CentralCadetRecord[];
        }
      }
    } catch {
      // Fall back to seed if file unreadable/missing
    }
    return buildHistoricalCentralCadetsSeed();
  }

  function readRemindersStore(): BirthdayRemindersStore {
    try {
      if (fs.existsSync(BIRTHDAY_REMINDERS_FILE)) {
        const parsed = JSON.parse(fs.readFileSync(BIRTHDAY_REMINDERS_FILE, "utf8"));
        if (parsed && Array.isArray(parsed.reminders)) {
          return {
            reminders: parsed.reminders,
            lastEvaluatedDhakaDate: String(parsed.lastEvaluatedDhakaDate || ""),
            lastEvaluatedAt: String(parsed.lastEvaluatedAt || ""),
          };
        }
      }
    } catch {
      // Ignore corrupt file and reset cleanly
    }
    return emptyRemindersStore();
  }

  function writeRemindersStore(store: BirthdayRemindersStore) {
    try {
      fs.mkdirSync(dataRootDir, { recursive: true });
      const tmp = `${BIRTHDAY_REMINDERS_FILE}.tmp-${process.pid}`;
      fs.writeFileSync(tmp, JSON.stringify(store, null, 2), "utf8");
      fs.renameSync(tmp, BIRTHDAY_REMINDERS_FILE);
    } catch (err) {
      console.warn("[BIRTHDAY REMINDERS] Failed to write store:", err);
    }
  }

  function collectEligibleCadets(): NormalizedEligibleCadet[] {
    const centralRecords = readCentralRecordsSafe();
    const systemStore = readCadetSystemStore() || {};
    const deletedAccounts = readDeletedAccountsRaw();
    const projected = extractEligibleBirthdayCadetsFromCollections({
      centralRecords,
      cadetProfiles: Array.isArray(systemStore.cadetProfiles) ? systemStore.cadetProfiles : [],
      userProfiles: Array.isArray(systemStore.userProfiles) ? systemStore.userProfiles : [],
      users: Array.isArray(systemStore.users) ? systemStore.users : [],
      deletedAccounts,
      fallbackCentralRecords: buildHistoricalCentralCadetsSeed(),
    });
    return projected.map((c) => ({
      ...c,
      dedupKey: `CN:${String(c.cadetNumber || c.id).trim().toUpperCase()}`,
      cadetRecordId: c.id,
    }));
  }

  function toPublicBirthdayCadet(c: NormalizedEligibleCadet): PublicBirthdayCadet {
    // STRICTLY NON-PII projection: never include birth year, raw DOB, email, phone, address, NID, or parent names
    return {
      id: c.cadetRecordId,
      fullName: c.fullName,
      banglaName: c.banglaName || undefined,
      cadetNumber: c.cadetNumber,
      wing: c.wing,
      platoon: c.platoon,
      designation: c.designation,
      rank: c.rank,
      institution: c.institution,
      isFormerCadet: c.isFormerCadet,
      photoUrl: sanitizeBirthdayPhotoUrl(c.photoUrl),
      birthMonth: c.birthMonth,
      birthDay: c.birthDay,
    };
  }

  function evaluateAndPersistBirthdayReminders(now: Date = new Date()): AdminBirthdayRemindersResponse {
    const dhaka = getDhakaDateParts(now);
    const eligibleCadets = collectEligibleCadets();
    const store = readRemindersStore();

    // Remove reminders whose birthday occurrence already passed in Asia/Dhaka
    const activeReminders = store.reminders.filter((r) => String(r.birthdayDateIso || "") >= dhaka.isoDate);
    const existingDedupKeys = new Set(activeReminders.map((r) => r.dedupKey));
    let dirty = activeReminders.length !== store.reminders.length;

    const upcomingWeek: UpcomingBirthdayPreview[] = [];

    for (const cadet of eligibleCadets) {
      const upcoming = computeUpcomingBirthdayInfo(cadet.birthMonth, cadet.birthDay, dhaka);

      if (upcoming.daysRemaining >= 0 && upcoming.daysRemaining <= 7) {
        upcomingWeek.push({
          cadetRecordId: cadet.cadetRecordId,
          cadetNumber: cadet.cadetNumber,
          cadetName: cadet.fullName,
          banglaName: cadet.banglaName || undefined,
          wing: cadet.wing,
          platoon: cadet.platoon,
          rank: cadet.rank,
          isFormerCadet: cadet.isFormerCadet,
          birthdayDateIso: upcoming.occurrenceIso,
          birthdayDateFormatted: upcoming.formattedDateDDMonthYYYY,
          remainingDays: upcoming.daysRemaining,
          photoUrl: cadet.photoUrl,
        });
      }

      if (
        (BIRTHDAY_REMINDER_MILESTONES as readonly number[]).includes(upcoming.daysRemaining)
      ) {
        const milestone = upcoming.daysRemaining as BirthdayReminderMilestone;
        const dedupKey = `${cadet.dedupKey}::${upcoming.occurrenceIso}::${milestone}`;

        if (!existingDedupKeys.has(dedupKey)) {
          const safeIdSuffix = cadet.cadetNumber.replace(/[^a-zA-Z0-9_-]/g, "");
          const id = `bday_${safeIdSuffix}_${upcoming.occurrenceIso}_${milestone}d`;
          const remainingText = formatRemainingDaysLabel(milestone);
          const title =
            milestone === 0
              ? `Upcoming Birthday Reminder · Today`
              : `Upcoming Birthday Reminder`;
          const message =
            milestone === 0
              ? `${cadet.fullName} (Cadet No: ${cadet.cadetNumber}) celebrates their birthday today (${upcoming.formattedDateDDMonthYYYY}). Home page Birthday Wishes are live automatically.`
              : `${cadet.fullName} (Cadet No: ${cadet.cadetNumber}) has an upcoming birthday on ${upcoming.formattedDateDDMonthYYYY} (${remainingText} remaining).`;

          activeReminders.unshift({
            id,
            dedupKey,
            cadetRecordId: cadet.cadetRecordId,
            cadetNumber: cadet.cadetNumber,
            cadetName: cadet.fullName,
            banglaName: cadet.banglaName || undefined,
            wing: cadet.wing,
            platoon: cadet.platoon,
            rank: cadet.rank,
            isFormerCadet: cadet.isFormerCadet,
            birthdayDateIso: upcoming.occurrenceIso,
            birthdayDateFormatted: upcoming.formattedDateDDMonthYYYY,
            milestoneDays: milestone,
            remainingDays: milestone,
            photoUrl: cadet.photoUrl,
            title,
            message,
            isRead: false,
            createdAt: now.toISOString(),
            dhakaDateTriggered: dhaka.isoDate,
          });
          existingDedupKeys.add(dedupKey);
          dirty = true;
        }
      }
    }

    // Recompute live remainingDays for display accuracy & sort nearest first
    const cadetByNumber = new Map(eligibleCadets.map((c) => [c.cadetNumber, c]));
    const hydratedReminders = activeReminders
      .map((r) => {
        const currentCadet = cadetByNumber.get(r.cadetNumber);
        let liveRemaining = r.remainingDays;
        if (currentCadet) {
          const up = computeUpcomingBirthdayInfo(
            currentCadet.birthMonth,
            currentCadet.birthDay,
            dhaka
          );
          if (up.occurrenceIso === r.birthdayDateIso) {
            liveRemaining = up.daysRemaining;
          }
        }
        return {
          ...r,
          photoUrl: currentCadet?.photoUrl || r.photoUrl || "",
          remainingDays: Math.max(0, liveRemaining),
        };
      })
      .sort((a, b) => {
        if (a.remainingDays !== b.remainingDays) return a.remainingDays - b.remainingDays;
        if (a.milestoneDays !== b.milestoneDays) return a.milestoneDays - b.milestoneDays;
        return a.cadetName.localeCompare(b.cadetName);
      });

    upcomingWeek.sort((a, b) => {
      if (a.remainingDays !== b.remainingDays) return a.remainingDays - b.remainingDays;
      return a.cadetName.localeCompare(b.cadetName);
    });

    if (dirty || store.lastEvaluatedDhakaDate !== dhaka.isoDate) {
      writeRemindersStore({
        reminders: hydratedReminders.slice(0, 500),
        lastEvaluatedDhakaDate: dhaka.isoDate,
        lastEvaluatedAt: now.toISOString(),
      });
    }

    return {
      dhakaDate: dhaka.isoDate,
      unreadCount: hydratedReminders.filter((r) => !r.isRead).length,
      reminders: hydratedReminders,
      upcomingWeek,
    };
  }

  // Static HTML Serving Endpoint (ZERO database / Firebase queries on visitor page load!)
  const rawBase = (process.env.VITE_BASE_PATH || "/").trim().replace(/^\/+|\/+$/g, "");
  const basePrefix = rawBase ? `/${rawBase}` : "";
  const htmlMountPaths = basePrefix ? ["", basePrefix] : [""];

  for (const prefix of htmlMountPaths) {
    app.get(`${prefix}/birthday-card.html`, (_req, res) => {
      let html = readExistingBirthdayCardHtml(dataRootDir);
      if (!html) {
        html = syncBirthdayHtmlFromDiskStores(dataRootDir, {
          source: "lazy_initial_html",
        }).html;
      }
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.setHeader("Cache-Control", "no-cache, must-revalidate");
      return res.send(html);
    });
  }

  // Public Non-PII Endpoint (reads pre-converted HTML snapshot first; zero DB requirement)
  app.get("/api/public/cadet-birthdays", rateLimit(5 * 60 * 1000, 180), (_req, res) => {
    res.setHeader("Cache-Control", "no-store, max-age=0");
    const dhaka = getDhakaDateParts();
    let html = readExistingBirthdayCardHtml(dataRootDir);
    if (!html) {
      html = syncBirthdayHtmlFromDiskStores(dataRootDir, { source: "server_snapshot" }).html;
    }
    const extracted = extractBirthdayDataFromHtml(html);
    const eligibleCadets: PublicBirthdayCadet[] = extracted
      ? extracted.cadets
      : collectEligibleCadets().map(toPublicBirthdayCadet);

    const birthdays = eligibleCadets
      .filter((c) => isBirthdayOnDhakaDate(c.birthMonth, c.birthDay, dhaka))
      .sort((a, b) => a.cadetNumber.localeCompare(b.cadetNumber) || a.fullName.localeCompare(b.fullName));

    return res.json({
      dhakaDate: dhaka.isoDate,
      count: birthdays.length,
      birthdays,
      source: "birthday_card_html",
      generatedAt: extracted?.metadata?.generatedAt || null,
    });
  });

  // Admin: Birthday Card HTML Status & Database/Firebase -> HTML Conversion
  app.get("/api/admin/birthdays/html-status", requireAuth(fullAdminRoles), (_req, res) => {
    res.setHeader("Cache-Control", "no-store, max-age=0");
    let html = readExistingBirthdayCardHtml(dataRootDir);
    if (!html) {
      html = syncBirthdayHtmlFromDiskStores(dataRootDir, { source: "admin_status_init" }).html;
    }
    const extracted = extractBirthdayDataFromHtml(html);
    const dhaka = getDhakaDateParts();
    const todayCount = (extracted?.cadets || []).filter((c) =>
      isBirthdayOnDhakaDate(c.birthMonth, c.birthDay, dhaka)
    ).length;

    return res.json({
      dhakaDate: dhaka.isoDate,
      todayCount,
      metadata: extracted?.metadata || getExistingBirthdayHtmlMeta(dataRootDir),
      htmlPath: "/birthday-card.html",
    });
  });

  app.post(
    "/api/admin/birthdays/convert-html",
    rateLimit(5 * 60 * 1000, 60),
    requireAuth(fullAdminRoles),
    (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      const body = req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {};
      const source = safeCleanText(body.source || "firebase_direct_sync", 80) || "firebase_direct_sync";
      const versionTag = safeCleanText(body.versionTag || "", 60) || undefined;
      const forceWrite = Boolean(body.forceWrite);

      const cols = body.collections && typeof body.collections === "object" ? body.collections : null;
      let result;
      if (cols) {
        const centralRecords = Array.isArray(cols.centralRecords) ? cols.centralRecords : [];
        const cadetProfiles = Array.isArray(cols.cadetProfiles) ? cols.cadetProfiles : [];
        const userProfiles = Array.isArray(cols.userProfiles) ? cols.userProfiles : [];
        const users = Array.isArray(cols.users) ? cols.users : [];
        result = syncBirthdayHtmlSnapshot(dataRootDir, {
          centralRecords,
          cadetProfiles,
          userProfiles,
          users,
          deletedAccounts: readDeletedAccountsRaw(),
          source,
          versionTag,
          forceWrite,
        });
      } else {
        result = syncBirthdayHtmlFromDiskStores(dataRootDir, {
          source,
          versionTag,
          forceWrite,
        });
      }

      return res.json({
        success: true,
        updated: result.updated,
        metadata: result.metadata,
        totalEligibleCadets: result.metadata.totalEligibleCadets,
        htmlPath: "/birthday-card.html",
      });
    }
  );

  // Admin Informational Birthday Reminders Endpoint
  app.get("/api/admin/birthdays/reminders", requireAuth(fullAdminRoles), (_req, res) => {
    res.setHeader("Cache-Control", "no-store, max-age=0");
    const result = evaluateAndPersistBirthdayReminders();
    return res.json(result);
  });

  app.patch(
    "/api/admin/birthdays/reminders/:id/read",
    requireAuth(fullAdminRoles),
    (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      const targetId = safeCleanText(req.params.id, 180).trim();
      if (!targetId) {
        return res.status(400).json({ error: "Reminder ID is required" });
      }
      const store = readRemindersStore();
      let found = false;
      store.reminders = store.reminders.map((r) => {
        if (r.id === targetId) {
          found = true;
          return { ...r, isRead: true };
        }
        return r;
      });
      if (found) {
        writeRemindersStore(store);
      }
      return res.json({ success: true, id: targetId, isRead: true });
    }
  );

  app.post(
    "/api/admin/birthdays/reminders/read-all",
    requireAuth(fullAdminRoles),
    (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      const store = readRemindersStore();
      store.reminders = store.reminders.map((r) => ({ ...r, isRead: true }));
      writeRemindersStore(store);
      return res.json({ success: true });
    }
  );

  // Initialize pre-converted birthday-card.html & automatic reminders on startup
  try {
    syncBirthdayHtmlFromDiskStores(dataRootDir, { source: "server_startup" });
  } catch (err) {
    console.warn("[BIRTHDAY HTML] Initial HTML generation skipped:", err);
  }
  try {
    evaluateAndPersistBirthdayReminders();
  } catch (err) {
    console.warn("[BIRTHDAY REMINDERS] Initial evaluation skipped:", err);
  }
  const timer = setInterval(() => {
    try {
      evaluateAndPersistBirthdayReminders();
    } catch {
      // Non-fatal periodic check
    }
  }, 30 * 60 * 1000);
  if (typeof timer.unref === "function") {
    timer.unref();
  }

  return {
    evaluateAndPersistBirthdayReminders,
    collectEligibleCadets,
  };
}
