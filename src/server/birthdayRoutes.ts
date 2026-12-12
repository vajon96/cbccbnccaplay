import type express from "express";
import fs from "fs";
import path from "path";
import { buildHistoricalCentralCadetsSeed } from "../data/historicalCadetsSeed";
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
  parseBirthMonthDay,
  sanitizeBirthdayPhotoUrl,
} from "../lib/cadetBirthday";
import type { CentralCadetRecord } from "../types/centralCadet";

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

interface NormalizedEligibleCadet {
  dedupKey: string;
  cadetRecordId: string;
  cadetNumber: string;
  fullName: string;
  banglaName: string;
  wing: string;
  platoon: string;
  rank: string;
  designation: string;
  institution: string;
  isFormerCadet: boolean;
  photoUrl: string;
  birthMonth: number;
  birthDay: number;
}

function emptyRemindersStore(): BirthdayRemindersStore {
  return {
    reminders: [],
    lastEvaluatedDhakaDate: "",
    lastEvaluatedAt: "",
  };
}

function isIneligibleStatus(statusRaw?: string | null): boolean {
  const s = String(statusRaw || "").trim();
  if (!s) return false;
  return /\b(suspended|inactive|rejected|removed|cancelled|deleted|banned)\b/i.test(s);
}

function normalizePhotoCandidate(urlRaw?: string | null): string {
  const cleaned = sanitizeBirthdayPhotoUrl(urlRaw);
  if (!cleaned) return "";
  if (cleaned.startsWith("/api/media/private/") || cleaned.startsWith("private/")) {
    return "";
  }
  return cleaned;
}

function buildDesignation(params: {
  wing?: string;
  platoon?: string;
  rank?: string;
  batch?: string;
  isFormerCadet: boolean;
}): { wing: string; platoon: string; designation: string } {
  const wing = String(params.wing || "").trim() || "Army Wing";
  const rawPlatoon = String(params.platoon || "").trim();
  const batch = String(params.batch || "").trim();
  const platoon =
    rawPlatoon ||
    (batch ? `Cox's Bazar City College BNCC Platoon (${batch})` : "Cox's Bazar City College BNCC Platoon");
  const rank = String(params.rank || "").trim();

  const parts = [
    rank && !/^cadet$/i.test(rank) ? rank : params.isFormerCadet ? "Ex-Cadet" : "Cadet",
    wing,
    rawPlatoon || "CBCC BNCC Platoon",
  ].filter(Boolean);

  return {
    wing,
    platoon,
    designation: Array.from(new Set(parts)).join(" · "),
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

  function readDeletedIdentifiers(): {
    deletedUids: Set<string>;
    deletedRecordIds: Set<string>;
  } {
    const deletedUids = new Set<string>();
    const deletedRecordIds = new Set<string>();
    try {
      if (fs.existsSync(DELETED_ACCOUNTS_FILE)) {
        const parsed = JSON.parse(fs.readFileSync(DELETED_ACCOUNTS_FILE, "utf8"));
        if (Array.isArray(parsed)) {
          for (const entry of parsed) {
            if (entry?.uid) deletedUids.add(String(entry.uid).trim());
            if (entry?.applicantId) deletedUids.add(String(entry.applicantId).trim());
            if (entry?.centralRecordId) deletedRecordIds.add(String(entry.centralRecordId).trim());
            if (entry?.targetRecordId) deletedRecordIds.add(String(entry.targetRecordId).trim());
          }
        }
      }
    } catch {
      // Ignore unreadable archive
    }
    return { deletedUids, deletedRecordIds };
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
    const cadetProfiles: any[] = Array.isArray(systemStore.cadetProfiles)
      ? systemStore.cadetProfiles
      : [];
    const users: any[] = Array.isArray(systemStore.users) ? systemStore.users : [];
    const userProfiles: any[] = Array.isArray(systemStore.userProfiles)
      ? systemStore.userProfiles
      : [];

    const { deletedUids, deletedRecordIds } = readDeletedIdentifiers();

    const userByUid = new Map<string, any>();
    for (const u of users) {
      if (u?.uid) userByUid.set(String(u.uid).trim(), u);
    }
    const userProfileByUid = new Map<string, any>();
    for (const up of userProfiles) {
      if (up?.uid) userProfileByUid.set(String(up.uid).trim(), up);
    }
    const cadetProfileByUid = new Map<string, any>();
    const cadetProfileByRecordId = new Map<string, any>();
    const cadetProfileByNumber = new Map<string, any>();
    for (const cp of cadetProfiles) {
      if (cp?.userId) cadetProfileByUid.set(String(cp.userId).trim(), cp);
      if (cp?.centralRecordId) cadetProfileByRecordId.set(String(cp.centralRecordId).trim(), cp);
      for (const num of [cp?.currentProfileCadetNumber, cp?.officialCadetNumber, cp?.cadetNumber]) {
        const cleanNum = String(num || "").trim().toUpperCase();
        if (cleanNum) cadetProfileByNumber.set(cleanNum, cp);
      }
    }

    const dedupMap = new Map<string, NormalizedEligibleCadet>();

    for (const rec of centralRecords) {
      const recId = String(rec?.internalRecordId || "").trim();
      const rawNumber = String(
        rec?.linkedProfileCadetNumber || rec?.officialCadetNumber || rec?.cadetNumber || ""
      ).trim();
      if (!recId || !rawNumber) continue;
      if (deletedRecordIds.has(recId)) continue;
      if (rec.claimedByUserId && deletedUids.has(String(rec.claimedByUserId).trim())) continue;
      if (isIneligibleStatus(rec.currentOrFormerStatus)) continue;

      const linkedUid = String(rec.claimedByUserId || "").trim();
      const linkedUser = linkedUid ? userByUid.get(linkedUid) : undefined;
      if (
        linkedUser &&
        (linkedUser.isActive === false || isIneligibleStatus(linkedUser.accountStatus))
      ) {
        continue;
      }

      const linkedCp =
        cadetProfileByRecordId.get(recId) ||
        (linkedUid ? cadetProfileByUid.get(linkedUid) : undefined) ||
        cadetProfileByNumber.get(rawNumber.toUpperCase());

      if (linkedCp && isIneligibleStatus(linkedCp.cadetStatus)) {
        continue;
      }

      const linkedUp = linkedUid ? userProfileByUid.get(linkedUid) : undefined;
      const parsedDob = parseBirthMonthDay(
        rec.dateOfBirth || linkedUp?.dob || linkedUser?.dob || "",
        rec.allDatesOfBirth
      );
      if (!parsedDob) continue;

      const fullName = String(linkedCp?.fullNameEnglish || rec.fullName || "").trim();
      if (!fullName) continue;

      const rejectedPhoto = rec.photoApprovalStatus === "REJECTED";
      const photoCandidate =
        (!rejectedPhoto && normalizePhotoCandidate(linkedCp?.photoUrl)) ||
        (!rejectedPhoto && normalizePhotoCandidate(rec.currentPhotoUrl)) ||
        normalizePhotoCandidate(rec.originalPhotoUrl) ||
        normalizePhotoCandidate(rec.profilePhotoUrl) ||
        normalizePhotoCandidate(linkedUp?.photoURL) ||
        "";

      const isFormer =
        typeof linkedCp?.cadetStatus === "string"
          ? linkedCp.cadetStatus === "Ex-Cadet"
          : Boolean(rec.isFormerCadet);

      const desig = buildDesignation({
        wing: linkedCp?.wing || rec.wing,
        platoon: linkedCp?.platoon || rec.platoonResponsibility,
        rank: linkedCp?.currentRank || rec.rank,
        batch: rec.batch,
        isFormerCadet: isFormer,
      });

      const canonicalKey = `CN:${String(rec.officialCadetNumber || rec.cadetNumber || recId)
        .trim()
        .toUpperCase()}`;

      if (!dedupMap.has(canonicalKey)) {
        dedupMap.set(canonicalKey, {
          dedupKey: canonicalKey,
          cadetRecordId: recId,
          cadetNumber: rawNumber,
          fullName,
          banglaName: String(linkedCp?.fullNameBangla || rec.banglaName || "").trim(),
          wing: desig.wing,
          platoon: desig.platoon,
          rank: String(linkedCp?.currentRank || rec.rank || (isFormer ? "Ex-Cadet" : "Cadet")).trim(),
          designation: desig.designation,
          institution: String(linkedCp?.institution || rec.institution || "Cox's Bazar City College").trim(),
          isFormerCadet: isFormer,
          photoUrl: photoCandidate,
          birthMonth: parsedDob.birthMonth,
          birthDay: parsedDob.birthDay,
        });
      }
    }

    // Also include active/ex-cadet profiles synced directly without a central record yet
    for (const cp of cadetProfiles) {
      const uid = String(cp?.userId || "").trim();
      if (!uid || deletedUids.has(uid)) continue;
      if (isIneligibleStatus(cp?.cadetStatus)) continue;
      if (cp?.cadetStatus !== "Active Cadet" && cp?.cadetStatus !== "Ex-Cadet") continue;

      const rawNumber = String(
        cp?.currentProfileCadetNumber || cp?.officialCadetNumber || cp?.cadetNumber || ""
      ).trim();
      if (!rawNumber) continue;

      const canonicalKey = `CN:${String(cp?.officialCadetNumber || cp?.cadetNumber || uid)
        .trim()
        .toUpperCase()}`;
      if (dedupMap.has(canonicalKey)) continue;

      const user = userByUid.get(uid);
      if (user && (user.isActive === false || isIneligibleStatus(user.accountStatus))) {
        continue;
      }
      const up = userProfileByUid.get(uid);
      const parsedDob = parseBirthMonthDay(cp?.dateOfBirth || up?.dob || user?.dob || "");
      if (!parsedDob) continue;

      const fullName = String(cp?.fullNameEnglish || up?.fullNameEnglish || user?.displayName || "").trim();
      if (!fullName) continue;

      const isFormer = cp.cadetStatus === "Ex-Cadet";
      const desig = buildDesignation({
        wing: cp?.wing,
        platoon: cp?.platoon,
        rank: cp?.currentRank,
        isFormerCadet: isFormer,
      });

      dedupMap.set(canonicalKey, {
        dedupKey: canonicalKey,
        cadetRecordId: String(cp?.centralRecordId || cp?.id || uid),
        cadetNumber: rawNumber,
        fullName,
        banglaName: String(cp?.fullNameBangla || up?.fullNameBangla || "").trim(),
        wing: desig.wing,
        platoon: desig.platoon,
        rank: String(cp?.currentRank || (isFormer ? "Ex-Cadet" : "Cadet")).trim(),
        designation: desig.designation,
        institution: String(cp?.institution || up?.institution || "Cox's Bazar City College").trim(),
        isFormerCadet: isFormer,
        photoUrl:
          normalizePhotoCandidate(cp?.photoUrl) ||
          normalizePhotoCandidate(cp?.originalPhotoUrl) ||
          normalizePhotoCandidate(up?.photoURL) ||
          "",
        birthMonth: parsedDob.birthMonth,
        birthDay: parsedDob.birthDay,
      });
    }

    return Array.from(dedupMap.values());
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
      photoUrl: c.photoUrl,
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

  // Public Non-PII Endpoint for Home Page Birthday Wishes
  app.get("/api/public/cadet-birthdays", rateLimit(5 * 60 * 1000, 180), (_req, res) => {
    res.setHeader("Cache-Control", "no-store, max-age=0");
    const dhaka = getDhakaDateParts();
    const eligibleCadets = collectEligibleCadets();
    const birthdays = eligibleCadets
      .filter((c) => isBirthdayOnDhakaDate(c.birthMonth, c.birthDay, dhaka))
      .sort((a, b) => a.cadetNumber.localeCompare(b.cadetNumber) || a.fullName.localeCompare(b.fullName))
      .map(toPublicBirthdayCadet);

    return res.json({
      dhakaDate: dhaka.isoDate,
      count: birthdays.length,
      birthdays,
    });
  });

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

  // Run automatic server-side evaluation on startup & every 30 minutes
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
