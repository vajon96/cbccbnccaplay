import type express from "express";
import fs from "fs";
import path from "path";
import crypto from "crypto";
import { buildHistoricalCentralCadetsSeed } from "../data/historicalCadetsSeed";
import {
  cleanRawCell,
  computeMissingFields,
  detectDuplicateFlags,
  maskEmailForPreview,
  normalizeLookupToken,
  previewImportBatch,
} from "../lib/centralCadetImport";
import {
  CadetClaimRequest,
  CadetImportLog,
  CadetNumberHistoryEntry,
  CadetPhotoHistoryEntry,
  CadetProfileLink,
  CadetRecordHistoryEntry,
  CentralCadetBackup,
  CentralCadetOverviewStats,
  CentralCadetRecord,
  MaskedCadetSearchResult,
  PhotoApprovalStatus,
  PhotoHistoryType,
} from "../types/centralCadet";

export interface SavedCadetPhotoResult {
  ok: true;
  photoUrl: string;
  storageReference: string;
  fileName: string;
  sizeBytes: number;
  mimeType: string;
}

export type SaveCadetPhotoFn = (params: {
  userId: string;
  fileName: string;
  mimeType: string;
  dataBase64: string;
}) => SavedCadetPhotoResult | { ok: false; error: string };

export interface CentralCadetStore {
  records: CentralCadetRecord[];
  claims: CadetClaimRequest[];
  importLogs: CadetImportLog[];
  history: CadetRecordHistoryEntry[];
  backups: CentralCadetBackup[];
  profileLinks: CadetProfileLink[];
  photoHistory: CadetPhotoHistoryEntry[];
}

export interface RegisterCentralCadetRoutesParams {
  app: express.Express;
  dataRootDir: string;
  requireAuth: (allowedRoles?: string[]) => express.RequestHandler;
  rateLimit: (windowMs: number, maxRequests: number) => express.RequestHandler;
  verifySameOriginMutation: (req: express.Request) => boolean;
  safeCleanText: (input: unknown, maxLen?: number) => string;
  fullAdminRoles: string[];
  readCadetSystemStore: () => any;
  writeCadetSystemStore: (store: any) => void;
  makePermanentUserId: (uid: string) => string;
  makeCadetSystemAuditEntry: (params: any) => any;
  buildPublicCadetProjection: (cadet: any) => any;
  saveCadetPhoto?: SaveCadetPhotoFn;
}

function emptyCentralStore(): CentralCadetStore {
  return {
    records: [],
    claims: [],
    importLogs: [],
    history: [],
    backups: [],
    profileLinks: [],
    photoHistory: [],
  };
}

function normalizeDobComparable(dob: string): string {
  const clean = cleanRawCell(dob).replace(/\./g, "/").replace(/-/g, "/");
  const match = clean.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (!match) return clean.toLowerCase();
  const d = match[1].padStart(2, "0");
  const m = match[2].padStart(2, "0");
  const y = match[3].length === 2 ? `20${match[3]}` : match[3];
  return `${d}/${m}/${y}`;
}

function compareTextMatch(submitted: string | undefined, expected: string | undefined): boolean | null {
  const sub = normalizeLookupToken(submitted || "");
  const exp = normalizeLookupToken(expected || "");
  if (!sub || !exp) return null;
  if (sub === exp) return true;
  if (exp.includes(sub) && sub.length >= 4) return true;
  if (sub.includes(exp) && exp.length >= 4) return true;
  return false;
}

function evaluateVerificationDetails(
  record: CentralCadetRecord,
  verification?: {
    fatherName?: string;
    motherName?: string;
    dateOfBirth?: string;
    batch?: string;
    exCadetNumber?: string;
  }
) {
  const fatherMatched = compareTextMatch(verification?.fatherName, record.fatherName);
  const motherMatched = compareTextMatch(verification?.motherName, record.motherName);

  let dobMatched: boolean | null = null;
  const subDob = cleanRawCell(verification?.dateOfBirth);
  const existingDobs = Array.isArray(record.allDatesOfBirth) ? record.allDatesOfBirth : [];
  if (subDob && (existingDobs.length > 0 || record.dateOfBirth)) {
    const subNorm = normalizeDobComparable(subDob);
    const allNorms = [
      ...existingDobs,
      ...(record.dateOfBirth ? [record.dateOfBirth] : []),
    ].map(normalizeDobComparable);
    dobMatched = allNorms.includes(subNorm);
  }

  let batchMatched: boolean | null = null;
  const subBatch = cleanRawCell(verification?.batch);
  if (subBatch && record.batch) {
    const sb = normalizeLookupToken(subBatch);
    const rb = normalizeLookupToken(record.batch);
    batchMatched = rb.includes(sb) || sb.includes(rb);
  }

  let exCadetMatched: boolean | null = null;
  const subEx = cleanRawCell(verification?.exCadetNumber).toUpperCase();
  if (subEx && record.exCadetNumber) {
    exCadetMatched = subEx === cleanRawCell(record.exCadetNumber).toUpperCase();
  }

  const checks = [fatherMatched, motherMatched, dobMatched, batchMatched, exCadetMatched].filter(
    (v) => v !== null
  ) as boolean[];
  const trueCount = checks.filter(Boolean).length;
  const falseCount = checks.filter((v) => !v).length;

  let verificationHintScore: MaskedCadetSearchResult["verificationHintScore"] = "not_checked";
  let scoreLabel: "Strong Match" | "Partial Match" | "Mismatch" | "Needs Manual Check" =
    "Needs Manual Check";

  if (checks.length === 0) {
    verificationHintScore = "none";
    scoreLabel = "Needs Manual Check";
  } else if (falseCount > 0 && trueCount === 0) {
    verificationHintScore = "mismatch";
    scoreLabel = "Mismatch";
  } else if (trueCount >= 2 && falseCount === 0) {
    verificationHintScore = "strong";
    scoreLabel = "Strong Match";
  } else if (trueCount >= 1) {
    verificationHintScore = "partial";
    scoreLabel = falseCount > 0 ? "Needs Manual Check" : "Partial Match";
  }

  return {
    fatherMatched,
    motherMatched,
    dobMatched,
    batchMatched,
    exCadetMatched,
    verificationHintScore,
    scoreLabel,
  };
}

function buildMaskedPreview(
  record: CentralCadetRecord,
  matchReason: string,
  verificationHintScore: MaskedCadetSearchResult["verificationHintScore"],
  requiresManualReview: boolean
): MaskedCadetSearchResult {
  return {
    internalRecordId: record.internalRecordId,
    cadetNumber: record.cadetNumber,
    exCadetNumber: record.exCadetNumber,
    fullName: record.fullName,
    alternativeName: record.alternativeName,
    banglaName: record.banglaName,
    batch: record.batch,
    wing: record.wing,
    rank: record.rank,
    currentOrFormerStatus: record.currentOrFormerStatus,
    isFormerCadet: record.isFormerCadet,
    institution: record.institution,
    claimStatus: record.claimStatus,
    maskedEmailHint: record.emailAddress ? maskEmailForPreview(record.emailAddress) : null,
    hasFatherName: Boolean(record.fatherName),
    hasMotherName: Boolean(record.motherName),
    hasDateOfBirth: Boolean(record.dateOfBirth),
    hasHistoricalEmail: Boolean(record.emailAddress),
    verificationHintScore,
    requiresManualReview,
    matchReason,
  };
}

function buildOverviewStats(store: CentralCadetStore): CentralCadetOverviewStats {
  const batches = Array.from(
    new Set(store.records.map((r) => r.batch).filter(Boolean))
  ).sort();
  return {
    totalImportedRecords: store.records.length,
    currentCadets: store.records.filter((r) => !r.isFormerCadet).length,
    formerCadets: store.records.filter((r) => r.isFormerCadet).length,
    unclaimedRecords: store.records.filter((r) => r.claimStatus === "UNCLAIMED").length,
    pendingClaimRecords: store.records.filter((r) => r.claimStatus === "PENDING_CLAIM").length,
    claimedRecords: store.records.filter((r) => r.claimStatus === "CLAIMED").length,
    pendingVerificationClaims: store.claims.filter((c) => c.status === "PENDING_VERIFICATION")
      .length,
    manualVerificationClaims: store.claims.filter((c) => c.status === "MANUAL_VERIFICATION")
      .length,
    infoRequestedClaims: store.claims.filter((c) => c.status === "ADDITIONAL_INFO_REQUESTED")
      .length,
    approvedClaims: store.claims.filter((c) => c.status === "APPROVED").length,
    rejectedClaims: store.claims.filter((c) => c.status === "REJECTED").length,
    duplicateAlertCount: store.records.filter((r) => (r.duplicateFlags || []).length > 0).length,
    recordsWithMissingFields: store.records.filter((r) => (r.missingFields || []).length > 0)
      .length,
    photoReplacementAlerts: store.photoHistory.filter(
      (p) => p.photoType === "USER_UPLOADED" && !p.reviewedAt
    ).length,
    batches,
  };
}

export function registerCentralCadetRoutes(params: RegisterCentralCadetRoutesParams) {
  const {
    app,
    dataRootDir,
    requireAuth,
    rateLimit,
    verifySameOriginMutation,
    safeCleanText,
    fullAdminRoles,
    readCadetSystemStore,
    writeCadetSystemStore,
    makePermanentUserId,
    makeCadetSystemAuditEntry,
    buildPublicCadetProjection,
    saveCadetPhoto,
  } = params;

  const CENTRAL_CADETS_FILE = path.join(dataRootDir, "central-cadets.json");

  function getOriginalPhotoUrl(rec?: Partial<CentralCadetRecord> | null): string {
    if (!rec) return "";
    return String(
      rec.originalPhotoUrl || rec.profilePhotoUrl || rec.rawImportedFields?.["Photo File"] || ""
    ).trim();
  }

  function ensureOriginalPhotoHistoryEntry(
    store: CentralCadetStore,
    record: CentralCadetRecord,
    userIdForEntry: string
  ): boolean {
    const origUrl = getOriginalPhotoUrl(record);
    if (!origUrl) return false;
    const hasOriginal = store.photoHistory.some(
      (p) => p.cadetRecordId === record.internalRecordId && p.photoType === "ORIGINAL"
    );
    if (hasOriginal) return false;

    store.photoHistory.push({
      id: `pht_orig_${record.internalRecordId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 40)}`,
      cadetRecordId: record.internalRecordId,
      cadetNumber: record.cadetNumber,
      userId: userIdForEntry || record.claimedByUserId || "",
      previousPhotoUrl: "",
      previousPhotoRef: "",
      photoUrl: origUrl,
      storageReference: record.originalPhotoRef || "historical_import_url",
      photoType: "ORIGINAL",
      uploadedAt: record.importedAt || record.createdAt || new Date().toISOString(),
      uploadedBy: record.importedBy || "Historical Import",
      uploadedByName: record.importedBy || "Historical Import",
      fileName: origUrl.split("/").pop()?.split("?")[0] || "historical-photo.jpg",
      fileSize: 0,
      imageType: "image/jpeg",
      approvalStatus: "APPROVED",
      versionNumber: 1,
      reviewNote: `Original historical photograph (${record.dataSource || "central_import"})`,
      reviewedBy: "system",
      reviewedByName: "Central Database Import",
      reviewedAt: record.importedAt || record.createdAt || new Date().toISOString(),
    });
    return true;
  }

  function migrateStoreConsistency(store: CentralCadetStore): boolean {
    let dirty = false;
    for (let i = 0; i < store.records.length; i++) {
      const r = store.records[i];
      const orig = getOriginalPhotoUrl(r);
      const curr = String(r.currentPhotoUrl || orig || "").trim();
      const origNo = String(r.officialCadetNumber || r.cadetNumber || "").trim();
      if (
        (orig && !r.originalPhotoUrl) ||
        (curr && !r.currentPhotoUrl) ||
        (origNo && !r.officialCadetNumber)
      ) {
        store.records[i] = {
          ...r,
          officialCadetNumber: origNo || r.cadetNumber,
          originalPhotoUrl: orig || undefined,
          originalPhotoRef: r.originalPhotoRef || (orig ? "historical_import_url" : undefined),
          currentPhotoUrl: curr || undefined,
          currentPhotoRef: r.currentPhotoRef || (curr === orig && orig ? "historical_import_url" : undefined),
          photoVersion: r.photoVersion || (orig ? 1 : 0),
          photoApprovalStatus: r.photoApprovalStatus || (orig ? "APPROVED" : undefined),
        };
        dirty = true;
      }

      if (r.claimStatus === "CLAIMED" && r.claimedByUserId) {
        const hasLink = store.profileLinks.some(
          (l) =>
            l.status === "ACTIVE" &&
            (l.cadetRecordId === r.internalRecordId || l.userId === r.claimedByUserId)
        );
        if (!hasLink) {
          store.profileLinks.push({
            id: `lnk_${r.claimedByUserId}_${r.cadetNumber}`,
            userId: r.claimedByUserId,
            permanentUserId: r.claimedByPermanentUserId || makePermanentUserId(r.claimedByUserId),
            cadetRecordId: r.internalRecordId,
            cadetProfileId: r.linkedCadetProfileId || r.claimedByUserId,
            cadetNumber: r.cadetNumber,
            linkedAt: r.claimedAt || r.updatedAt || new Date().toISOString(),
            linkedBy: r.claimApprovedBy || "system",
            linkedByName: r.claimApprovedByName || "Administrator",
            status: "ACTIVE",
          });
          dirty = true;
        }
        if (ensureOriginalPhotoHistoryEntry(store, store.records[i], r.claimedByUserId)) {
          dirty = true;
        }
      }
    }

    // Merge any newly added historical seed entries (e.g. 2026 recruitment batch) without overwriting edits or deleted records
    let deletedIds = new Set<string>();
    try {
      const deletedFile = path.join(dataRootDir, "deleted-accounts.json");
      if (fs.existsSync(deletedFile)) {
        const deletedRaw = JSON.parse(fs.readFileSync(deletedFile, "utf8"));
        if (Array.isArray(deletedRaw)) {
          for (const d of deletedRaw) {
            if (d?.centralRecordId) deletedIds.add(String(d.centralRecordId));
            if (d?.targetRecordId) deletedIds.add(String(d.targetRecordId));
          }
        }
      }
    } catch {
      // Ignore unreadable deletion archive
    }

    const existingIds = new Set(store.records.map((r) => r.internalRecordId));
    const seedCandidates = buildHistoricalCentralCadetsSeed();
    const newlyAdded: CentralCadetRecord[] = [];
    for (const candidate of seedCandidates) {
      if (existingIds.has(candidate.internalRecordId)) continue;
      if (deletedIds.has(candidate.internalRecordId)) continue;
      const hydrated: CentralCadetRecord = {
        ...candidate,
        originalPhotoUrl: candidate.originalPhotoUrl || candidate.profilePhotoUrl || "",
        originalPhotoRef:
          candidate.originalPhotoRef || (candidate.profilePhotoUrl ? "historical_import_url" : ""),
        currentPhotoUrl: candidate.currentPhotoUrl || candidate.profilePhotoUrl || "",
        currentPhotoRef:
          candidate.currentPhotoRef || (candidate.profilePhotoUrl ? "historical_import_url" : ""),
        photoVersion: candidate.photoVersion ?? (candidate.profilePhotoUrl ? 1 : 0),
        photoApprovalStatus:
          candidate.photoApprovalStatus ||
          (candidate.profilePhotoUrl ? ("APPROVED" as PhotoApprovalStatus) : undefined),
      };
      store.records.push(hydrated);
      existingIds.add(hydrated.internalRecordId);
      newlyAdded.push(hydrated);
      store.history.push({
        id: `hist_${hydrated.internalRecordId}`,
        cadetRecordId: hydrated.internalRecordId,
        cadetNumber: hydrated.cadetNumber,
        action: "IMPORTED",
        actorUid: "system",
        actorName: "System Historical Import",
        source: hydrated.dataSource || "legacy_import_2026",
        details: `Imported historical record (${hydrated.batch || "Unknown Batch"}) preserving ${Object.keys(hydrated.rawImportedFields || {}).length} source fields verbatim.`,
        timestamp: hydrated.importedAt || new Date().toISOString(),
      });
      dirty = true;
    }

    if (newlyAdded.length > 0) {
      store.records = detectDuplicateFlags(store.records);
      const hasBatchLog = store.importLogs.some((l) => l.batchId === "IMP-RECRUITMENT-2026");
      const added2026 = newlyAdded.filter((r) => r.batch === "2026 Batch");
      if (added2026.length > 0 && !hasBatchLog) {
        store.importLogs.unshift({
          id: "implog_recruitment_2026",
          batchId: "IMP-RECRUITMENT-2026",
          sourceType: "legacy_import_2026",
          fileName: "CBCC BNCC 2026 Recruitment Batch (20 Cadets)",
          importedBy: "System Historical Seed (2026 Batch)",
          importedByUid: "system",
          importedAt: new Date().toISOString(),
          totalRows: added2026.length,
          insertedCount: added2026.length,
          conflictCount: 0,
          skippedCount: 0,
          conflicts: [],
        });
      }
    }

    return dirty;
  }

  function readCentralStore(): CentralCadetStore {
    const fallback = emptyCentralStore();
    try {
      if (!fs.existsSync(CENTRAL_CADETS_FILE)) {
        return seedInitialCentralStore();
      }
      const raw = fs.readFileSync(CENTRAL_CADETS_FILE, "utf8");
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") {
        return seedInitialCentralStore();
      }
      const records = Array.isArray(parsed.records) ? parsed.records : [];
      if (records.length === 0) {
        return seedInitialCentralStore();
      }
      const loaded: CentralCadetStore = {
        records,
        claims: Array.isArray(parsed.claims) ? parsed.claims : [],
        importLogs: Array.isArray(parsed.importLogs) ? parsed.importLogs : [],
        history: Array.isArray(parsed.history) ? parsed.history : [],
        backups: Array.isArray(parsed.backups) ? parsed.backups : [],
        profileLinks: Array.isArray(parsed.profileLinks) ? parsed.profileLinks : [],
        photoHistory: Array.isArray(parsed.photoHistory) ? parsed.photoHistory : [],
      };
      if (migrateStoreConsistency(loaded)) {
        try {
          writeCentralStore(loaded);
        } catch {
          // Keep migrated records in memory if storage directory is read-only
        }
      }
      return loaded;
    } catch {
      return fallback;
    }
  }

  function writeCentralStore(store: CentralCadetStore) {
    fs.mkdirSync(dataRootDir, { recursive: true });
    fs.writeFileSync(CENTRAL_CADETS_FILE, JSON.stringify(store, null, 2), "utf8");
  }

  function seedInitialCentralStore(): CentralCadetStore {
    const seededRecords = buildHistoricalCentralCadetsSeed().map((r) => ({
      ...r,
      originalPhotoUrl: r.profilePhotoUrl || "",
      originalPhotoRef: r.profilePhotoUrl ? "historical_import_url" : "",
      currentPhotoUrl: r.profilePhotoUrl || "",
      currentPhotoRef: r.profilePhotoUrl ? "historical_import_url" : "",
      photoVersion: r.profilePhotoUrl ? 1 : 0,
      photoApprovalStatus: r.profilePhotoUrl ? ("APPROVED" as PhotoApprovalStatus) : undefined,
    }));
    const nowIso = new Date().toISOString();
    const initialLog: CadetImportLog = {
      id: "implog_legacy_2026",
      batchId: "IMP-LEGACY-2026",
      sourceType: "legacy_import_2026",
      fileName: "Historical CBCC BNCC Cadets Dataset (2023, 2024, 2025 Batches)",
      importedBy: "System Historical Seed",
      importedByUid: "system",
      importedAt: nowIso,
      totalRows: seededRecords.length,
      insertedCount: seededRecords.length,
      conflictCount: 0,
      skippedCount: 0,
      conflicts: [],
    };
    const store: CentralCadetStore = {
      records: seededRecords,
      claims: [],
      importLogs: [initialLog],
      history: seededRecords.map((r) => ({
        id: `hist_${r.internalRecordId}`,
        cadetRecordId: r.internalRecordId,
        cadetNumber: r.cadetNumber,
        action: "IMPORTED",
        actorUid: "system",
        actorName: "System Historical Import",
        source: "legacy_import_2026",
        details: `Imported historical record (${r.batch || "Unknown Batch"}) preserving ${Object.keys(r.rawImportedFields).length} source fields verbatim.`,
        timestamp: nowIso,
      })),
      backups: [],
      profileLinks: [],
      photoHistory: [],
    };
    try {
      writeCentralStore(store);
    } catch {
      // Keep seeded records in memory if storage directory is read-only
    }
    return store;
  }

  // Ensure initial historical dataset is seeded once on startup without ever overwriting later edits
  readCentralStore();

  // =========================================================================
  // 1. PUBLIC / AUTHENTICATED MASKED SEARCH (Rate-Limited, Strictly Non-PII)
  // =========================================================================
  app.post("/api/central-cadets/search", rateLimit(5 * 60 * 1000, 45), (req, res) => {
    const body = req.body || {};
    const rawQuery = safeCleanText(body.query || "", 160).trim();
    const searchBy = safeCleanText(body.searchBy || "auto", 32);
    const batchFilter = safeCleanText(body.batch || "", 64).trim();
    const verification = body.verification && typeof body.verification === "object" ? body.verification : {};

    if ((!rawQuery || rawQuery.length < 2) && (!batchFilter || batchFilter.length < 2)) {
      return res.status(400).json({
        error: "অনুগ্রহ করে কমপক্ষে ২ অক্ষরের Cadet Number, পূর্ণ নাম বা ব্যাচ লিখুন।",
      });
    }

    const store = readCentralStore();
    const qUpper = rawQuery.toUpperCase();
    const qNorm = normalizeLookupToken(rawQuery);
    const qTokens = qNorm.split(/\s+/).filter((t) => t.length >= 2);

    const scored: Array<{ score: number; preview: MaskedCadetSearchResult }> = [];

    for (const rec of store.records) {
      if (batchFilter) {
        const rb = normalizeLookupToken(rec.batch);
        const fb = normalizeLookupToken(batchFilter);
        if (!rb.includes(fb) && !fb.includes(rb)) continue;
      }

      const cNo = cleanRawCell(rec.cadetNumber).toUpperCase();
      const offNo = cleanRawCell(rec.officialCadetNumber).toUpperCase();
      const linkedNo = cleanRawCell(rec.linkedProfileCadetNumber).toUpperCase();
      const exNo = cleanRawCell(rec.exCadetNumber).toUpperCase();
      const nameNorm = normalizeLookupToken(rec.fullName);
      const altNorm = normalizeLookupToken(rec.alternativeName);
      const bnNorm = normalizeLookupToken(rec.banglaName);

      let baseScore = 0;
      let matchReason = "";
      let requiresManualReview = false;

      if (!rawQuery && batchFilter) {
        baseScore = 75;
        matchReason = `${rec.batch || batchFilter} match`;
        requiresManualReview = true;
      } else if (searchBy === "cadet_number" || searchBy === "auto") {
        if (
          (cNo && cNo === qUpper) ||
          (offNo && offNo === qUpper) ||
          (linkedNo && linkedNo === qUpper)
        ) {
          baseScore = 100;
          matchReason =
            linkedNo && linkedNo === qUpper && linkedNo !== cNo
              ? "Current Profile Cadet Number match"
              : "Exact Cadet Number match";
        } else if (exNo && exNo === qUpper) {
          baseScore = 88;
          matchReason = "Ex-Cadet Number match";
          requiresManualReview = Boolean((rec.duplicateFlags || []).some((f) => f.includes("SHARED_EX_CADET")));
        } else if (
          searchBy === "cadet_number" &&
          ((cNo && cNo.includes(qUpper)) || (linkedNo && linkedNo.includes(qUpper)))
        ) {
          baseScore = 70;
          matchReason = "Partial Cadet Number match";
          requiresManualReview = true;
        }
      }

      if (baseScore === 0 && (searchBy === "ex_cadet_number" || searchBy === "auto")) {
        if (exNo && exNo === qUpper) {
          baseScore = 88;
          matchReason = "Ex-Cadet Number match";
          requiresManualReview = Boolean((rec.duplicateFlags || []).some((f) => f.includes("SHARED_EX_CADET")));
        }
      }

      if (baseScore === 0 && (searchBy === "full_name" || searchBy === "auto")) {
        if (nameNorm === qNorm || (altNorm && altNorm === qNorm) || (bnNorm && bnNorm === qNorm)) {
          baseScore = 85;
          matchReason = "Full Name match";
          requiresManualReview = true;
        } else if (
          nameNorm.includes(qNorm) ||
          (altNorm && altNorm.includes(qNorm)) ||
          (bnNorm && bnNorm.includes(qNorm)) ||
          (qTokens.length > 0 && qTokens.every((t) => nameNorm.includes(t) || altNorm.includes(t)))
        ) {
          baseScore = 60;
          matchReason = "Name token match (admin verification required)";
          requiresManualReview = true;
        }
      }

      if (baseScore === 0) continue;

      const evalSummary = evaluateVerificationDetails(rec, verification);
      if (rec.duplicateFlags?.length) {
        requiresManualReview = true;
      }

      scored.push({
        score: baseScore,
        preview: buildMaskedPreview(
          rec,
          matchReason,
          evalSummary.verificationHintScore,
          requiresManualReview
        ),
      });
    }

    scored.sort((a, b) => b.score - a.score);
    const results = scored.slice(0, batchFilter && !rawQuery ? 25 : 10).map((s) => s.preview);
    const ambiguousMultiple = results.length > 1;

    return res.json({
      results,
      totalMatches: scored.length,
      ambiguousMultiple,
    });
  });

  // Check existing authenticated user account against unclaimed Central Cadet Database records (Masked Non-PII, Never Auto-Links)
  app.get("/api/central-cadets/existing-account-match", requireAuth(), (req, res) => {
    const session = (req as any).serverUser;
    const uid = safeCleanText(session.uid || session.id, 128);
    if (!uid) {
      return res.status(401).json({ error: "Authentication required" });
    }
    const store = readCentralStore();
    const sysStore = readCadetSystemStore();

    const alreadyLinkedRec = store.records.find(
      (r) => r.claimStatus === "CLAIMED" && r.claimedByUserId === uid
    );
    const alreadyLinkedProfile = sysStore.cadetProfiles.find((cp: any) => cp.userId === uid);
    if (alreadyLinkedRec || alreadyLinkedProfile) {
      return res.json({
        alreadyLinked: true,
        hasPendingClaim: false,
        matches: [],
        ambiguousMultiple: false,
        matchBasis: "already_linked",
      });
    }

    const activePendingClaim = store.claims.find(
      (c) =>
        c.submittedUserId === uid &&
        ["PENDING_VERIFICATION", "ADDITIONAL_INFO_REQUESTED", "MANUAL_VERIFICATION"].includes(c.status)
    );
    if (activePendingClaim) {
      return res.json({
        alreadyLinked: false,
        hasPendingClaim: true,
        matches: [],
        ambiguousMultiple: false,
        matchBasis: "pending_claim",
      });
    }

    const userRec = sysStore.users.find((u: any) => u.uid === uid);
    const personal = sysStore.userProfiles.find((p: any) => p.uid === uid);

    const candidateEmail = safeCleanText(session.email || userRec?.email || personal?.email || "", 160)
      .trim()
      .toLowerCase();
    const candidateNames = Array.from(
      new Set(
        [
          session.name,
          userRec?.displayName,
          personal?.fullNameEnglish,
          personal?.fullNameBangla,
        ]
          .map((n) => normalizeLookupToken(n || ""))
          .filter((n) => n.length >= 3)
      )
    );
    const candidateBatch = normalizeLookupToken(personal?.academicSession || "");

    if (!candidateEmail && candidateNames.length === 0) {
      return res.json({
        alreadyLinked: false,
        hasPendingClaim: false,
        matches: [],
        ambiguousMultiple: false,
        matchBasis: "insufficient_identity_signals",
      });
    }

    const scored: Array<{ score: number; preview: MaskedCadetSearchResult }> = [];
    for (const rec of store.records) {
      if (rec.claimStatus === "CLAIMED") continue;

      const recEmails = Array.from(
        new Set(
          [rec.emailAddress, ...(Array.isArray(rec.allEmails) ? rec.allEmails : [])]
            .map((e) => String(e || "").trim().toLowerCase())
            .filter(Boolean)
        )
      );
      const emailMatched = Boolean(candidateEmail && recEmails.includes(candidateEmail));

      const recNames = [rec.fullName, rec.alternativeName, rec.banglaName]
        .map((n) => normalizeLookupToken(n || ""))
        .filter(Boolean);

      let nameScore = 0;
      for (const cn of candidateNames) {
        if (recNames.some((rn) => rn === cn)) {
          nameScore = Math.max(nameScore, 82);
        } else {
          const cTokens = cn.split(/\s+/).filter((t) => t.length >= 2);
          if (
            cTokens.length >= 2 &&
            recNames.some((rn) => cTokens.every((t) => rn.includes(t)))
          ) {
            nameScore = Math.max(nameScore, 64);
          }
        }
      }

      if (!emailMatched && nameScore === 0) continue;

      let totalScore = emailMatched ? Math.max(96, nameScore + 12) : nameScore;
      const batchMatched = Boolean(
        candidateBatch &&
          rec.batch &&
          normalizeLookupToken(rec.batch).includes(candidateBatch)
      );
      if (batchMatched) totalScore += 6;

      const reasonParts: string[] = [];
      if (emailMatched) reasonParts.push("Registered email match");
      if (nameScore >= 82) reasonParts.push("Exact name match");
      else if (nameScore > 0) reasonParts.push("Similar name match");
      if (batchMatched) reasonParts.push("Batch match");

      scored.push({
        score: totalScore,
        preview: buildMaskedPreview(
          rec,
          reasonParts.join(" + ") || "Historical record candidate",
          emailMatched ? "partial" : "none",
          true // Always require verification + admin approval — never auto-link
        ),
      });
    }

    scored.sort((a, b) => b.score - a.score);
    const matches = scored.slice(0, 8).map((s) => s.preview);
    const ambiguousMultiple = matches.length > 1;
    if (ambiguousMultiple) {
      matches.forEach((m) => {
        m.requiresManualReview = true;
      });
    }

    return res.json({
      alreadyLinked: false,
      hasPendingClaim: false,
      matches,
      ambiguousMultiple,
      matchBasis: ambiguousMultiple
        ? "Multiple historical records match this name or details — additional identity verification required."
        : matches.length === 1
        ? "Potential historical cadet record located — verify identity to request Admin linking."
        : "no_unclaimed_match",
    });
  });

  // =========================================================================
  // 2. AUTHENTICATED USER CLAIM SUBMISSION & STATUS TRACKER
  // =========================================================================
  app.post(
    "/api/central-cadets/claims/upload-photo",
    requireAuth(),
    rateLimit(15 * 60 * 1000, 20),
    (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      if (!saveCadetPhoto) {
        return res.status(503).json({ error: "Photo upload storage handler is not configured." });
      }
      const session = (req as any).serverUser;
      const uid = safeCleanText(session.uid || session.id, 128);
      if (!uid) {
        return res.status(401).json({ error: "Authentication required" });
      }
      const saved = saveCadetPhoto({
        userId: uid,
        fileName: safeCleanText(req.body?.fileName || "claim-photo.jpg", 120),
        mimeType: safeCleanText(req.body?.mimeType || "image/jpeg", 40),
        dataBase64: typeof req.body?.dataBase64 === "string" ? req.body.dataBase64 : "",
      });
      if (!saved.ok) {
        const errMsg = "error" in saved ? saved.error : "Failed to upload verification photo.";
        return res.status(400).json({ error: errMsg });
      }
      return res.json({
        success: true,
        photoUrl: saved.photoUrl,
        storageReference: saved.storageReference,
        fileName: saved.fileName,
        sizeBytes: saved.sizeBytes,
        mimeType: saved.mimeType,
      });
    }
  );

  app.post(
    "/api/central-cadets/claims",
    requireAuth(),
    rateLimit(15 * 60 * 1000, 15),
    (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      const session = (req as any).serverUser;
      const uid = safeCleanText(session.uid || session.id, 128);
      if (!uid) {
        return res.status(401).json({ error: "Authentication required" });
      }

      const body = req.body || {};
      const cadetRecordId = safeCleanText(body.cadetRecordId, 128);
      const claimType = body.claimType === "ex_cadet" ? "ex_cadet" : "existing_cadet";
      const searchMethod =
        body.searchMethod === "ex_cadet_number"
          ? "ex_cadet_number"
          : body.searchMethod === "full_name"
          ? "full_name"
          : "cadet_number";
      const submittedFullName = safeCleanText(
        body.submittedFullName || session.name || "BNCC Member",
        160
      );
      const vRaw = body.verificationDetails && typeof body.verificationDetails === "object"
        ? body.verificationDetails
        : {};
      const submittedPhotoUrlRaw =
        typeof vRaw.submittedPhotoUrl === "string" &&
        vRaw.submittedPhotoUrl.length <= 1024 &&
        (vRaw.submittedPhotoUrl.startsWith("/api/media/file/") ||
          vRaw.submittedPhotoUrl.startsWith("https://"))
          ? vRaw.submittedPhotoUrl
          : "";
      const verificationDetails = {
        fatherName: safeCleanText(vRaw.fatherName || "", 160),
        motherName: safeCleanText(vRaw.motherName || "", 160),
        dateOfBirth: safeCleanText(vRaw.dateOfBirth || "", 40),
        batch: safeCleanText(vRaw.batch || "", 80),
        exCadetNumber: safeCleanText(vRaw.exCadetNumber || "", 64),
        mobileHint: safeCleanText(vRaw.mobileHint || "", 32),
        verificationNote: safeCleanText(vRaw.verificationNote || "", 600),
        submittedPhotoUrl: submittedPhotoUrlRaw,
        submittedPhotoRef: safeCleanText(vRaw.submittedPhotoRef || "", 180),
        submittedPhotoFileName: safeCleanText(vRaw.submittedPhotoFileName || "", 120),
      };

      if (!cadetRecordId) {
        return res.status(400).json({ error: "Target Cadet record ID is required." });
      }

      const store = readCentralStore();
      const recIdx = store.records.findIndex((r) => r.internalRecordId === cadetRecordId);
      if (recIdx < 0) {
        return res.status(404).json({ error: "Requested historical Cadet record was not found." });
      }
      const record = store.records[recIdx];

      // Enforce 1-to-1 invariant: prevent a user already approved on another record from claiming a second record
      const existingApprovedOther = store.records.find(
        (r) => r.claimStatus === "CLAIMED" && r.claimedByUserId === uid && r.internalRecordId !== cadetRecordId
      );
      if (existingApprovedOther) {
        return res.status(409).json({
          error: `আপনার অ্যাকাউন্ট ইতিমধ্যেই Cadet No. ${existingApprovedOther.cadetNumber} এর সাথে লিংক করা আছে। একজন ব্যবহারকারী একাধিক ক্যাডেট প্রোফাইল ক্লেইম করতে পারবেন না।`,
        });
      }

      // Prevent same user submitting duplicate active claims for the same record
      const duplicateBySameUser = store.claims.find(
        (c) =>
          c.cadetRecordId === cadetRecordId &&
          c.submittedUserId === uid &&
          ["PENDING_VERIFICATION", "ADDITIONAL_INFO_REQUESTED", "MANUAL_VERIFICATION", "APPROVED"].includes(
            c.status
          )
      );
      if (duplicateBySameUser) {
        return res.status(409).json({
          error: "এই ক্যাডেট রেকর্ডের জন্য আপনার ক্লেইম অনুরোধ ইতিমধ্যেই জমা রয়েছে। অ্যাডমিন যাচাইয়ের ফলাফলের জন্য অপেক্ষা করুন।",
          claim: duplicateBySameUser,
        });
      }

      const flags: string[] = [];
      let initialStatus: CadetClaimRequest["status"] = "PENDING_VERIFICATION";

      if (record.claimStatus === "CLAIMED" && record.claimedByUserId && record.claimedByUserId !== uid) {
        flags.push("ALREADY_CLAIMED");
        flags.push("DUPLICATE_CLAIM");
        initialStatus = "MANUAL_VERIFICATION";
      }

      const otherActiveClaims = store.claims.filter(
        (c) =>
          c.cadetRecordId === cadetRecordId &&
          c.submittedUserId !== uid &&
          ["PENDING_VERIFICATION", "ADDITIONAL_INFO_REQUESTED", "MANUAL_VERIFICATION"].includes(c.status)
      );
      if (otherActiveClaims.length > 0) {
        flags.push("DUPLICATE_CLAIM");
        initialStatus = "MANUAL_VERIFICATION";
        // Flag existing competing pending claims as well so admin sees duplicate alert
        for (const other of otherActiveClaims) {
          other.flags = Array.isArray(other.flags) ? other.flags : [];
          if (!other.flags.includes("DUPLICATE_CLAIM")) {
            other.flags.push("DUPLICATE_CLAIM");
          }
        }
      }

      if (searchMethod === "full_name") {
        flags.push("NAME_BASED_SEARCH");
      }
      if (!record.emailAddress) {
        flags.push("NO_HISTORICAL_EMAIL");
      }
      if ((record.duplicateFlags || []).length > 0) {
        flags.push("SOURCE_DUPLICATE_FLAG");
        initialStatus = "MANUAL_VERIFICATION";
      }

      const evalSummary = evaluateVerificationDetails(record, verificationDetails);
      if (evalSummary.verificationHintScore === "mismatch") {
        flags.push("VERIFICATION_MISMATCH");
        initialStatus = "MANUAL_VERIFICATION";
      }

      const nowIso = new Date().toISOString();
      const sysStore = readCadetSystemStore();
      const existingUser = sysStore.users.find((u: any) => u.uid === uid);
      const permanentUserId = existingUser?.permanentUserId || makePermanentUserId(uid);

      const newClaim: CadetClaimRequest = {
        id: `clm_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
        cadetRecordId: record.internalRecordId,
        cadetNumber: record.cadetNumber,
        exCadetNumber: record.exCadetNumber || "",
        targetFullName: record.fullName,
        targetBatch: record.batch || "",
        submittedUserId: uid,
        submittedPermanentUserId: permanentUserId,
        submittedFullName,
        registeredEmail: safeCleanText(session.email || existingUser?.email || "", 160),
        claimType,
        searchMethod,
        verificationDetails,
        serverMatchSummary: {
          fatherMatched: evalSummary.fatherMatched,
          motherMatched: evalSummary.motherMatched,
          dobMatched: evalSummary.dobMatched,
          batchMatched: evalSummary.batchMatched,
          exCadetMatched: evalSummary.exCadetMatched,
          scoreLabel: evalSummary.scoreLabel,
        },
        flags: Array.from(new Set(flags)),
        status: initialStatus,
        submittedAt: nowIso,
        updatedAt: nowIso,
        history: [
          {
            action: "CLAIM_SUBMITTED",
            actor: submittedFullName,
            note: `Claim submitted via ${searchMethod} (${claimType}). Status: ${initialStatus}`,
            timestamp: nowIso,
          },
        ],
      };

      store.claims.unshift(newClaim);

      if (record.claimStatus === "UNCLAIMED") {
        store.records[recIdx] = {
          ...record,
          claimStatus: "PENDING_CLAIM",
          updatedAt: nowIso,
        };
      }

      store.history.unshift({
        id: `hist_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
        cadetRecordId: record.internalRecordId,
        cadetNumber: record.cadetNumber,
        action: "CLAIM_SUBMITTED",
        actorUid: uid,
        actorName: submittedFullName,
        source: "account_claim",
        details: `User ${permanentUserId} (${newClaim.registeredEmail || "no-email"}) submitted a record claim (${initialStatus}).`,
        timestamp: nowIso,
      });

      writeCentralStore(store);

      // Update user account cadetStatus -> Pending Cadet Verification without granting cadet role yet
      const uIdx = sysStore.users.findIndex((u: any) => u.uid === uid);
      if (uIdx >= 0) {
        if (sysStore.users[uIdx].cadetStatus !== "Active Cadet") {
          sysStore.users[uIdx].cadetStatus = "Pending Cadet Verification";
          sysStore.users[uIdx].updatedAt = nowIso;
          writeCadetSystemStore(sysStore);
        }
      } else {
        sysStore.users.unshift({
          uid,
          permanentUserId,
          email: newClaim.registeredEmail,
          displayName: submittedFullName,
          role: session.role || "user",
          accountStatus: "Active",
          isActive: true,
          cadetStatus: "Pending Cadet Verification",
          profileUrl: `/profile/${uid}`,
          createdAt: nowIso,
          updatedAt: nowIso,
        });
        writeCadetSystemStore(sysStore);
      }

      return res.status(201).json({
        success: true,
        claim: newClaim,
      });
    }
  );

  app.get("/api/central-cadets/my-claim", requireAuth(), (req, res) => {
    const session = (req as any).serverUser;
    const uid = safeCleanText(session.uid || session.id, 128);
    if (!uid) {
      return res.status(401).json({ error: "Authentication required" });
    }
    const store = readCentralStore();
    const claims = store.claims.filter((c) => c.submittedUserId === uid);
    const approvedRecord =
      store.records.find((r) => r.claimStatus === "CLAIMED" && r.claimedByUserId === uid) || null;

    return res.json({
      claims,
      claimedRecord: approvedRecord,
    });
  });

  app.post("/api/central-cadets/my-claim/:claimId/respond", requireAuth(), (req, res) => {
    if (!verifySameOriginMutation(req)) {
      return res.status(403).json({ error: "Cross-origin request rejected" });
    }
    const session = (req as any).serverUser;
    const uid = safeCleanText(session.uid || session.id, 128);
    const claimId = safeCleanText(req.params.claimId, 128);
    const store = readCentralStore();
    const idx = store.claims.findIndex((c) => c.id === claimId && c.submittedUserId === uid);
    if (idx < 0) {
      return res.status(404).json({ error: "Claim request not found" });
    }
    const claim = store.claims[idx];
    if (claim.status !== "ADDITIONAL_INFO_REQUESTED") {
      return res.status(400).json({ error: "Additional information was not requested for this claim." });
    }
    const additionalInfoResponse = safeCleanText(req.body?.additionalInfoResponse || "", 800);
    if (!additionalInfoResponse) {
      return res.status(400).json({ error: "Please provide the requested verification details." });
    }

    const nowIso = new Date().toISOString();
    const updated: CadetClaimRequest = {
      ...claim,
      verificationDetails: {
        ...claim.verificationDetails,
        additionalInfoResponse,
        fatherName: safeCleanText(req.body?.fatherName ?? claim.verificationDetails.fatherName ?? "", 160),
        motherName: safeCleanText(req.body?.motherName ?? claim.verificationDetails.motherName ?? "", 160),
        dateOfBirth: safeCleanText(req.body?.dateOfBirth ?? claim.verificationDetails.dateOfBirth ?? "", 40),
      },
      status: "PENDING_VERIFICATION",
      updatedAt: nowIso,
      history: [
        ...(claim.history || []),
        {
          action: "ADDITIONAL_INFO_SUBMITTED",
          actor: claim.submittedFullName,
          note: additionalInfoResponse,
          timestamp: nowIso,
        },
      ],
    };
    store.claims[idx] = updated;
    writeCentralStore(store);
    return res.json({ success: true, claim: updated });
  });

  app.post("/api/central-cadets/my-profile/updates", requireAuth(), (req, res) => {
    if (!verifySameOriginMutation(req)) {
      return res.status(403).json({ error: "Cross-origin request rejected" });
    }
    const session = (req as any).serverUser;
    const uid = safeCleanText(session.uid || session.id, 128);
    const store = readCentralStore();
    const recIdx = store.records.findIndex(
      (r) => r.claimStatus === "CLAIMED" && r.claimedByUserId === uid
    );
    if (recIdx < 0) {
      return res.status(403).json({
        error: "আপনার অ্যাকাউন্টের ক্লেইম অ্যাডমিন কর্তৃক অনুমোদিত হওয়ার পর প্রোফাইল তথ্য হালনাগাদ করতে পারবেন।",
      });
    }

    const body = req.body || {};
    if (
      !fullAdminRoles.includes(session.role) &&
      (body.cadetNumber !== undefined ||
        body.officialCadetNumber !== undefined ||
        body.currentProfileCadetNumber !== undefined ||
        body.publicVerificationId !== undefined)
    ) {
      return res.status(403).json({
        error: "Unauthorized: Only authorized administrators may modify Official or Profile Cadet Numbers.",
      });
    }
    const updates: Record<string, string> = {};
    const allowedKeys = [
      "emailAddress",
      "mobileNumber",
      "guardianContact",
      "dateOfBirth",
      "bloodGroup",
      "gender",
      "fatherName",
      "motherName",
      "institution",
      "departmentOrGroup",
      "division",
      "district",
      "upazila",
      "fullAddress",
      "profilePhotoUrl",
      "bio",
    ];
    for (const key of allowedKeys) {
      if (body[key] !== undefined && body[key] !== null) {
        const val =
          key === "profilePhotoUrl"
            ? typeof body[key] === "string" && body[key].length <= 500000
              ? body[key]
              : ""
            : safeCleanText(body[key], 500);
        if (val) updates[key] = val;
      }
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ error: "No valid profile completion fields provided." });
    }

    const nowIso = new Date().toISOString();
    const record = store.records[recIdx];
    store.records[recIdx] = {
      ...record,
      // Never overwrite rawImportedFields! Keep user-submitted additions separated cleanly.
      userSubmittedUpdates: {
        ...(record.userSubmittedUpdates || { status: "NONE" }),
        pending: {
          ...(record.userSubmittedUpdates?.pending || {}),
          ...updates,
        },
        status: "PENDING",
        lastSubmittedAt: nowIso,
      },
      updatedAt: nowIso,
    };

    store.history.unshift({
      id: `hist_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
      cadetRecordId: record.internalRecordId,
      cadetNumber: record.cadetNumber,
      action: "USER_UPDATE_SUBMITTED",
      actorUid: uid,
      actorName: session.name || session.email || "Claimed Cadet",
      source: "user_profile_completion",
      details: `Submitted updates for fields: ${Object.keys(updates).join(", ")} (original historical provenance preserved).`,
      timestamp: nowIso,
    });
    writeCentralStore(store);

    // Also update personal profile & log activity in cadetSystemStore so personal contact stays current
    const sysStore = readCadetSystemStore();
    const pIdx = sysStore.userProfiles.findIndex((p: any) => p.uid === uid);
    const existingPersonal = pIdx >= 0 ? sysStore.userProfiles[pIdx] : {
      uid,
      permanentUserId: makePermanentUserId(uid),
      fullNameEnglish: record.fullName,
    };
    const nextPersonal = {
      ...existingPersonal,
      phone: updates.mobileNumber || existingPersonal.phone || "",
      email: updates.emailAddress || existingPersonal.email || session.email || "",
      emergencyContactPhone: updates.guardianContact || existingPersonal.emergencyContactPhone || "",
      presentAddress: updates.fullAddress || existingPersonal.presentAddress || "",
      institution: updates.institution || existingPersonal.institution || "",
      department: updates.departmentOrGroup || existingPersonal.department || "",
      dob: updates.dateOfBirth || existingPersonal.dob || "",
      bloodGroup: updates.bloodGroup || existingPersonal.bloodGroup || "",
      gender: updates.gender || existingPersonal.gender || "",
      bio: updates.bio || existingPersonal.bio || "",
      photoURL: updates.profilePhotoUrl || existingPersonal.photoURL || "",
      updatedAt: nowIso,
    };
    if (pIdx >= 0) sysStore.userProfiles[pIdx] = nextPersonal;
    else sysStore.userProfiles.unshift(nextPersonal);

    sysStore.activities.unshift({
      id: `act_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
      userId: uid,
      cadetProfileId: uid,
      activityType: "profile_update_request",
      title: `Central Record Completion (${record.cadetNumber})`,
      details: `Updated fields: ${Object.keys(updates).join(", ")}`,
      status: "pending",
      createdAt: nowIso,
    });
    writeCadetSystemStore(sysStore);

    return res.json({
      success: true,
      record: store.records[recIdx],
    });
  });

  // =========================================================================
  // 3. ADMIN CENTRAL CADET DATABASE MANAGEMENT & CLAIM VERIFICATION
  // =========================================================================
  app.get("/api/admin/central-cadets/overview", requireAuth(fullAdminRoles), (_req, res) => {
    try {
      const store = readCentralStore();
      return res.json({
        stats: buildOverviewStats(store),
        importLogs: store.importLogs.slice(0, 50),
        backups: store.backups.map((b) => ({
          id: b.id,
          createdAt: b.createdAt,
          createdBy: b.createdBy,
          reason: b.reason,
          recordCount: b.recordCount,
        })),
      });
    } catch (err: any) {
      return res.status(500).json({
        error: err?.message || "Failed to load Central Cadet Database overview.",
      });
    }
  });

  app.get("/api/admin/central-cadets", requireAuth(fullAdminRoles), (req, res) => {
    try {
      const store = readCentralStore();
      const qRaw = Array.isArray(req.query?.q) ? req.query.q[0] : req.query?.q;
      const batchRaw = Array.isArray(req.query?.batch) ? req.query.batch[0] : req.query?.batch;
      const wingRaw = Array.isArray(req.query?.wing) ? req.query.wing[0] : req.query?.wing;
      const rankRaw = Array.isArray(req.query?.rank) ? req.query.rank[0] : req.query?.rank;
      const statusRaw = Array.isArray(req.query?.status) ? req.query.status[0] : req.query?.status;
      const claimStatusRaw = Array.isArray(req.query?.claimStatus)
        ? req.query.claimStatus[0]
        : req.query?.claimStatus;

      const q = safeCleanText(qRaw || "", 120).trim().toLowerCase();
      const batch = safeCleanText(batchRaw || "", 64).trim().toLowerCase();
      const wing = safeCleanText(wingRaw || "", 64).trim().toLowerCase();
      const rank = safeCleanText(rankRaw || "", 64).trim().toLowerCase();
      const status = safeCleanText(statusRaw || "", 40).trim().toLowerCase();
      const claimStatus = safeCleanText(claimStatusRaw || "", 40).trim().toUpperCase();
      const missingOnly = req.query?.missingOnly === "true";
      const duplicatesOnly = req.query?.duplicatesOnly === "true";

      let sysStore: any = { numberHistory: [] };
      try {
        sysStore = readCadetSystemStore() || { numberHistory: [] };
      } catch {
        sysStore = { numberHistory: [] };
      }

      const records = Array.isArray(store.records) ? store.records : [];
      const filtered = records.filter((r) => {
        if (q) {
          const userHistNums = Array.isArray(sysStore.numberHistory)
            ? sysStore.numberHistory
                .filter(
                  (nh: any) =>
                    nh.centralRecordId === r.internalRecordId ||
                    (r.claimedByUserId && nh.userId === r.claimedByUserId)
                )
                .map(
                  (nh: any) =>
                    `${nh.officialCadetNumber || ""} ${nh.previousProfileCadetNumber || ""} ${nh.newProfileCadetNumber || ""}`
                )
                .join(" ")
            : "";
          const hay = [
            r.internalRecordId,
            r.cadetNumber,
            r.officialCadetNumber,
            r.linkedProfileCadetNumber,
            r.exCadetNumber,
            userHistNums,
            r.fullName,
            r.alternativeName,
            r.banglaName,
            r.fatherName,
            r.motherName,
            r.emailAddress,
            r.mobileNumber,
            r.batch,
            r.institution,
            r.district,
            r.upazila,
          ]
            .join(" ")
            .toLowerCase();
          if (!hay.includes(q)) return false;
        }
        if (batch && !String(r.batch || "").toLowerCase().includes(batch)) return false;
        if (wing && !String(r.wing || "").toLowerCase().includes(wing)) return false;
        if (rank && !String(r.rank || "").toLowerCase().includes(rank)) return false;
        if (status === "former" && !r.isFormerCadet) return false;
        if (status === "current" && r.isFormerCadet) return false;
        if (claimStatus && r.claimStatus !== claimStatus) return false;
        if (missingOnly && (!r.missingFields || r.missingFields.length === 0)) return false;
        if (duplicatesOnly && (!r.duplicateFlags || r.duplicateFlags.length === 0)) return false;
        return true;
      });

      return res.json({
        records: filtered,
        stats: buildOverviewStats(store),
      });
    } catch (err: any) {
      return res.status(500).json({
        error: err?.message || "Failed to load Central Cadet records.",
      });
    }
  });

  app.get("/api/admin/central-cadets/export", requireAuth(fullAdminRoles), (_req, res) => {
    const store = readCentralStore();
    return res.json({
      exportedAt: new Date().toISOString(),
      totalRecords: store.records.length,
      records: store.records,
    });
  });

  app.get("/api/admin/central-cadets/claims", requireAuth(fullAdminRoles), (req, res) => {
    try {
      const store = readCentralStore();
      let sysStore: any = { users: [], userProfiles: [] };
      try {
        sysStore = readCadetSystemStore() || { users: [], userProfiles: [] };
      } catch {
        sysStore = { users: [], userProfiles: [] };
      }
      const statusRaw = Array.isArray(req.query?.status) ? req.query.status[0] : req.query?.status;
      const statusFilter = safeCleanText(statusRaw || "", 40).toUpperCase();
      const enriched = store.claims
        .filter((c) => (!statusFilter ? true : c.status === statusFilter))
        .map((c) => {
          const rec = store.records.find((r) => r.internalRecordId === c.cadetRecordId) || null;
          const acct = (sysStore.users || []).find((u: any) => u.uid === c.submittedUserId) || null;
          const prof = (sysStore.userProfiles || []).find((p: any) => p.uid === c.submittedUserId) || null;
          return {
            ...c,
            historicalRecord: rec,
            accountSnapshot: {
              permanentUserId:
                acct?.permanentUserId || c.submittedPermanentUserId || makePermanentUserId(c.submittedUserId),
              email: acct?.email || c.registeredEmail || prof?.email || "",
              displayName: acct?.displayName || c.submittedFullName || "",
              createdAt: acct?.createdAt || c.submittedAt,
              lastLoginAt: acct?.lastLoginAt || "",
              provider: acct?.provider || "password",
              currentPhotoUrl: prof?.photoURL || acct?.photoURL || c.verificationDetails?.submittedPhotoUrl || "",
            },
          };
        });
      return res.json({
        claims: enriched,
        stats: buildOverviewStats(store),
      });
    } catch (err: any) {
      return res.status(500).json({
        error: err?.message || "Failed to load claim requests.",
      });
    }
  });

  app.get("/api/admin/central-cadets/photo-history", requireAuth(fullAdminRoles), (req, res) => {
    try {
      const store = readCentralStore();
      let sysStore: any = { users: [], cadetProfiles: [] };
      try {
        sysStore = readCadetSystemStore() || { users: [], cadetProfiles: [] };
      } catch {
        sysStore = { users: [], cadetProfiles: [] };
      }
      const qRaw = Array.isArray(req.query?.q) ? req.query.q[0] : req.query?.q;
      const statusRaw = Array.isArray(req.query?.status) ? req.query.status[0] : req.query?.status;
      const typeRaw = Array.isArray(req.query?.photoType) ? req.query.photoType[0] : req.query?.photoType;
      const q = safeCleanText(qRaw || "", 120).trim().toLowerCase();
      const statusFilter = safeCleanText(statusRaw || "", 32).toUpperCase();
      const typeFilter = safeCleanText(typeRaw || "", 32).toUpperCase();

      const entries = [...store.photoHistory]
        .sort((a, b) => {
          const tDiff = new Date(b.uploadedAt).getTime() - new Date(a.uploadedAt).getTime();
          if (tDiff !== 0) return tDiff;
          return (b.versionNumber || 0) - (a.versionNumber || 0);
        })
        .map((entry) => {
          const record =
            store.records.find((r) => r.internalRecordId === entry.cadetRecordId) || null;
          const userRec = (sysStore.users || []).find((u: any) => u.uid === entry.userId) || null;
          const cadetProf =
            (sysStore.cadetProfiles || []).find((cp: any) => cp.userId === entry.userId) || null;
          return {
            ...entry,
            cadetName: record?.fullName || cadetProf?.fullNameEnglish || userRec?.displayName || "Registered User",
            batch: record?.batch || "",
            permanentUserId: userRec?.permanentUserId || record?.claimedByPermanentUserId || "",
            originalPhotoUrl: record ? getOriginalPhotoUrl(record) : cadetProf?.originalPhotoUrl || "",
            currentActivePhotoUrl:
              cadetProf?.currentPhotoUrl ||
              cadetProf?.photoUrl ||
              record?.currentPhotoUrl ||
              userRec?.photoURL ||
              "",
          };
        })
        .filter((item) => {
          if (statusFilter && statusFilter !== "ALL" && item.approvalStatus !== statusFilter) return false;
          if (typeFilter && typeFilter !== "ALL" && item.photoType !== typeFilter) return false;
          if (q) {
            const hay = [
              item.cadetName,
              item.cadetNumber,
              item.userId,
              item.permanentUserId,
              item.fileName,
              item.uploadedByName,
            ]
              .join(" ")
              .toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        });

      return res.json({
        entries,
        summary: {
          total: store.photoHistory.length,
          originalCount: store.photoHistory.filter((p) => p.photoType === "ORIGINAL").length,
          userUploadedCount: store.photoHistory.filter((p) => p.photoType === "USER_UPLOADED").length,
          pendingCount: store.photoHistory.filter((p) => p.approvalStatus === "PENDING").length,
          restoredCount: store.photoHistory.filter((p) => p.approvalStatus === "RESTORED").length,
        },
      });
    } catch (err: any) {
      return res.status(500).json({
        error: err?.message || "Failed to load photograph history.",
      });
    }
  });

  app.patch(
    "/api/admin/central-cadets/photo-history/:photoId/review",
    requireAuth(fullAdminRoles),
    (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      const actor = (req as any).serverUser;
      const photoId = safeCleanText(req.params.photoId, 128);
      const action = safeCleanText(req.body?.action || "", 32).toLowerCase();
      const reviewNote = safeCleanText(req.body?.reviewNote || "", 400);

      if (!["approve", "reject", "restore"].includes(action)) {
        return res.status(400).json({ error: "Invalid photo review action. Use approve, reject, or restore." });
      }

      const store = readCentralStore();
      const idx = store.photoHistory.findIndex((p) => p.id === photoId);
      if (idx < 0) {
        return res.status(404).json({ error: "Photo history entry not found." });
      }

      const targetEntry = store.photoHistory[idx];
      const nowIso = new Date().toISOString();
      const actorUid = actor.uid || actor.id;
      const actorName = actor.name || actor.email || "Administrator";
      const sysStore = readCadetSystemStore();

      const recIdx = store.records.findIndex(
        (r) =>
          r.internalRecordId === targetEntry.cadetRecordId ||
          (targetEntry.userId && r.claimedByUserId === targetEntry.userId)
      );
      const record = recIdx >= 0 ? store.records[recIdx] : null;
      const resolvedUid = targetEntry.userId || record?.claimedByUserId || "";

      const syncActivePhotoAcrossStores = (
        nextUrl: string,
        nextRef: string,
        nextStatus: PhotoApprovalStatus,
        nextVersion: number
      ) => {
        if (recIdx >= 0 && record) {
          store.records[recIdx] = {
            ...record,
            // Original photo remains untouched! Only current active pointers update.
            originalPhotoUrl: getOriginalPhotoUrl(record) || undefined,
            currentPhotoUrl: nextUrl,
            currentPhotoRef: nextRef,
            photoVersion: nextVersion,
            photoUpdatedAt: nowIso,
            photoApprovalStatus: nextStatus,
            updatedAt: nowIso,
          };
        }
        if (resolvedUid) {
          const cpIdx = sysStore.cadetProfiles.findIndex((cp: any) => cp.userId === resolvedUid);
          if (cpIdx >= 0) {
            sysStore.cadetProfiles[cpIdx] = {
              ...sysStore.cadetProfiles[cpIdx],
              photoUrl: nextUrl,
              currentPhotoUrl: nextUrl,
              currentPhotoRef: nextRef,
              photoVersion: nextVersion,
              photoUploadedAt: nowIso,
              photoApprovalStatus: nextStatus,
              updatedAt: nowIso,
            };
          }
          const uIdx = sysStore.users.findIndex((u: any) => u.uid === resolvedUid);
          if (uIdx >= 0) {
            sysStore.users[uIdx] = {
              ...sysStore.users[uIdx],
              photoURL: nextUrl,
              updatedAt: nowIso,
            };
          }
          const pIdx = sysStore.userProfiles.findIndex((p: any) => p.uid === resolvedUid);
          if (pIdx >= 0) {
            sysStore.userProfiles[pIdx] = {
              ...sysStore.userProfiles[pIdx],
              photoURL: nextUrl,
              updatedAt: nowIso,
            };
          }
        }
      };

      if (action === "approve") {
        store.photoHistory[idx] = {
          ...targetEntry,
          approvalStatus: "APPROVED",
          reviewedBy: actorUid,
          reviewedByName: actorName,
          reviewedAt: nowIso,
          reviewNote: reviewNote || targetEntry.reviewNote || "Approved by administrator.",
        };
        const latestSameSubject = store.photoHistory
          .filter(
            (p) =>
              p.cadetRecordId === targetEntry.cadetRecordId &&
              (resolvedUid ? p.userId === resolvedUid || p.photoType === "ORIGINAL" : true)
          )
          .sort((a, b) => (b.versionNumber || 0) - (a.versionNumber || 0))[0];
        if (!latestSameSubject || latestSameSubject.id === targetEntry.id) {
          syncActivePhotoAcrossStores(
            targetEntry.photoUrl,
            targetEntry.storageReference,
            "APPROVED",
            targetEntry.versionNumber || 1
          );
        }
        if (record) {
          store.history.unshift({
            id: `hist_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
            cadetRecordId: record.internalRecordId,
            cadetNumber: record.cadetNumber,
            action: "PHOTO_REVIEWED",
            actorUid,
            actorName,
            source: "admin_photo_review",
            details: `Approved profile photo v${targetEntry.versionNumber} (${targetEntry.fileName}).`,
            timestamp: nowIso,
          });
        }
      } else if (action === "reject") {
        if (targetEntry.photoType === "ORIGINAL") {
          return res.status(400).json({
            error: "Original historical photograph cannot be rejected or removed.",
          });
        }
        store.photoHistory[idx] = {
          ...targetEntry,
          approvalStatus: "REJECTED",
          reviewedBy: actorUid,
          reviewedByName: actorName,
          reviewedAt: nowIso,
          reviewNote: reviewNote || "Rejected by administrator.",
        };
        const fallbackApproved = store.photoHistory
          .filter(
            (p) =>
              p.id !== targetEntry.id &&
              p.cadetRecordId === targetEntry.cadetRecordId &&
              ["APPROVED", "RESTORED"].includes(p.approvalStatus)
          )
          .sort((a, b) => (b.versionNumber || 0) - (a.versionNumber || 0))[0];
        const revertUrl = fallbackApproved?.photoUrl || (record ? getOriginalPhotoUrl(record) : "");
        const revertRef =
          fallbackApproved?.storageReference ||
          record?.originalPhotoRef ||
          (revertUrl ? "historical_import_url" : "");
        const revertVersion = fallbackApproved?.versionNumber || 1;
        syncActivePhotoAcrossStores(revertUrl, revertRef, "APPROVED", revertVersion);

        if (record) {
          store.history.unshift({
            id: `hist_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
            cadetRecordId: record.internalRecordId,
            cadetNumber: record.cadetNumber,
            action: "PHOTO_REVIEWED",
            actorUid,
            actorName,
            source: "admin_photo_review",
            details: `Rejected uploaded photo v${targetEntry.versionNumber}; reverted active photo cleanly without altering historical original.`,
            timestamp: nowIso,
          });
        }
      } else {
        // restore: create a clean RESTORED version pointing back to targetEntry.photoUrl
        const subjectEntries = store.photoHistory.filter(
          (p) => p.cadetRecordId === targetEntry.cadetRecordId || (resolvedUid && p.userId === resolvedUid)
        );
        const maxVersion = subjectEntries.reduce((m, e) => Math.max(m, e.versionNumber || 0), 0);
        const currentActiveUrl =
          (resolvedUid && sysStore.cadetProfiles.find((cp: any) => cp.userId === resolvedUid)?.photoUrl) ||
          record?.currentPhotoUrl ||
          getOriginalPhotoUrl(record);
        const currentActiveRef =
          (resolvedUid &&
            sysStore.cadetProfiles.find((cp: any) => cp.userId === resolvedUid)?.currentPhotoRef) ||
          record?.currentPhotoRef ||
          "";

        const restoredEntry: CadetPhotoHistoryEntry = {
          id: `pht_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
          cadetRecordId: targetEntry.cadetRecordId,
          cadetNumber: targetEntry.cadetNumber,
          userId: resolvedUid,
          previousPhotoUrl: currentActiveUrl || "",
          previousPhotoRef: currentActiveRef || "",
          photoUrl: targetEntry.photoUrl,
          storageReference: targetEntry.storageReference,
          photoType: targetEntry.photoType,
          uploadedAt: nowIso,
          uploadedBy: actorUid,
          uploadedByName: actorName,
          fileName: targetEntry.fileName,
          fileSize: targetEntry.fileSize,
          imageType: targetEntry.imageType,
          approvalStatus: "RESTORED",
          versionNumber: maxVersion + 1,
          reviewNote:
            reviewNote || `Restored from v${targetEntry.versionNumber} (${targetEntry.photoType})`,
          reviewedBy: actorUid,
          reviewedByName: actorName,
          reviewedAt: nowIso,
        };
        store.photoHistory.unshift(restoredEntry);
        syncActivePhotoAcrossStores(
          restoredEntry.photoUrl,
          restoredEntry.storageReference,
          "RESTORED",
          restoredEntry.versionNumber
        );
        if (record) {
          store.history.unshift({
            id: `hist_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
            cadetRecordId: record.internalRecordId,
            cadetNumber: record.cadetNumber,
            action: "PHOTO_RESTORED",
            actorUid,
            actorName,
            source: "admin_photo_restore",
            details: `Restored v${targetEntry.versionNumber} (${targetEntry.fileName}) as active photo v${restoredEntry.versionNumber}.`,
            timestamp: nowIso,
          });
        }
      }

      sysStore.auditLogs.unshift(
        makeCadetSystemAuditEntry({
          actor,
          action: `CADET_PHOTO_${action.toUpperCase()}`,
          targetUserId: resolvedUid || undefined,
          targetCadetNumber: targetEntry.cadetNumber,
          details: `Admin performed ${action} on photo v${targetEntry.versionNumber} (${targetEntry.cadetNumber}).`,
        })
      );

      writeCentralStore(store);
      writeCadetSystemStore(sysStore);
      return res.json({
        success: true,
        entry: store.photoHistory.find((p) => p.id === photoId) || store.photoHistory[0],
        record: recIdx >= 0 ? store.records[recIdx] : null,
      });
    }
  );

  app.get("/api/admin/central-cadets/:recordId", requireAuth(fullAdminRoles), (req, res) => {
    const recordId = safeCleanText(req.params.recordId, 128);
    const store = readCentralStore();
    const record = store.records.find((r) => r.internalRecordId === recordId);
    if (!record) {
      return res.status(404).json({ error: "Central Cadet record not found" });
    }
    const sysStore = readCadetSystemStore();
    const claims = store.claims.filter((c) => c.cadetRecordId === recordId);
    const history = store.history.filter((h) => h.cadetRecordId === recordId);
    const profileLink =
      store.profileLinks.find(
        (l) => l.cadetRecordId === recordId && l.status === "ACTIVE"
      ) || null;
    if (record.claimedByUserId) {
      ensureOriginalPhotoHistoryEntry(store, record, record.claimedByUserId);
    }
    const photoHistory = store.photoHistory
      .filter(
        (p) =>
          p.cadetRecordId === recordId ||
          (record.claimedByUserId && p.userId === record.claimedByUserId)
      )
      .sort((a, b) => (b.versionNumber || 0) - (a.versionNumber || 0));
    const linkedUid = record.claimedByUserId || profileLink?.userId || "";
    const linkedUser = linkedUid ? sysStore.users.find((u: any) => u.uid === linkedUid) || null : null;
    const linkedUserProfile = linkedUid
      ? sysStore.userProfiles.find((p: any) => p.uid === linkedUid) || null
      : null;
    const linkedCadetProfile = linkedUid
      ? sysStore.cadetProfiles.find((cp: any) => cp.userId === linkedUid) || null
      : null;
    const numberHistory: CadetNumberHistoryEntry[] = (
      Array.isArray(sysStore.numberHistory) ? sysStore.numberHistory : []
    )
      .filter(
        (nh: CadetNumberHistoryEntry) =>
          nh.centralRecordId === recordId || (linkedUid && nh.userId === linkedUid)
      )
      .sort((a: CadetNumberHistoryEntry, b: CadetNumberHistoryEntry) =>
        String(b.changedAt || "").localeCompare(String(a.changedAt || ""))
      );

    return res.json({
      record,
      claims,
      history,
      profileLink,
      photoHistory,
      numberHistory,
      linkedUser,
      linkedUserProfile,
      linkedCadetProfile,
    });
  });

  app.post("/api/admin/central-cadets", requireAuth(fullAdminRoles), (req, res) => {
    if (!verifySameOriginMutation(req)) {
      return res.status(403).json({ error: "Cross-origin request rejected" });
    }
    const actor = (req as any).serverUser;
    const body = req.body || {};
    const cadetNumber = safeCleanText(body.cadetNumber, 64);
    const fullName = safeCleanText(body.fullName, 200);
    if (!cadetNumber || !fullName) {
      return res.status(400).json({ error: "Cadet Number and Full Name are required." });
    }

    const store = readCentralStore();
    const dup = store.records.find(
      (r) => cleanRawCell(r.cadetNumber).toUpperCase() === cadetNumber.toUpperCase()
    );
    if (dup) {
      return res.status(409).json({
        error: `Cadet Number ${cadetNumber} already exists (${dup.fullName}). Never duplicate cadet records.`,
      });
    }

    const nowIso = new Date().toISOString();
    const internalRecordId = `CDR-MAN-${cadetNumber.replace(/[^a-zA-Z0-9_-]/g, "")}-${Date.now().toString(36)}`;
    const statusStr = safeCleanText(body.currentOrFormerStatus || "", 120);
    const isFormerCadet =
      typeof body.isFormerCadet === "boolean"
        ? body.isFormerCadet
        : /ex[\s-]*cadet|retired|former|অবসর|ত্যাগ/i.test(statusStr);

    const newRec: CentralCadetRecord = {
      internalRecordId,
      cadetNumber,
      exCadetNumber: safeCleanText(body.exCadetNumber || "", 64),
      claimStatus: "UNCLAIMED",
      claimedByUserId: null,
      claimedByPermanentUserId: null,
      linkedCadetProfileId: null,
      claimedAt: null,
      claimApprovedBy: null,
      claimApprovedByName: null,

      fullName,
      alternativeName: safeCleanText(body.alternativeName || "", 160),
      banglaName: safeCleanText(body.banglaName || "", 160),
      fatherName: safeCleanText(body.fatherName || "", 160),
      motherName: safeCleanText(body.motherName || "", 160),
      gender: safeCleanText(body.gender || "", 32),
      dateOfBirth: safeCleanText(body.dateOfBirth || "", 64),
      allDatesOfBirth: body.dateOfBirth ? [safeCleanText(body.dateOfBirth, 64)] : [],
      bloodGroup: safeCleanText(body.bloodGroup || "", 16),
      mobileNumber: safeCleanText(body.mobileNumber || "", 40),
      allMobileNumbers: body.mobileNumber ? [safeCleanText(body.mobileNumber, 40)] : [],
      guardianContact: safeCleanText(body.guardianContact || "", 40),
      nidOrBirthCert: safeCleanText(body.nidOrBirthCert || "", 80),
      emailAddress: safeCleanText(body.emailAddress || "", 160),
      allEmails: body.emailAddress ? [safeCleanText(body.emailAddress, 160)] : [],

      batch: safeCleanText(body.batch || "", 80),
      wing: safeCleanText(body.wing || "", 64),
      rank: safeCleanText(body.rank || "", 80),
      currentOrFormerStatus: statusStr,
      isFormerCadet,
      platoonResponsibility: safeCleanText(body.platoonResponsibility || "", 160),
      servicePeriod: safeCleanText(body.servicePeriod || "", 120),
      previousDesignation: safeCleanText(body.previousDesignation || "", 120),
      certificateInfo: safeCleanText(body.certificateInfo || "", 300),
      additionalServiceRecords: safeCleanText(body.additionalServiceRecords || "", 500),

      institution: safeCleanText(body.institution || "", 180),
      division: safeCleanText(body.division || "", 80),
      district: safeCleanText(body.district || "", 80),
      upazila: safeCleanText(body.upazila || "", 120),
      fullAddress: safeCleanText(body.fullAddress || "", 500),
      departmentOrGroup: safeCleanText(body.departmentOrGroup || "", 120),

      profilePhotoUrl:
        typeof body.profilePhotoUrl === "string" && body.profilePhotoUrl.length <= 500000
          ? body.profilePhotoUrl
          : "",
      existingProfileUrl: safeCleanText(body.existingProfileUrl || "", 300),
      sourceFiles: Array.isArray(body.sourceFiles)
        ? body.sourceFiles.map((s: unknown) => safeCleanText(s, 120)).filter(Boolean)
        : [],
      otherDocuments: [],

      additionalNotes: safeCleanText(body.additionalNotes || "", 1000),
      nationality: safeCleanText(body.nationality || "", 64),
      dataSource: "admin_manual",
      importBatchId: "MANUAL-ENTRY",
      importedAt: nowIso,
      importedBy: actor.name || actor.email || "Administrator",
      rawImportedFields: {
        cadetNumber,
        fullName,
        source: "admin_manual",
      },
      missingFields: [],
      duplicateFlags: [],
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    newRec.missingFields = computeMissingFields(newRec);
    store.records = detectDuplicateFlags([newRec, ...store.records]);
    store.history.unshift({
      id: `hist_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
      cadetRecordId: internalRecordId,
      cadetNumber,
      action: "IMPORTED",
      actorUid: actor.uid || actor.id,
      actorName: actor.name || actor.email || "Administrator",
      source: "admin_manual",
      details: `Manually added Cadet ${fullName} (${cadetNumber}) to Central Cadet Database.`,
      timestamp: nowIso,
    });
    writeCentralStore(store);

    const sysStore = readCadetSystemStore();
    sysStore.auditLogs.unshift(
      makeCadetSystemAuditEntry({
        actor,
        action: "CENTRAL_CADET_ADDED",
        targetCadetNumber: cadetNumber,
        details: `Added record ${fullName} (${cadetNumber}) to Central Cadet Database.`,
      })
    );
    writeCadetSystemStore(sysStore);

    return res.status(201).json({
      success: true,
      record: store.records.find((r) => r.internalRecordId === internalRecordId),
    });
  });

  app.patch("/api/admin/central-cadets/:recordId", requireAuth(fullAdminRoles), (req, res) => {
    if (!verifySameOriginMutation(req)) {
      return res.status(403).json({ error: "Cross-origin request rejected" });
    }
    const actor = (req as any).serverUser;
    const recordId = safeCleanText(req.params.recordId, 128);
    const body = req.body || {};
    const store = readCentralStore();
    const idx = store.records.findIndex((r) => r.internalRecordId === recordId);
    if (idx < 0) {
      return res.status(404).json({ error: "Central Cadet record not found" });
    }
    const prev = store.records[idx];
    const editableFields: Array<keyof CentralCadetRecord> = [
      "exCadetNumber",
      "fullName",
      "alternativeName",
      "banglaName",
      "fatherName",
      "motherName",
      "gender",
      "dateOfBirth",
      "bloodGroup",
      "mobileNumber",
      "guardianContact",
      "nidOrBirthCert",
      "emailAddress",
      "batch",
      "wing",
      "rank",
      "currentOrFormerStatus",
      "platoonResponsibility",
      "servicePeriod",
      "previousDesignation",
      "certificateInfo",
      "additionalServiceRecords",
      "institution",
      "division",
      "district",
      "upazila",
      "fullAddress",
      "departmentOrGroup",
      "profilePhotoUrl",
      "existingProfileUrl",
      "additionalNotes",
      "nationality",
    ];

    const changedFields: Record<string, { before: any; after: any }> = {};
    const next: CentralCadetRecord = { ...prev };

    for (const field of editableFields) {
      if (body[field] !== undefined) {
        const nextVal =
          field === "profilePhotoUrl"
            ? typeof body[field] === "string" && body[field].length <= 500000
              ? body[field].trim()
              : prev.profilePhotoUrl
            : safeCleanText(body[field], 1000);
        if (nextVal !== prev[field]) {
          changedFields[field] = { before: prev[field], after: nextVal };
          (next as any)[field] = nextVal;
        }
      }
    }
    if (typeof body.currentPhotoUrl === "string" && body.currentPhotoUrl.length <= 500000) {
      const nextCurrentPhoto = body.currentPhotoUrl.trim();
      if (nextCurrentPhoto !== (prev.currentPhotoUrl || "")) {
        changedFields.currentPhotoUrl = { before: prev.currentPhotoUrl || "", after: nextCurrentPhoto };
        next.currentPhotoUrl = nextCurrentPhoto || undefined;
      }
    }
    if (changedFields.profilePhotoUrl || changedFields.currentPhotoUrl) {
      const activePhotoUrl = String(
        changedFields.currentPhotoUrl?.after ??
          changedFields.profilePhotoUrl?.after ??
          next.currentPhotoUrl ??
          next.profilePhotoUrl ??
          ""
      ).trim();
      if (activePhotoUrl) {
        next.profilePhotoUrl = next.profilePhotoUrl || activePhotoUrl;
        next.currentPhotoUrl = activePhotoUrl;
        if (!next.originalPhotoUrl) {
          next.originalPhotoUrl = activePhotoUrl;
        }
        next.originalPhotoRef = next.originalPhotoRef || "historical_import_url";
        next.currentPhotoRef = next.currentPhotoRef || "admin_edit";
        next.photoApprovalStatus = "APPROVED";
        next.photoVersion = (Number(prev.photoVersion || 0) || 0) + 1;
        next.photoUpdatedAt = new Date().toISOString();
      }
    }
    if (typeof body.isFormerCadet === "boolean" && body.isFormerCadet !== prev.isFormerCadet) {
      changedFields.isFormerCadet = { before: prev.isFormerCadet, after: body.isFormerCadet };
      next.isFormerCadet = body.isFormerCadet;
    }

    const nowIso = new Date().toISOString();
    next.updatedAt = nowIso;
    next.missingFields = computeMissingFields(next);

    store.records[idx] = next;
    store.records = detectDuplicateFlags(store.records);

    store.history.unshift({
      id: `hist_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
      cadetRecordId: recordId,
      cadetNumber: prev.cadetNumber,
      action: "ADMIN_EDITED",
      actorUid: actor.uid || actor.id,
      actorName: actor.name || actor.email || "Administrator",
      source: "admin_edit",
      details:
        safeCleanText(body.editReason || "", 300) ||
        `Edited fields: ${Object.keys(changedFields).join(", ") || "none"}`,
      changedFields,
      timestamp: nowIso,
    });
    writeCentralStore(store);

    const sysStore = readCadetSystemStore();
    sysStore.auditLogs.unshift(
      makeCadetSystemAuditEntry({
        actor,
        action: "CENTRAL_CADET_UPDATED",
        targetCadetNumber: prev.cadetNumber,
        details: `Admin updated Central Cadet record ${prev.cadetNumber} (${Object.keys(changedFields).join(", ") || "metadata"}).`,
      })
    );
    writeCadetSystemStore(sysStore);

    return res.json({
      success: true,
      record: store.records.find((r) => r.internalRecordId === recordId),
    });
  });

  app.post(
    "/api/admin/central-cadets/import/preview",
    requireAuth(fullAdminRoles),
    (req, res) => {
      const store = readCentralStore();
      const incoming = Array.isArray(req.body?.records) ? (req.body.records as CentralCadetRecord[]) : [];
      if (incoming.length === 0) {
        return res.status(400).json({ error: "No parsed rows supplied for import preview." });
      }
      const { newRecords, conflicts } = previewImportBatch(incoming, store.records);
      return res.json({
        totalRows: incoming.length,
        insertableCount: newRecords.length,
        conflictCount: conflicts.length,
        newRecordsPreview: newRecords.slice(0, 50),
        conflicts,
      });
    }
  );

  app.post(
    "/api/admin/central-cadets/import/commit",
    requireAuth(fullAdminRoles),
    (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      const actor = (req as any).serverUser;
      const incoming = Array.isArray(req.body?.records) ? (req.body.records as CentralCadetRecord[]) : [];
      const sourceType = safeCleanText(req.body?.sourceType || "csv_import", 40) as CentralCadetRecord["dataSource"];
      const fileName = safeCleanText(req.body?.fileName || "Uploaded Dataset", 180);

      if (incoming.length === 0) {
        return res.status(400).json({ error: "No records provided to commit." });
      }

      const store = readCentralStore();
      const nowIso = new Date().toISOString();
      const backupId = `bkp_${Date.now()}_${crypto.randomBytes(2).toString("hex")}`;

      // Create pre-import backup snapshot (keep latest 10 backups)
      store.backups.unshift({
        id: backupId,
        createdAt: nowIso,
        createdBy: actor.name || actor.email || "Administrator",
        reason: `Pre-import backup before ${fileName}`,
        recordCount: store.records.length,
        snapshot: store.records,
      });
      store.backups = store.backups.slice(0, 10);

      const { newRecords, conflicts } = previewImportBatch(incoming, store.records);
      const batchId = `IMP-${Date.now().toString(36).toUpperCase()}`;

      const finalizedInserts = newRecords.map((r) => ({
        ...r,
        dataSource: sourceType || "csv_import",
        importBatchId: batchId,
        importedAt: nowIso,
        importedBy: actor.name || actor.email || "Administrator",
        claimStatus: "UNCLAIMED" as const,
        claimedByUserId: null,
        claimedByPermanentUserId: null,
        linkedCadetProfileId: null,
        claimedAt: null,
        claimApprovedBy: null,
        claimApprovedByName: null,
        createdAt: nowIso,
        updatedAt: nowIso,
      }));

      store.records = detectDuplicateFlags([...store.records, ...finalizedInserts]);

      const logEntry: CadetImportLog = {
        id: `implog_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
        batchId,
        sourceType: sourceType || "csv_import",
        fileName,
        importedBy: actor.name || actor.email || "Administrator",
        importedByUid: actor.uid || actor.id,
        importedAt: nowIso,
        totalRows: incoming.length,
        insertedCount: finalizedInserts.length,
        conflictCount: conflicts.filter((c) => c.actionTaken === "flagged").length,
        skippedCount: conflicts.filter((c) => c.actionTaken === "skipped").length,
        backupId,
        conflicts,
      };
      store.importLogs.unshift(logEntry);

      for (const inserted of finalizedInserts.slice(0, 200)) {
        store.history.unshift({
          id: `hist_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
          cadetRecordId: inserted.internalRecordId,
          cadetNumber: inserted.cadetNumber,
          action: "IMPORTED",
          actorUid: actor.uid || actor.id,
          actorName: actor.name || actor.email || "Administrator",
          source: batchId,
          details: `Imported from ${fileName} (${batchId}).`,
          timestamp: nowIso,
        });
      }

      writeCentralStore(store);

      const sysStore = readCadetSystemStore();
      sysStore.auditLogs.unshift(
        makeCadetSystemAuditEntry({
          actor,
          action: "CENTRAL_CADETS_IMPORTED",
          details: `Imported ${finalizedInserts.length} new records from ${fileName} (${conflicts.length} conflicts flagged without overwriting). Backup: ${backupId}.`,
        })
      );
      writeCadetSystemStore(sysStore);

      return res.status(201).json({
        success: true,
        importLog: logEntry,
        stats: buildOverviewStats(store),
      });
    }
  );

  // Admin Bulk Photo Import from Excel (Image Links mapped to Cadet Records)
  app.post(
    "/api/admin/central-cadets/bulk-photo-import",
    rateLimit(5 * 60 * 1000, 30),
    requireAuth(fullAdminRoles),
    (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      const actor = (req as any).serverUser || {};
      const items = Array.isArray(req.body?.items) ? req.body.items : [];
      const fileName = safeCleanText(req.body?.fileName || "Excel Photo Import", 180);
      const overwriteExisting = req.body?.overwriteExisting !== false;

      if (items.length === 0) {
        return res.status(400).json({ error: "No image rows provided for bulk photo upload." });
      }
      if (items.length > 1000) {
        return res.status(400).json({ error: "Bulk photo import is limited to 1,000 rows per batch." });
      }

      const normalizeSubmittedPhotoUrl = (raw: unknown): string | null => {
        if (typeof raw !== "string") return null;
        const trimmed = raw.replace(/[\u0000-\u001F\u007F]/g, "").trim();
        if (!trimmed || trimmed.length > 1200) return null;
        if (/^(javascript|vbscript|data:text\/html)/i.test(trimmed)) return null;

        // Normalize Google Drive file share URLs to direct image thumbnail URLs
        const driveFileMatch =
          trimmed.match(/https?:\/\/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/i) ||
          trimmed.match(/https?:\/\/drive\.google\.com\/open\?id=([a-zA-Z0-9_-]+)/i) ||
          trimmed.match(/https?:\/\/drive\.google\.com\/uc\?(?:[^#]*&)?id=([a-zA-Z0-9_-]+)/i);
        if (driveFileMatch?.[1]) {
          return `https://drive.google.com/thumbnail?id=${driveFileMatch[1]}&sz=w1000`;
        }

        if (
          trimmed.startsWith("https://") ||
          trimmed.startsWith("http://") ||
          trimmed.startsWith("/assets/") ||
          trimmed.startsWith("/uploads/") ||
          trimmed.startsWith("assets/")
        ) {
          return trimmed;
        }
        return null;
      };

      const store = readCentralStore();
      const nowIso = new Date().toISOString();
      const backupId = `bkp_photo_${Date.now()}_${crypto.randomBytes(2).toString("hex")}`;

      store.backups.unshift({
        id: backupId,
        createdAt: nowIso,
        createdBy: actor.name || actor.email || "Administrator",
        reason: `Pre-Excel-photo-import backup before ${fileName}`,
        recordCount: store.records.length,
        snapshot: store.records,
      });
      store.backups = store.backups.slice(0, 10);

      // Lookup indexes for accurate matching
      const byRecordId = new Map<string, number>();
      const byCadetNumber = new Map<string, number>();
      const byExCadetNumber = new Map<string, number>();
      const byFullNameCounts = new Map<string, number[]>();

      store.records.forEach((rec, idx) => {
        if (rec.internalRecordId) {
          byRecordId.set(rec.internalRecordId.trim().toUpperCase(), idx);
        }
        [rec.cadetNumber, rec.officialCadetNumber, rec.linkedProfileCadetNumber]
          .filter(Boolean)
          .forEach((num) => {
            byCadetNumber.set(String(num).trim().toUpperCase(), idx);
          });
        if (rec.exCadetNumber) {
          byExCadetNumber.set(rec.exCadetNumber.trim().toUpperCase(), idx);
        }
        const cleanName = String(rec.fullName || "")
          .toLowerCase()
          .replace(/\s+/g, " ")
          .trim();
        if (cleanName) {
          const list = byFullNameCounts.get(cleanName) || [];
          list.push(idx);
          byFullNameCounts.set(cleanName, list);
        }
      });

      const sysStore = readCadetSystemStore();
      let updatedCount = 0;
      let unchangedCount = 0;
      let unmatchedCount = 0;
      let invalidCount = 0;
      const updatedRecords: CentralCadetRecord[] = [];
      const results: Array<{
        rowIndex: number;
        identifier: string;
        cadetNumber?: string;
        fullName?: string;
        status: "updated" | "unchanged" | "unmatched" | "invalid_url";
        imageUrl?: string;
        reason: string;
      }> = [];

      items.forEach((rawItem: any, idx: number) => {
        const rowIndex = Number(rawItem?.rowIndex || idx + 1);
        const rawId = safeCleanText(rawItem?.internalRecordId || "", 128);
        const rawCadetNo = safeCleanText(rawItem?.cadetNumber || "", 64);
        const rawExNo = safeCleanText(rawItem?.exCadetNumber || "", 64);
        const rawName = safeCleanText(rawItem?.fullName || "", 200);
        const identifierLabel = rawCadetNo || rawExNo || rawId || rawName || `Row #${rowIndex}`;

        const normalizedUrl = normalizeSubmittedPhotoUrl(rawItem?.imageUrl);
        if (!normalizedUrl) {
          invalidCount += 1;
          results.push({
            rowIndex,
            identifier: identifierLabel,
            cadetNumber: rawCadetNo,
            fullName: rawName,
            status: "invalid_url",
            reason: "Missing or invalid image link URL.",
          });
          return;
        }

        let targetIdx: number | undefined;
        if (rawId && byRecordId.has(rawId.toUpperCase())) {
          targetIdx = byRecordId.get(rawId.toUpperCase());
        } else if (rawCadetNo && byCadetNumber.has(rawCadetNo.toUpperCase())) {
          targetIdx = byCadetNumber.get(rawCadetNo.toUpperCase());
        } else if (rawExNo && byExCadetNumber.has(rawExNo.toUpperCase())) {
          targetIdx = byExCadetNumber.get(rawExNo.toUpperCase());
        } else if (rawCadetNo && byExCadetNumber.has(rawCadetNo.toUpperCase())) {
          targetIdx = byExCadetNumber.get(rawCadetNo.toUpperCase());
        } else if (rawName) {
          const cleanName = rawName.toLowerCase().replace(/\s+/g, " ").trim();
          const nameHits = byFullNameCounts.get(cleanName) || [];
          if (nameHits.length === 1) {
            targetIdx = nameHits[0];
          }
        }

        if (targetIdx === undefined) {
          unmatchedCount += 1;
          results.push({
            rowIndex,
            identifier: identifierLabel,
            cadetNumber: rawCadetNo,
            fullName: rawName,
            status: "unmatched",
            imageUrl: normalizedUrl,
            reason: "No unique Central Cadet Database record matched this identifier.",
          });
          return;
        }

        const prev = store.records[targetIdx];
        const prevActive = String(
          prev.currentPhotoUrl || prev.originalPhotoUrl || prev.profilePhotoUrl || ""
        ).trim();

        if (prevActive === normalizedUrl || (prevActive && !overwriteExisting)) {
          unchangedCount += 1;
          results.push({
            rowIndex,
            identifier: identifierLabel,
            cadetNumber: prev.cadetNumber,
            fullName: prev.fullName,
            status: "unchanged",
            imageUrl: prevActive,
            reason:
              prevActive === normalizedUrl
                ? "Photo link is already identical."
                : "Existing photo preserved (overwrite disabled).",
          });
          return;
        }

        const nextVersion = Math.max(1, Number(prev.photoVersion || 0) + 1);
        const nextRec: CentralCadetRecord = {
          ...prev,
          profilePhotoUrl: overwriteExisting || !prev.profilePhotoUrl ? normalizedUrl : prev.profilePhotoUrl,
          originalPhotoUrl: overwriteExisting || !prev.originalPhotoUrl ? normalizedUrl : prev.originalPhotoUrl,
          originalPhotoRef: prev.originalPhotoRef || "historical_import_url",
          currentPhotoUrl: normalizedUrl,
          currentPhotoRef: "excel_bulk_import",
          photoVersion: nextVersion,
          photoUpdatedAt: nowIso,
          photoUpdatedByUserId: actor.uid || actor.id || "admin",
          photoApprovalStatus: "APPROVED",
          updatedAt: nowIso,
        };
        nextRec.missingFields = computeMissingFields(nextRec);
        store.records[targetIdx] = nextRec;
        updatedRecords.push(nextRec);
        updatedCount += 1;

        store.photoHistory.unshift({
          id: `pht_xl_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
          cadetRecordId: prev.internalRecordId,
          cadetNumber: prev.cadetNumber,
          userId: prev.claimedByUserId || "",
          previousPhotoUrl: prevActive,
          previousPhotoRef: prev.currentPhotoRef || prev.originalPhotoRef || "",
          photoUrl: normalizedUrl,
          storageReference: `excel_import://${fileName}`,
          photoType: "ORIGINAL",
          uploadedAt: nowIso,
          uploadedBy: actor.uid || actor.id || "admin",
          uploadedByName: actor.name || actor.email || "Administrator",
          fileName,
          fileSize: 0,
          imageType: "external-url",
          approvalStatus: "APPROVED",
          versionNumber: nextVersion,
          reviewNote: `Bulk Excel photo link import (${fileName})`,
          reviewedBy: actor.uid || actor.id || "admin",
          reviewedByName: actor.name || actor.email || "Administrator",
          reviewedAt: nowIso,
        });

        store.history.unshift({
          id: `hist_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
          cadetRecordId: prev.internalRecordId,
          cadetNumber: prev.cadetNumber,
          action: "ADMIN_EDITED",
          actorUid: actor.uid || actor.id || "admin",
          actorName: actor.name || actor.email || "Administrator",
          source: "excel_photo_import",
          details: `Updated photo via Excel import (${fileName})`,
          changedFields: {
            currentPhotoUrl: { before: prevActive, after: normalizedUrl },
          },
          timestamp: nowIso,
        });

        // Also sync linked cadetProfile & publicCadetVerification if present
        if (prev.linkedCadetProfileId) {
          const cpIdx = sysStore.cadetProfiles.findIndex(
            (cp: any) =>
              cp.id === prev.linkedCadetProfileId || cp.userId === prev.claimedByUserId
          );
          if (cpIdx >= 0) {
            sysStore.cadetProfiles[cpIdx] = {
              ...sysStore.cadetProfiles[cpIdx],
              photoUrl: normalizedUrl,
              currentPhotoUrl: normalizedUrl,
              originalPhotoUrl: sysStore.cadetProfiles[cpIdx].originalPhotoUrl || normalizedUrl,
              photoApprovalStatus: "APPROVED",
              publicPhotoApproved: true,
              updatedAt: nowIso,
            };
          }
          const pubIdx = sysStore.publicCadetVerifications.findIndex(
            (pv: any) =>
              pv.cadetProfileId === prev.linkedCadetProfileId ||
              pv.cadetNumber === prev.cadetNumber
          );
          if (pubIdx >= 0) {
            sysStore.publicCadetVerifications[pubIdx] = {
              ...sysStore.publicCadetVerifications[pubIdx],
              photoUrl: normalizedUrl,
              publicPhotoApproved: true,
              updatedAt: nowIso,
            };
          }
        }

        results.push({
          rowIndex,
          identifier: identifierLabel,
          cadetNumber: prev.cadetNumber,
          fullName: prev.fullName,
          status: "updated",
          imageUrl: normalizedUrl,
          reason: "Photo updated in Central Cadet Database.",
        });
      });

      if (updatedCount > 0) {
        store.photoHistory = store.photoHistory.slice(0, 500);
        writeCentralStore(store);

        sysStore.auditLogs.unshift(
          makeCadetSystemAuditEntry({
            actor,
            action: "CENTRAL_CADET_UPDATED",
            details: `Bulk Excel photo import (${fileName}): updated ${updatedCount} cadet photo(s), ${unchangedCount} unchanged, ${unmatchedCount} unmatched. Backup: ${backupId}.`,
          })
        );
        writeCadetSystemStore(sysStore);
      }

      return res.json({
        success: true,
        backupId,
        totalRows: items.length,
        updatedCount,
        unchangedCount,
        unmatchedCount,
        invalidCount,
        updatedRecords,
        results,
        stats: buildOverviewStats(store),
      });
    }
  );

  // Admin Review Claim Request: Approve / Reject / Request Additional Info / Manual Verification
  app.patch(
    "/api/admin/central-cadets/claims/:claimId",
    requireAuth(fullAdminRoles),
    (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      const actor = (req as any).serverUser;
      const claimId = safeCleanText(req.params.claimId, 128);
      const action = safeCleanText(req.body?.action || "", 40);
      const adminNotes = safeCleanText(req.body?.adminNotes || "", 1000);
      const infoRequestMessage = safeCleanText(req.body?.infoRequestMessage || "", 600);

      if (!["approve", "reject", "request_info", "manual_verification"].includes(action)) {
        return res.status(400).json({ error: "Invalid claim review action." });
      }

      const store = readCentralStore();
      const cIdx = store.claims.findIndex((c) => c.id === claimId);
      if (cIdx < 0) {
        return res.status(404).json({ error: "Claim request not found." });
      }

      const claim = store.claims[cIdx];
      const recIdx = store.records.findIndex((r) => r.internalRecordId === claim.cadetRecordId);
      if (recIdx < 0) {
        return res.status(404).json({ error: "Linked Central Cadet record not found." });
      }
      const record = store.records[recIdx];
      const nowIso = new Date().toISOString();
      const actorName = actor.name || actor.email || "Administrator";
      const actorUid = actor.uid || actor.id;

      if (action === "approve") {
        // Enforce 1 Central Record = 1 Approved User Account
        if (
          record.claimStatus === "CLAIMED" &&
          record.claimedByUserId &&
          record.claimedByUserId !== claim.submittedUserId
        ) {
          return res.status(409).json({
            error: `Cadet No. ${record.cadetNumber} is already claimed and approved for another user (${record.claimedByPermanentUserId || record.claimedByUserId}). Duplicate active links are strictly blocked.`,
          });
        }

        const activeConflictLink = store.profileLinks.find(
          (l) =>
            l.status === "ACTIVE" &&
            ((l.cadetRecordId === record.internalRecordId && l.userId !== claim.submittedUserId) ||
              (l.userId === claim.submittedUserId && l.cadetRecordId !== record.internalRecordId))
        );
        if (activeConflictLink) {
          return res.status(409).json({
            error: `1-to-1 identity lock violation: Link already exists between ${activeConflictLink.cadetNumber} and user ${activeConflictLink.permanentUserId}.`,
          });
        }

        const sysStore = readCadetSystemStore();
        const conflictingCadetProfile = sysStore.cadetProfiles.find(
          (cp: any) =>
            (cp.userId === claim.submittedUserId &&
              cleanRawCell(cp.cadetNumber).toUpperCase() !== cleanRawCell(record.cadetNumber).toUpperCase()) ||
            (cleanRawCell(cp.cadetNumber).toUpperCase() === cleanRawCell(record.cadetNumber).toUpperCase() &&
              cp.userId !== claim.submittedUserId)
        );
        if (conflictingCadetProfile) {
          return res.status(409).json({
            error: `Conflict detected in Cadet Profiles (${conflictingCadetProfile.cadetNumber} -> ${conflictingCadetProfile.userId}). Cannot violate 1-to-1 identity linking.`,
          });
        }

        const selectedInitialPhotoSource =
          req.body?.selectedInitialPhotoSource === "submitted" ? "submitted" : "historical";

        // Update Claim Request
        store.claims[cIdx] = {
          ...claim,
          status: "APPROVED",
          selectedInitialPhotoSource,
          adminNotes,
          reviewedBy: actorUid,
          reviewedByName: actorName,
          reviewedAt: nowIso,
          updatedAt: nowIso,
          history: [
            ...(claim.history || []),
            {
              action: "APPROVED",
              actor: actorName,
              note: adminNotes || "Claim approved and linked to official Cadet Profile.",
              timestamp: nowIso,
            },
          ],
        };

        // Mark any competing pending claims on this same record as REJECTED due to approved primary claim
        store.claims = store.claims.map((other, idx) => {
          if (
            idx !== cIdx &&
            other.cadetRecordId === record.internalRecordId &&
            ["PENDING_VERIFICATION", "ADDITIONAL_INFO_REQUESTED", "MANUAL_VERIFICATION"].includes(
              other.status
            )
          ) {
            return {
              ...other,
              status: "REJECTED",
              adminNotes: `Superseded: Record ${record.cadetNumber} was verified and linked to the rightful owner.`,
              reviewedBy: actorUid,
              reviewedByName: actorName,
              reviewedAt: nowIso,
              updatedAt: nowIso,
              history: [
                ...(other.history || []),
                {
                  action: "SUPERSEDED_REJECTED",
                  actor: actorName,
                  note: "Another claim for this cadet number was verified and approved.",
                  timestamp: nowIso,
                },
              ],
            };
          }
          return other;
        });

        // Link Central Cadet Record
        const targetUid = claim.submittedUserId;
        const uIdx = sysStore.users.findIndex((u: any) => u.uid === targetUid);
        const existingUser = uIdx >= 0 ? sysStore.users[uIdx] : null;
        const pIdx = sysStore.userProfiles.findIndex((p: any) => p.uid === targetUid);
        const existingPersonal = pIdx >= 0 ? sysStore.userProfiles[pIdx] : null;
        const permanentUserId =
          existingUser?.permanentUserId || claim.submittedPermanentUserId || makePermanentUserId(targetUid);

        // Preserve original historical photo cleanly while allowing optional submitted claim photo selection
        const originalPhotoUrl = getOriginalPhotoUrl(record);
        const originalPhotoRef = record.originalPhotoRef || (originalPhotoUrl ? "historical_import_url" : "");
        const submittedPhotoUrl = claim.verificationDetails?.submittedPhotoUrl || "";
        const submittedPhotoRef = claim.verificationDetails?.submittedPhotoRef || "";

        ensureOriginalPhotoHistoryEntry(store, record, targetUid);

        let initialActivePhotoUrl = originalPhotoUrl || submittedPhotoUrl || existingUser?.photoURL || "";
        let initialActivePhotoRef =
          originalPhotoUrl
            ? originalPhotoRef
            : submittedPhotoUrl
            ? submittedPhotoRef || "claim_submitted_photo"
            : "";
        let initialPhotoVersion = originalPhotoUrl ? 1 : submittedPhotoUrl ? 1 : 0;

        if (selectedInitialPhotoSource === "submitted" && submittedPhotoUrl) {
          initialActivePhotoUrl = submittedPhotoUrl;
          initialActivePhotoRef = submittedPhotoRef || "claim_submitted_photo";
          const maxV = store.photoHistory
            .filter((p) => p.cadetRecordId === record.internalRecordId)
            .reduce((m, p) => Math.max(m, p.versionNumber || 0), 0);
          initialPhotoVersion = maxV + 1;
          store.photoHistory.unshift({
            id: `pht_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
            cadetRecordId: record.internalRecordId,
            cadetNumber: record.cadetNumber,
            userId: targetUid,
            previousPhotoUrl: originalPhotoUrl || "",
            previousPhotoRef: originalPhotoRef || "",
            photoUrl: submittedPhotoUrl,
            storageReference: initialActivePhotoRef,
            photoType: "USER_UPLOADED",
            uploadedAt: claim.submittedAt || nowIso,
            uploadedBy: targetUid,
            uploadedByName: claim.submittedFullName || "Claimant",
            fileName: claim.verificationDetails?.submittedPhotoFileName || "claim-submitted.jpg",
            fileSize: 0,
            imageType: "image/jpeg",
            approvalStatus: "APPROVED",
            versionNumber: initialPhotoVersion,
            reviewNote: "Approved as initial active photo from claim submission (historical original preserved).",
            reviewedBy: actorUid,
            reviewedByName: actorName,
            reviewedAt: nowIso,
          });
        } else if (!originalPhotoUrl && submittedPhotoUrl) {
          const maxV = store.photoHistory
            .filter((p) => p.cadetRecordId === record.internalRecordId)
            .reduce((m, p) => Math.max(m, p.versionNumber || 0), 0);
          initialPhotoVersion = maxV + 1;
          store.photoHistory.unshift({
            id: `pht_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
            cadetRecordId: record.internalRecordId,
            cadetNumber: record.cadetNumber,
            userId: targetUid,
            previousPhotoUrl: "",
            previousPhotoRef: "",
            photoUrl: submittedPhotoUrl,
            storageReference: initialActivePhotoRef,
            photoType: "USER_UPLOADED",
            uploadedAt: claim.submittedAt || nowIso,
            uploadedBy: targetUid,
            uploadedByName: claim.submittedFullName || "Claimant",
            fileName: claim.verificationDetails?.submittedPhotoFileName || "claim-submitted.jpg",
            fileSize: 0,
            imageType: "image/jpeg",
            approvalStatus: "APPROVED",
            versionNumber: initialPhotoVersion,
            reviewNote: "Approved submitted photo where no historical photo existed.",
            reviewedBy: actorUid,
            reviewedByName: actorName,
            reviewedAt: nowIso,
          });
        }

        const officialCadetNumber = String(record.officialCadetNumber || record.cadetNumber).trim();
        const activeProfileNumber = String(record.linkedProfileCadetNumber || officialCadetNumber).trim();

        store.records[recIdx] = {
          ...record,
          officialCadetNumber,
          linkedProfileCadetNumber: activeProfileNumber,
          claimStatus: "CLAIMED",
          claimedByUserId: targetUid,
          claimedByPermanentUserId: permanentUserId,
          linkedCadetProfileId: targetUid,
          claimedAt: nowIso,
          claimApprovedBy: actorUid,
          claimApprovedByName: actorName,
          originalPhotoUrl: originalPhotoUrl || undefined,
          originalPhotoRef: originalPhotoRef || undefined,
          currentPhotoUrl: initialActivePhotoUrl || undefined,
          currentPhotoRef: initialActivePhotoRef || undefined,
          photoVersion: initialPhotoVersion,
          photoUpdatedAt: nowIso,
          photoUpdatedByUserId: targetUid,
          photoApprovalStatus: initialActivePhotoUrl ? "APPROVED" : undefined,
          updatedAt: nowIso,
        };

        const profileLink: CadetProfileLink = {
          id: `lnk_${targetUid}_${record.cadetNumber.replace(/[^A-Za-z0-9_-]/g, "")}`,
          userId: targetUid,
          permanentUserId,
          cadetRecordId: record.internalRecordId,
          cadetProfileId: targetUid,
          cadetNumber: activeProfileNumber,
          officialCadetNumber,
          linkedAt: nowIso,
          linkedBy: actorUid,
          linkedByName: actorName,
          claimRequestId: claim.id,
          status: "ACTIVE",
        };
        const existingLinkIdx = store.profileLinks.findIndex(
          (l) => l.userId === targetUid && l.cadetRecordId === record.internalRecordId
        );
        if (existingLinkIdx >= 0) store.profileLinks[existingLinkIdx] = profileLink;
        else store.profileLinks.unshift(profileLink);

        store.history.unshift({
          id: `hist_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
          cadetRecordId: record.internalRecordId,
          cadetNumber: record.cadetNumber,
          action: "CLAIM_APPROVED",
          actorUid,
          actorName,
          source: "admin_claim_approval",
          details: `Approved claim ${claim.id}: linked Central Cadet ${officialCadetNumber} to User ${permanentUserId} (${claim.registeredEmail || targetUid}).`,
          timestamp: nowIso,
        });

        // Create/Link Official Cadet Profile in cadetSystemStore preserving permanent User ID & registered Gmail
        const mappedCadetStatus = record.isFormerCadet ? "Ex-Cadet" : "Active Cadet";
        const cleanWing = /navy/i.test(record.wing)
          ? "Navy"
          : /air/i.test(record.wing)
          ? "Air"
          : "Army";
        const publicVerificationId = `BNCC-VRF-${activeProfileNumber.replace(/[^A-Z0-9-]/g, "")}`;
        const existingProfileIdx = sysStore.cadetProfiles.findIndex((cp: any) => cp.userId === targetUid);

        const linkedCadetProfile = {
          id: targetUid,
          userId: targetUid,
          permanentUserId,
          centralRecordId: record.internalRecordId,
          cadetNumber: activeProfileNumber,
          officialCadetNumber,
          currentProfileCadetNumber: activeProfileNumber,
          publicVerificationId,
          fullNameEnglish: record.fullName,
          fullNameBangla: record.banglaName || "",
          photoUrl: initialActivePhotoUrl,
          originalPhotoUrl: originalPhotoUrl || "",
          originalPhotoRef: originalPhotoRef || "",
          importSource: record.dataSource || "legacy_import_2026",
          importedAt: record.importedAt || record.createdAt || nowIso,
          currentPhotoUrl: initialActivePhotoUrl,
          currentPhotoRef: initialActivePhotoRef,
          photoUploadedAt: nowIso,
          photoUploadedByUserId: selectedInitialPhotoSource === "submitted" ? targetUid : "system",
          photoVersion: initialPhotoVersion,
          photoApprovalStatus: initialActivePhotoUrl ? "APPROVED" : undefined,
          publicPhotoApproved: true,
          wing: cleanWing,
          regiment: "Karnaphuli Regiment",
          battalion: "15 BNCC Battalion",
          company: "E Company",
          institution: record.institution || "Cox's Bazar City College",
          platoon: "Cox's Bazar City College Mixed Platoon",
          joiningDate: record.batch || nowIso.slice(0, 10),
          currentRank: record.rank || "Cadet",
          currentAppointment: record.platoonResponsibility || record.previousDesignation || "General Cadet",
          cadetStatus: mappedCadetStatus,
          verificationStatus: "Verified",
          previousUnitInfo: [
            record.batch ? `Batch: ${record.batch}` : "",
            record.exCadetNumber ? `Ex-Cadet No.: ${record.exCadetNumber}` : "",
            record.servicePeriod ? `Service Term: ${record.servicePeriod}` : "",
          ]
            .filter(Boolean)
            .join(" | "),
          approvedByUid: actorUid,
          approvedByName: actorName,
          approvedAt: nowIso,
          createdAt: existingProfileIdx >= 0 ? sysStore.cadetProfiles[existingProfileIdx].createdAt : nowIso,
          updatedAt: nowIso,
        };

        if (existingProfileIdx >= 0) {
          sysStore.cadetProfiles[existingProfileIdx] = linkedCadetProfile;
        } else {
          sysStore.cadetProfiles.unshift(linkedCadetProfile);
        }

        // Preserve user's current login email & UID; never overwrite auth email with historical email!
        const nextUser = {
          ...(existingUser || {}),
          uid: targetUid,
          permanentUserId,
          email: existingUser?.email || claim.registeredEmail || "",
          displayName: record.fullName || existingUser?.displayName || claim.submittedFullName,
          photoURL: initialActivePhotoUrl || existingUser?.photoURL || "",
          role:
            existingUser?.role && ["super_admin", "admin", "moderator", "sub_admin"].includes(existingUser.role)
              ? existingUser.role
              : mappedCadetStatus === "Active Cadet" || mappedCadetStatus === "Ex-Cadet"
              ? "cadet"
              : "user",
          accountStatus: existingUser?.accountStatus || "Active",
          isActive: true,
          cadetStatus: mappedCadetStatus,
          cadetProfileId: targetUid,
          cadetNumber: activeProfileNumber,
          officialCadetNumber,
          currentProfileCadetNumber: activeProfileNumber,
          profileUrl: `/profile/${targetUid}`,
          updatedAt: nowIso,
        };
        if (uIdx >= 0) sysStore.users[uIdx] = nextUser;
        else sysStore.users.unshift(nextUser);

        // Auto-sync historical personal info while preserving user-provided auth email & phone if set
        const nextPersonal = {
          ...(existingPersonal || {}),
          uid: targetUid,
          permanentUserId,
          fullNameEnglish: record.fullName || existingPersonal?.fullNameEnglish || claim.submittedFullName,
          fullNameBangla: record.banglaName || existingPersonal?.fullNameBangla || "",
          dob: record.dateOfBirth || existingPersonal?.dob || "",
          gender: record.gender || existingPersonal?.gender || "",
          bloodGroup: record.bloodGroup || existingPersonal?.bloodGroup || "",
          phone: record.mobileNumber || existingPersonal?.phone || "",
          email: existingUser?.email || claim.registeredEmail || existingPersonal?.email || "",
          emergencyContactPhone: record.guardianContact || existingPersonal?.emergencyContactPhone || "",
          presentAddress: record.fullAddress || existingPersonal?.presentAddress || "",
          institution: record.institution || existingPersonal?.institution || "Cox's Bazar City College",
          department: record.departmentOrGroup || existingPersonal?.department || "",
          photoURL: initialActivePhotoUrl || existingPersonal?.photoURL || "",
          updatedAt: nowIso,
        };
        if (pIdx >= 0) sysStore.userProfiles[pIdx] = nextPersonal;
        else sysStore.userProfiles.unshift(nextPersonal);

        // Record rank history & historical service link
        sysStore.rankHistory.unshift({
          id: `rnk_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
          userId: targetUid,
          cadetProfileId: targetUid,
          rank: linkedCadetProfile.currentRank,
          appointmentTitle: linkedCadetProfile.currentAppointment,
          promotionDate: record.batch || nowIso.slice(0, 10),
          approvedByUid: actorUid,
          approvedByName: actorName,
          approvalNotes: `Verified claim linking historical Cadet Record ${record.cadetNumber}`,
          createdAt: nowIso,
        });

        sysStore.serviceRecords.unshift({
          id: `srv_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
          userId: targetUid,
          cadetProfileId: targetUid,
          eventType: "DESIGNATED",
          title: `Historical Cadet Record Claim Verified (${record.cadetNumber})`,
          description: `Linked Central Cadet Record (${record.batch || "Historical"}) to permanent User ID ${permanentUserId}. ${record.additionalNotes || ""}`.trim(),
          unitInfo: `${cleanWing} Wing · ${record.institution || "CBCC"}`,
          effectiveDate: nowIso.slice(0, 10),
          recordedByUid: actorUid,
          recordedByName: actorName,
          createdAt: nowIso,
        });

        sysStore.auditLogs.unshift(
          makeCadetSystemAuditEntry({
            actor,
            action: "CADET_CLAIM_APPROVED",
            targetUserId: targetUid,
            targetCadetNumber: record.cadetNumber,
            details: `Approved claim ${claim.id} linking ${record.fullName} (${record.cadetNumber}) to ${permanentUserId}.`,
            afterState: linkedCadetProfile,
          })
        );

        writeCentralStore(store);
        writeCadetSystemStore(sysStore);

        return res.json({
          success: true,
          claim: store.claims[cIdx],
          record: store.records[recIdx],
          profileLink,
          photoHistory: store.photoHistory
            .filter((p) => p.cadetRecordId === record.internalRecordId)
            .sort((a, b) => (b.versionNumber || 0) - (a.versionNumber || 0)),
          cadetProfile: linkedCadetProfile,
          user: nextUser,
          userProfile: nextPersonal,
          publicVerification: buildPublicCadetProjection(linkedCadetProfile),
        });
      }

      if (action === "reject") {
        store.claims[cIdx] = {
          ...claim,
          status: "REJECTED",
          adminNotes: adminNotes || "Identity verification could not be confirmed.",
          reviewedBy: actorUid,
          reviewedByName: actorName,
          reviewedAt: nowIso,
          updatedAt: nowIso,
          history: [
            ...(claim.history || []),
            {
              action: "REJECTED",
              actor: actorName,
              note: adminNotes || "Claim rejected by administrator.",
              timestamp: nowIso,
            },
          ],
        };

        // Revert record to UNCLAIMED if it is not claimed and has no remaining active pending claims
        const remainingActive = store.claims.some(
          (c, i) =>
            i !== cIdx &&
            c.cadetRecordId === record.internalRecordId &&
            ["PENDING_VERIFICATION", "ADDITIONAL_INFO_REQUESTED", "MANUAL_VERIFICATION"].includes(c.status)
        );
        if (record.claimStatus === "PENDING_CLAIM" && !remainingActive) {
          store.records[recIdx] = {
            ...record,
            claimStatus: "UNCLAIMED",
            updatedAt: nowIso,
          };
        }

        store.history.unshift({
          id: `hist_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
          cadetRecordId: record.internalRecordId,
          cadetNumber: record.cadetNumber,
          action: "CLAIM_REJECTED",
          actorUid,
          actorName,
          source: "admin_claim_review",
          details: `Rejected claim ${claim.id} for Cadet ${record.cadetNumber}. Reason: ${adminNotes || "Not specified"}`,
          timestamp: nowIso,
        });
        writeCentralStore(store);

        const sysStore = readCadetSystemStore();
        const uIdx = sysStore.users.findIndex((u: any) => u.uid === claim.submittedUserId);
        if (uIdx >= 0 && sysStore.users[uIdx].cadetStatus === "Pending Cadet Verification") {
          sysStore.users[uIdx].cadetStatus = "Standard User";
          sysStore.users[uIdx].updatedAt = nowIso;
        }
        sysStore.auditLogs.unshift(
          makeCadetSystemAuditEntry({
            actor,
            action: "CADET_CLAIM_REJECTED",
            targetUserId: claim.submittedUserId,
            targetCadetNumber: record.cadetNumber,
            details: `Rejected claim ${claim.id}: ${adminNotes || "Verification rejected"}`,
          })
        );
        writeCadetSystemStore(sysStore);

        return res.json({ success: true, claim: store.claims[cIdx] });
      }

      if (action === "request_info") {
        if (!infoRequestMessage) {
          return res.status(400).json({ error: "Please specify what additional information is requested." });
        }
        store.claims[cIdx] = {
          ...claim,
          status: "ADDITIONAL_INFO_REQUESTED",
          infoRequestMessage,
          adminNotes,
          reviewedBy: actorUid,
          reviewedByName: actorName,
          reviewedAt: nowIso,
          updatedAt: nowIso,
          history: [
            ...(claim.history || []),
            {
              action: "ADDITIONAL_INFO_REQUESTED",
              actor: actorName,
              note: infoRequestMessage,
              timestamp: nowIso,
            },
          ],
        };
        writeCentralStore(store);
        return res.json({ success: true, claim: store.claims[cIdx] });
      }

      // action === "manual_verification"
      store.claims[cIdx] = {
        ...claim,
        status: "MANUAL_VERIFICATION",
        adminNotes: adminNotes || claim.adminNotes || "Marked for manual officer verification.",
        reviewedBy: actorUid,
        reviewedByName: actorName,
        reviewedAt: nowIso,
        updatedAt: nowIso,
        history: [
          ...(claim.history || []),
          {
            action: "MARKED_MANUAL_VERIFICATION",
            actor: actorName,
            note: adminNotes || "Queued for manual verification.",
            timestamp: nowIso,
          },
        ],
      };
      writeCentralStore(store);
      return res.json({ success: true, claim: store.claims[cIdx] });
    }
  );

  // Admin review of Cadet-submitted Personal Profile completion updates
  app.patch(
    "/api/admin/central-cadets/:recordId/user-updates",
    requireAuth(fullAdminRoles),
    (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      const actor = (req as any).serverUser;
      const recordId = safeCleanText(req.params.recordId, 128);
      const decision = req.body?.decision === "approve" ? "approve" : "reject";
      const reviewNote = safeCleanText(req.body?.reviewNote || "", 400);

      const store = readCentralStore();
      const idx = store.records.findIndex((r) => r.internalRecordId === recordId);
      if (idx < 0) return res.status(404).json({ error: "Record not found" });

      const rec = store.records[idx];
      const pending = rec.userSubmittedUpdates?.pending;
      if (!pending || Object.keys(pending).length === 0) {
        return res.status(400).json({ error: "No pending user-submitted updates on this record." });
      }

      const nowIso = new Date().toISOString();
      const actorName = actor.name || actor.email || "Administrator";

      if (decision === "approve") {
        store.records[idx] = {
          ...rec,
          userSubmittedUpdates: {
            approved: {
              ...(rec.userSubmittedUpdates?.approved || {}),
              ...pending,
            },
            pending: {},
            status: "APPROVED",
            lastSubmittedAt: rec.userSubmittedUpdates?.lastSubmittedAt,
            lastReviewedAt: nowIso,
            reviewedBy: actorName,
            reviewNote,
          },
          updatedAt: nowIso,
        };
        store.history.unshift({
          id: `hist_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
          cadetRecordId: recordId,
          cadetNumber: rec.cadetNumber,
          action: "USER_UPDATE_APPROVED",
          actorUid: actor.uid || actor.id,
          actorName,
          source: "user_profile_completion",
          details: `Approved user-submitted profile completion fields (${Object.keys(pending).join(", ")}). Original raw imported data remains intact.`,
          timestamp: nowIso,
        });
      } else {
        store.records[idx] = {
          ...rec,
          userSubmittedUpdates: {
            ...(rec.userSubmittedUpdates || {}),
            pending: {},
            status: "REJECTED",
            lastReviewedAt: nowIso,
            reviewedBy: actorName,
            reviewNote,
          },
          updatedAt: nowIso,
        };
      }

      writeCentralStore(store);
      return res.json({ success: true, record: store.records[idx] });
    }
  );

  // Admin Disconnect / Unlink a wrongly linked account from a Central Cadet Record
  app.post(
    "/api/admin/central-cadets/:recordId/disconnect",
    requireAuth(fullAdminRoles),
    (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      const actor = (req as any).serverUser;
      const recordId = safeCleanText(req.params.recordId, 128);
      const reason = safeCleanText(req.body?.reason || "", 400);
      if (!reason || reason.length < 3) {
        return res.status(400).json({ error: "Please provide a clear reason for disconnecting this linked account." });
      }

      const store = readCentralStore();
      const recIdx = store.records.findIndex((r) => r.internalRecordId === recordId);
      if (recIdx < 0) {
        return res.status(404).json({ error: "Central Cadet record not found." });
      }
      const record = store.records[recIdx];
      const activeLink = store.profileLinks.find(
        (l) => l.cadetRecordId === recordId && l.status === "ACTIVE"
      );
      const linkedUid = record.claimedByUserId || activeLink?.userId || "";
      if (!linkedUid && record.claimStatus !== "CLAIMED") {
        return res.status(400).json({ error: "This Central Cadet record is not currently linked to any user account." });
      }

      const nowIso = new Date().toISOString();
      const actorUid = actor.uid || actor.id;
      const actorName = actor.name || actor.email || "Administrator";

      store.profileLinks = store.profileLinks.map((l) =>
        (l.cadetRecordId === recordId || (linkedUid && l.userId === linkedUid)) && l.status === "ACTIVE"
          ? {
              ...l,
              status: "REVOKED",
              unlinkedAt: nowIso,
              unlinkedBy: actorName,
              unlinkReason: reason,
            }
          : l
      );

      store.records[recIdx] = {
        ...record,
        claimStatus: "UNCLAIMED",
        claimedByUserId: null,
        claimedByPermanentUserId: null,
        linkedCadetProfileId: null,
        linkedProfileCadetNumber: undefined,
        claimedAt: null,
        claimApprovedBy: null,
        claimApprovedByName: null,
        updatedAt: nowIso,
      };

      store.history.unshift({
        id: `hist_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
        cadetRecordId: recordId,
        cadetNumber: record.officialCadetNumber || record.cadetNumber,
        action: "ACCOUNT_UNLINKED",
        actorUid,
        actorName,
        source: "admin_disconnect",
        details: `Disconnected linked account (${linkedUid}) from historical record ${record.officialCadetNumber || record.cadetNumber}. Reason: ${reason}`,
        timestamp: nowIso,
      });

      const sysStore = readCadetSystemStore();
      if (linkedUid) {
        sysStore.cadetProfiles = sysStore.cadetProfiles.filter(
          (cp: any) => !(cp.userId === linkedUid && (!cp.centralRecordId || cp.centralRecordId === recordId))
        );
        const uIdx = sysStore.users.findIndex((u: any) => u.uid === linkedUid);
        if (uIdx >= 0) {
          const prevRole = sysStore.users[uIdx].role;
          const preserveStaff = ["super_admin", "admin", "moderator", "sub_admin"].includes(prevRole);
          sysStore.users[uIdx] = {
            ...sysStore.users[uIdx],
            role: preserveStaff ? prevRole : "user",
            cadetStatus: "Standard User",
            cadetProfileId: "",
            cadetNumber: "",
            officialCadetNumber: "",
            currentProfileCadetNumber: "",
            updatedAt: nowIso,
          };
        }
      }

      sysStore.auditLogs.unshift(
        makeCadetSystemAuditEntry({
          actor,
          action: "CADET_ACCOUNT_UNLINKED",
          targetUserId: linkedUid || undefined,
          targetCadetNumber: record.officialCadetNumber || record.cadetNumber,
          details: `Disconnected user ${linkedUid} from historical record ${record.officialCadetNumber || record.cadetNumber}: ${reason}`,
        })
      );

      writeCentralStore(store);
      writeCadetSystemStore(sysStore);

      return res.json({
        success: true,
        record: store.records[recIdx],
        unlinkedUserId: linkedUid,
      });
    }
  );

  // Admin Direct Dual-Number Governance Edit on Central Record (Claimed or Unclaimed)
  app.patch(
    "/api/admin/central-cadets/:recordId/cadet-numbers",
    requireAuth(fullAdminRoles),
    (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      const actor = (req as any).serverUser;
      const recordId = safeCleanText(req.params.recordId, 128);
      const rawOfficial =
        req.body?.officialCadetNumber !== undefined
          ? safeCleanText(req.body.officialCadetNumber, 64).trim()
          : undefined;
      const rawCurrent =
        req.body?.currentProfileCadetNumber !== undefined || req.body?.newCadetNumber !== undefined
          ? safeCleanText(req.body?.currentProfileCadetNumber ?? req.body?.newCadetNumber ?? "", 64).trim()
          : undefined;
      const rawPrevious =
        req.body?.previousProfileCadetNumber !== undefined
          ? safeCleanText(req.body.previousProfileCadetNumber, 64).trim()
          : undefined;
      const changeReason = safeCleanText(req.body?.changeReason || "", 400).trim();

      if (!changeReason || changeReason.length < 3) {
        return res.status(400).json({ error: "Change Reason is required for Cadet Number updates." });
      }

      const store = readCentralStore();
      const recIdx = store.records.findIndex((r) => r.internalRecordId === recordId);
      if (recIdx < 0) {
        return res.status(404).json({ error: "Central Cadet record not found." });
      }
      const rec = store.records[recIdx];
      const prevOfficialNo = String(rec.officialCadetNumber || rec.cadetNumber).trim();
      const prevCurrentNo = String(rec.linkedProfileCadetNumber || rec.cadetNumber).trim();
      const prevPreviousNo = String(rec.previousProfileCadetNumber || "").trim();

      const nextOfficialNo = rawOfficial !== undefined ? rawOfficial : prevOfficialNo;
      const nextCurrentNo = rawCurrent !== undefined ? rawCurrent : prevCurrentNo;
      const officialChanged = nextOfficialNo.toUpperCase() !== prevOfficialNo.toUpperCase();
      const currentChanged = nextCurrentNo.toUpperCase() !== prevCurrentNo.toUpperCase();

      let nextPreviousNo = prevPreviousNo;
      if (rawPrevious !== undefined) {
        nextPreviousNo = rawPrevious;
      } else if (currentChanged) {
        nextPreviousNo = prevCurrentNo;
      }
      const previousChanged = nextPreviousNo !== prevPreviousNo;

      if (!nextOfficialNo || nextOfficialNo.length < 2) {
        return res.status(400).json({ error: "Official Historical Cadet Number must be at least 2 characters." });
      }
      if (!nextCurrentNo || nextCurrentNo.length < 2) {
        return res.status(400).json({ error: "Current Profile Cadet Number must be at least 2 characters." });
      }
      if (!officialChanged && !currentChanged && !previousChanged) {
        return res.status(400).json({
          error: "No changes detected across Official Historical, Current Profile, or Previous Profile Cadet Numbers.",
        });
      }

      const candidates = [
        ...(officialChanged ? [{ label: "Official Historical Cadet No.", upper: nextOfficialNo.toUpperCase(), raw: nextOfficialNo }] : []),
        ...(currentChanged ? [{ label: "Current Profile Cadet No.", upper: nextCurrentNo.toUpperCase(), raw: nextCurrentNo }] : []),
      ];

      const sysStore = readCadetSystemStore();
      const linkedUid = rec.claimedByUserId || "";
      for (const candidate of candidates) {
        const centralConflict = store.records.find((other) => {
          if (other.internalRecordId === recordId) return false;
          return (
            cleanRawCell(other.cadetNumber).toUpperCase() === candidate.upper ||
            cleanRawCell(other.officialCadetNumber).toUpperCase() === candidate.upper ||
            cleanRawCell(other.linkedProfileCadetNumber).toUpperCase() === candidate.upper
          );
        });
        if (centralConflict) {
          return res.status(409).json({
            error: `${candidate.label} "${candidate.raw}" is already assigned to ${centralConflict.fullName} (${centralConflict.internalRecordId}).`,
          });
        }
        const profileConflict = sysStore.cadetProfiles.find((cp: any) => {
          if (linkedUid && cp.userId === linkedUid) return false;
          if (cp.centralRecordId === recordId) return false;
          return (
            String(cp.cadetNumber || "").trim().toUpperCase() === candidate.upper ||
            String(cp.currentProfileCadetNumber || "").trim().toUpperCase() === candidate.upper ||
            String(cp.officialCadetNumber || "").trim().toUpperCase() === candidate.upper
          );
        });
        if (profileConflict) {
          return res.status(409).json({
            error: `${candidate.label} "${candidate.raw}" is already assigned to ${profileConflict.fullNameEnglish}.`,
          });
        }
      }

      const nowIso = new Date().toISOString();
      const actorUid = actor.uid || actor.id;
      const actorName = actor.name || actor.email || "Administrator";

      store.records[recIdx] = {
        ...rec,
        cadetNumber: nextOfficialNo,
        officialCadetNumber: nextOfficialNo,
        linkedProfileCadetNumber: nextCurrentNo,
        previousProfileCadetNumber: nextPreviousNo,
        updatedAt: nowIso,
      };

      const changeSummary: string[] = [];
      if (officialChanged) changeSummary.push(`Official: ${prevOfficialNo} -> ${nextOfficialNo}`);
      if (currentChanged) changeSummary.push(`Current Profile: ${prevCurrentNo} -> ${nextCurrentNo}`);
      if (previousChanged) changeSummary.push(`Previous Profile: ${prevPreviousNo || "None"} -> ${nextPreviousNo || "None"}`);

      store.history.unshift({
        id: `hist_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
        cadetRecordId: recordId,
        cadetNumber: nextOfficialNo,
        action: officialChanged ? "HISTORICAL_NUMBER_CORRECTED" : "CADET_NUMBER_CHANGED",
        actorUid,
        actorName,
        source: "admin_dual_number_edit",
        details: `Updated Cadet Numbers (${changeSummary.join(" | ")}). Reason: ${changeReason}`,
        changedFields: {
          ...(officialChanged ? { officialCadetNumber: { before: prevOfficialNo, after: nextOfficialNo } } : {}),
          ...(currentChanged ? { linkedProfileCadetNumber: { before: prevCurrentNo, after: nextCurrentNo } } : {}),
          ...(previousChanged ? { previousProfileCadetNumber: { before: prevPreviousNo, after: nextPreviousNo } } : {}),
        },
        timestamp: nowIso,
      });

      store.profileLinks = store.profileLinks.map((l) =>
        l.cadetRecordId === recordId && l.status === "ACTIVE"
          ? { ...l, cadetNumber: nextCurrentNo, officialCadetNumber: nextOfficialNo }
          : l
      );

      let updatedCadetProfile = null;
      let numberEntry = null;
      if (linkedUid) {
        const cpIdx = sysStore.cadetProfiles.findIndex((c: any) => c.userId === linkedUid);
        if (cpIdx >= 0) {
          const prevCp = sysStore.cadetProfiles[cpIdx];
          updatedCadetProfile = {
            ...prevCp,
            officialCadetNumber: nextOfficialNo,
            currentProfileCadetNumber: nextCurrentNo,
            previousProfileCadetNumber: nextPreviousNo,
            cadetNumber: nextCurrentNo,
            publicVerificationId: `BNCC-VRF-${nextCurrentNo.replace(/[^A-Z0-9-]/gi, "").toUpperCase()}`,
            cadetNumberChangeReason: changeReason,
            cadetNumberChangedBy: actorName,
            cadetNumberChangedAt: nowIso,
            updatedAt: nowIso,
          };
          sysStore.cadetProfiles[cpIdx] = updatedCadetProfile;
        }
        const uIdx = sysStore.users.findIndex((u: any) => u.uid === linkedUid);
        if (uIdx >= 0) {
          sysStore.users[uIdx] = {
            ...sysStore.users[uIdx],
            cadetNumber: nextCurrentNo,
            officialCadetNumber: nextOfficialNo,
            currentProfileCadetNumber: nextCurrentNo,
            updatedAt: nowIso,
          };
        }
      }

      if (!Array.isArray(sysStore.numberHistory)) sysStore.numberHistory = [];
      numberEntry = {
        id: `cnh_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
        userId: linkedUid || recordId,
        permanentUserId: rec.claimedByPermanentUserId || "CENTRAL-ARCHIVE",
        centralRecordId: recordId,
        officialCadetNumber: nextOfficialNo,
        previousProfileCadetNumber: nextPreviousNo || prevCurrentNo || "None",
        newProfileCadetNumber: nextCurrentNo,
        actionType: officialChanged && !currentChanged ? "HISTORICAL_NUMBER_CORRECTION" : "PROFILE_NUMBER_UPDATE",
        changeReason,
        changedBy: actorName,
        changedByUid: actorUid,
        changedAt: nowIso,
      };
      sysStore.numberHistory.unshift(numberEntry);

      sysStore.auditLogs.unshift(
        makeCadetSystemAuditEntry({
          actor,
          action: "CENTRAL_CADET_NUMBERS_UPDATED",
          targetUserId: linkedUid || undefined,
          targetCadetNumber: nextCurrentNo,
          details: `Admin updated Central Cadet Numbers for ${rec.fullName} (${changeSummary.join(" | ")}). Reason: ${changeReason}`,
        })
      );

      writeCentralStore(store);
      writeCadetSystemStore(sysStore);

      return res.json({
        success: true,
        record: store.records[recIdx],
        cadetProfile: updatedCadetProfile,
        numberEntry,
      });
    }
  );

  return {
    centralCadetsFilePath: CENTRAL_CADETS_FILE,
    readCentralStore,
    writeCentralStore,
    getLinkedCentralDataForUser(userId: string) {
      const store = readCentralStore();
      const link =
        store.profileLinks.find((l) => l.userId === userId && l.status === "ACTIVE") || null;
      const historicalRecord =
        store.records.find(
          (r) =>
            (r.claimStatus === "CLAIMED" && r.claimedByUserId === userId) ||
            (link && r.internalRecordId === link.cadetRecordId)
        ) || null;
      if (historicalRecord) {
        if (ensureOriginalPhotoHistoryEntry(store, historicalRecord, userId)) {
          writeCentralStore(store);
        }
      }
      const photoHistory = store.photoHistory
        .filter(
          (p) =>
            p.userId === userId ||
            (historicalRecord && p.cadetRecordId === historicalRecord.internalRecordId)
        )
        .sort((a, b) => (b.versionNumber || 0) - (a.versionNumber || 0));
      return {
        historicalRecord,
        profileLink: link,
        photoHistory,
      };
    },
    applyUserPhotoReplacement(params: {
      targetUserId: string;
      photoUrl: string;
      storageReference: string;
      fileName: string;
      fileSize: number;
      imageType: string;
      actorUid: string;
      actorName: string;
      actorRole: string;
    }) {
      const {
        targetUserId,
        photoUrl,
        storageReference,
        fileName,
        fileSize,
        imageType,
        actorUid,
        actorName,
        actorRole,
      } = params;
      const nowIso = new Date().toISOString();
      const store = readCentralStore();
      const sysStore = readCadetSystemStore();

      const recIdx = store.records.findIndex(
        (r) => r.claimStatus === "CLAIMED" && r.claimedByUserId === targetUserId
      );
      const record = recIdx >= 0 ? store.records[recIdx] : null;
      const cpIdx = sysStore.cadetProfiles.findIndex((cp: any) => cp.userId === targetUserId);
      const existingCadetProfile = cpIdx >= 0 ? sysStore.cadetProfiles[cpIdx] : null;
      const uIdx = sysStore.users.findIndex((u: any) => u.uid === targetUserId);
      const existingUser = uIdx >= 0 ? sysStore.users[uIdx] : null;
      const pIdx = sysStore.userProfiles.findIndex((p: any) => p.uid === targetUserId);
      const existingPersonal = pIdx >= 0 ? sysStore.userProfiles[pIdx] : null;

      if (record) {
        ensureOriginalPhotoHistoryEntry(store, record, targetUserId);
      }

      const subjectRecordId =
        record?.internalRecordId || existingCadetProfile?.id || targetUserId;
      const subjectCadetNumber =
        record?.cadetNumber || existingCadetProfile?.cadetNumber || "UNASSIGNED";

      const prevPhotoUrl =
        existingCadetProfile?.currentPhotoUrl ||
        existingCadetProfile?.photoUrl ||
        record?.currentPhotoUrl ||
        (record ? getOriginalPhotoUrl(record) : "") ||
        existingUser?.photoURL ||
        existingPersonal?.photoURL ||
        "";
      const prevPhotoRef =
        existingCadetProfile?.currentPhotoRef ||
        record?.currentPhotoRef ||
        (record?.originalPhotoUrl ? "historical_import_url" : "");

      const maxVersion = store.photoHistory
        .filter((p) => p.cadetRecordId === subjectRecordId || p.userId === targetUserId)
        .reduce((m, p) => Math.max(m, p.versionNumber || 0), 0);

      const newPhotoEntry: CadetPhotoHistoryEntry = {
        id: `pht_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
        cadetRecordId: subjectRecordId,
        cadetNumber: subjectCadetNumber,
        userId: targetUserId,
        previousPhotoUrl: prevPhotoUrl,
        previousPhotoRef: prevPhotoRef,
        photoUrl,
        storageReference,
        photoType: "USER_UPLOADED" as PhotoHistoryType,
        uploadedAt: nowIso,
        uploadedBy: actorUid,
        uploadedByName: actorName,
        fileName,
        fileSize,
        imageType,
        approvalStatus: "APPROVED" as PhotoApprovalStatus,
        versionNumber: maxVersion + 1,
      };
      store.photoHistory.unshift(newPhotoEntry);

      if (recIdx >= 0 && record) {
        const origUrl = getOriginalPhotoUrl(record);
        store.records[recIdx] = {
          ...record,
          // NEVER modify profilePhotoUrl / originalPhotoUrl / rawImportedFields
          originalPhotoUrl: origUrl || undefined,
          originalPhotoRef: record.originalPhotoRef || (origUrl ? "historical_import_url" : undefined),
          currentPhotoUrl: photoUrl,
          currentPhotoRef: storageReference,
          photoVersion: newPhotoEntry.versionNumber,
          photoUpdatedAt: nowIso,
          photoUpdatedByUserId: actorUid,
          photoApprovalStatus: "APPROVED",
          updatedAt: nowIso,
        };
        store.history.unshift({
          id: `hist_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
          cadetRecordId: record.internalRecordId,
          cadetNumber: record.cadetNumber,
          action: "PHOTO_UPDATED",
          actorUid,
          actorName,
          source: "profile_photo_replacement",
          details: `Updated active profile photo to v${newPhotoEntry.versionNumber} (${fileName}); original historical photo preserved intact.`,
          timestamp: nowIso,
        });
      }

      if (cpIdx >= 0 && existingCadetProfile) {
        const preservedOriginal =
          existingCadetProfile.originalPhotoUrl || (record ? getOriginalPhotoUrl(record) : "") || "";
        sysStore.cadetProfiles[cpIdx] = {
          ...existingCadetProfile,
          photoUrl,
          originalPhotoUrl: preservedOriginal,
          originalPhotoRef:
            existingCadetProfile.originalPhotoRef || (preservedOriginal ? "historical_import_url" : ""),
          currentPhotoUrl: photoUrl,
          currentPhotoRef: storageReference,
          photoUploadedAt: nowIso,
          photoUploadedByUserId: actorUid,
          photoVersion: newPhotoEntry.versionNumber,
          photoApprovalStatus: "APPROVED",
          updatedAt: nowIso,
        };
      }

      if (uIdx >= 0 && existingUser) {
        sysStore.users[uIdx] = {
          ...existingUser,
          photoURL: photoUrl,
          updatedAt: nowIso,
        };
      }

      if (pIdx >= 0 && existingPersonal) {
        sysStore.userProfiles[pIdx] = {
          ...existingPersonal,
          photoURL: photoUrl,
          updatedAt: nowIso,
        };
      } else {
        sysStore.userProfiles.unshift({
          uid: targetUserId,
          permanentUserId: existingUser?.permanentUserId || makePermanentUserId(targetUserId),
          fullNameEnglish: existingUser?.displayName || actorName,
          email: existingUser?.email || "",
          photoURL: photoUrl,
          updatedAt: nowIso,
        });
      }

      sysStore.activities.unshift({
        id: `act_pht_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
        userId: targetUserId,
        cadetProfileId: targetUserId,
        activityType: "service_event",
        title: `Profile Photo Replaced (${subjectCadetNumber})`,
        details: `${actorName} uploaded a replacement profile photo (v${newPhotoEntry.versionNumber}: ${fileName}). Historical archive photo preserved intact.`,
        status: "logged",
        createdAt: nowIso,
      });

      sysStore.auditLogs.unshift(
        makeCadetSystemAuditEntry({
          actor: { uid: actorUid, id: actorUid, name: actorName, role: actorRole },
          action: "CADET_PHOTO_REPLACED",
          targetUserId,
          targetCadetNumber: subjectCadetNumber,
          details: `Replaced active profile photo (v${newPhotoEntry.versionNumber}) for ${targetUserId}; original historical photo preserved.`,
        })
      );

      writeCentralStore(store);
      writeCadetSystemStore(sysStore);

      return {
        photoEntry: newPhotoEntry,
        historicalRecord: recIdx >= 0 ? store.records[recIdx] : null,
        cadetProfile: cpIdx >= 0 ? sysStore.cadetProfiles[cpIdx] : null,
        photoHistory: store.photoHistory
          .filter((p) => p.cadetRecordId === subjectRecordId || p.userId === targetUserId)
          .sort((a, b) => (b.versionNumber || 0) - (a.versionNumber || 0)),
      };
    },
    syncProfileCadetNumberChange(params: {
      userId: string;
      centralRecordId?: string;
      officialCadetNumber: string;
      previousOfficialCadetNumber?: string;
      officialChanged?: boolean;
      previousProfileCadetNumber: string;
      newProfileCadetNumber: string;
      changeReason: string;
      actorUid: string;
      actorName: string;
    }) {
      const store = readCentralStore();
      const nowIso = new Date().toISOString();
      const recIdx = store.records.findIndex(
        (r) =>
          (params.centralRecordId && r.internalRecordId === params.centralRecordId) ||
          (r.claimStatus === "CLAIMED" && r.claimedByUserId === params.userId)
      );
      if (recIdx >= 0) {
        const rec = store.records[recIdx];
        const prevOrigNo = params.previousOfficialCadetNumber || rec.officialCadetNumber || rec.cadetNumber;
        const nextOrigNo = params.officialChanged ? params.officialCadetNumber : prevOrigNo;
        store.records[recIdx] = {
          ...rec,
          cadetNumber: nextOrigNo,
          officialCadetNumber: nextOrigNo,
          linkedProfileCadetNumber: params.newProfileCadetNumber,
          previousProfileCadetNumber: params.previousProfileCadetNumber,
          updatedAt: nowIso,
        };
        store.history.unshift({
          id: `hist_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
          cadetRecordId: rec.internalRecordId,
          cadetNumber: nextOrigNo,
          action: params.officialChanged ? "HISTORICAL_NUMBER_CORRECTED" : "CADET_NUMBER_CHANGED",
          actorUid: params.actorUid,
          actorName: params.actorName,
          source: "admin_cadet_number_update",
          details: `Updated Cadet Numbers (Official: ${prevOrigNo} -> ${nextOrigNo} | Current Profile -> ${params.newProfileCadetNumber} | Previous Profile -> ${params.previousProfileCadetNumber || "None"}). Reason: ${params.changeReason}`,
          changedFields: {
            ...(params.officialChanged
              ? { officialCadetNumber: { before: prevOrigNo, after: nextOrigNo } }
              : {}),
            linkedProfileCadetNumber: {
              before: rec.linkedProfileCadetNumber || prevOrigNo,
              after: params.newProfileCadetNumber,
            },
            previousProfileCadetNumber: {
              before: rec.previousProfileCadetNumber || "",
              after: params.previousProfileCadetNumber,
            },
          },
          timestamp: nowIso,
        });
      }
      store.profileLinks = store.profileLinks.map((l) =>
        l.status === "ACTIVE" &&
        (l.userId === params.userId || (params.centralRecordId && l.cadetRecordId === params.centralRecordId))
          ? {
              ...l,
              cadetNumber: params.newProfileCadetNumber,
              officialCadetNumber: params.officialChanged
                ? params.officialCadetNumber
                : l.officialCadetNumber || params.officialCadetNumber,
            }
          : l
      );
      writeCentralStore(store);
      return recIdx >= 0 ? store.records[recIdx] : null;
    },
    hasActiveNumberConflict(candidateUpper: string, excludeUserId: string) {
      const store = readCentralStore();
      return store.records.some((r) => {
        if (r.claimedByUserId && r.claimedByUserId === excludeUserId) return false;
        const cNo = cleanRawCell(r.cadetNumber).toUpperCase();
        const offNo = cleanRawCell(r.officialCadetNumber).toUpperCase();
        const linkedNo = cleanRawCell(r.linkedProfileCadetNumber).toUpperCase();
        return (
          cNo === candidateUpper ||
          (offNo && offNo === candidateUpper) ||
          (linkedNo && linkedNo === candidateUpper)
        );
      });
    },
    lookupPublicVerification: (queryRaw: string) => {
      const normalized = safeCleanText(queryRaw, 128).trim().toUpperCase();
      if (!normalized) return null;
      const store = readCentralStore();
      const rec = store.records.find(
        (r) =>
          String(r.cadetNumber || "").trim().toUpperCase() === normalized ||
          String(r.officialCadetNumber || "").trim().toUpperCase() === normalized ||
          String(r.linkedProfileCadetNumber || "").trim().toUpperCase() === normalized ||
          String(r.exCadetNumber || "").trim().toUpperCase() === normalized ||
          String(r.idCardNumber || "").trim().toUpperCase() === normalized ||
          String(r.internalRecordId || "").trim().toUpperCase() === normalized ||
          `BNCC-VRF-${String(r.cadetNumber || "").trim().toUpperCase()}` === normalized ||
          (r.linkedProfileCadetNumber &&
            `BNCC-VRF-${String(r.linkedProfileCadetNumber).trim().toUpperCase()}` === normalized)
      );
      if (!rec) return null;
      const origNo = rec.officialCadetNumber || rec.cadetNumber;
      const currentNo = rec.linkedProfileCadetNumber || rec.cadetNumber;
      const origPhoto = getOriginalPhotoUrl(rec);
      const isClaimedAndVerified = rec.claimStatus === "CLAIMED";
      const isPublicHistoricalPhoto =
        (rec.originalPhotoRef === "historical_import_url" || rec.photoApprovalStatus === "APPROVED") &&
        Boolean(rec.currentPhotoUrl || origPhoto);
      const activePhoto =
        rec.photoApprovalStatus !== "REJECTED" &&
        (isClaimedAndVerified || isPublicHistoricalPhoto)
          ? rec.currentPhotoUrl || origPhoto
          : "";
      const isPendingEntry =
        !rec.isFormerCadet &&
        /^(pending|roster entry)/i.test(String(rec.currentOrFormerStatus || "").trim());
      return {
        id: rec.internalRecordId,
        cadetProfileId: rec.linkedCadetProfileId || rec.internalRecordId,
        publicVerificationId: `BNCC-VRF-${currentNo}`,
        cadetNumber: currentNo,
        officialCadetNumber: origNo,
        currentProfileCadetNumber: currentNo,
        idCardNumber: rec.idCardNumber || "",
        idCardUpdatedAt: rec.idCardUpdatedAt || "",
        idCardUpdatedBy: rec.idCardUpdatedBy || "",
        fullNameEnglish: rec.fullName,
        fullNameBangla: rec.banglaName || "",
        photoUrl: activePhoto || "",
        publicPhotoApproved: Boolean(activePhoto),
        wing: rec.wing || "Army",
        regiment: "BNCC",
        battalion: rec.batch ? `Batch: ${rec.batch}` : "Cox's Bazar City College Platoon",
        company: rec.exCadetNumber
          ? `Ex-Cadet No: ${rec.exCadetNumber}`
          : "Cox's Bazar City College",
        institution: rec.institution || "Cox's Bazar City College",
        platoon:
          rec.platoonResponsibility || rec.batch || "Cox's Bazar City College BNCC Platoon",
        currentRank:
          rec.rank || rec.previousDesignation || (rec.isFormerCadet ? "Ex-Cadet" : "Cadet"),
        currentAppointment:
          rec.currentOrFormerStatus ||
          rec.platoonResponsibility ||
          rec.previousDesignation ||
          "",
        cadetStatus: rec.isFormerCadet
          ? "Ex-Cadet"
          : isPendingEntry
          ? "Pending Cadet Verification"
          : "Active Cadet",
        verificationStatus: isPendingEntry ? "Pending" : "Verified",
        joiningDate: rec.servicePeriod || rec.batch || "Historical Archive",
        endDate: rec.isFormerCadet ? "Completed" : "",
        updatedAt: rec.updatedAt || new Date().toISOString(),
      };
    },
  };
}
