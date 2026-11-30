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
  CadetRecordHistoryEntry,
  CentralCadetBackup,
  CentralCadetOverviewStats,
  CentralCadetRecord,
  MaskedCadetSearchResult,
} from "../types/centralCadet";

export interface CentralCadetStore {
  records: CentralCadetRecord[];
  claims: CadetClaimRequest[];
  importLogs: CadetImportLog[];
  history: CadetRecordHistoryEntry[];
  backups: CentralCadetBackup[];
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
}

function emptyCentralStore(): CentralCadetStore {
  return {
    records: [],
    claims: [],
    importLogs: [],
    history: [],
    backups: [],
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
  if (subDob && (record.allDatesOfBirth.length > 0 || record.dateOfBirth)) {
    const subNorm = normalizeDobComparable(subDob);
    const allNorms = [
      ...(record.allDatesOfBirth || []),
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
  } = params;

  const CENTRAL_CADETS_FILE = path.join(dataRootDir, "central-cadets.json");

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
      return {
        records,
        claims: Array.isArray(parsed.claims) ? parsed.claims : [],
        importLogs: Array.isArray(parsed.importLogs) ? parsed.importLogs : [],
        history: Array.isArray(parsed.history) ? parsed.history : [],
        backups: Array.isArray(parsed.backups) ? parsed.backups : [],
      };
    } catch {
      return fallback;
    }
  }

  function writeCentralStore(store: CentralCadetStore) {
    fs.mkdirSync(dataRootDir, { recursive: true });
    fs.writeFileSync(CENTRAL_CADETS_FILE, JSON.stringify(store, null, 2), "utf8");
  }

  function seedInitialCentralStore(): CentralCadetStore {
    const seededRecords = buildHistoricalCentralCadetsSeed();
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
    };
    writeCentralStore(store);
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

    if (!rawQuery || rawQuery.length < 2) {
      return res.status(400).json({
        error: "অনুগ্রহ করে কমপক্ষে ২ অক্ষরের Cadet Number বা পূর্ণ নাম লিখুন।",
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
      const exNo = cleanRawCell(rec.exCadetNumber).toUpperCase();
      const nameNorm = normalizeLookupToken(rec.fullName);
      const altNorm = normalizeLookupToken(rec.alternativeName);
      const bnNorm = normalizeLookupToken(rec.banglaName);

      let baseScore = 0;
      let matchReason = "";
      let requiresManualReview = false;

      if (searchBy === "cadet_number" || searchBy === "auto") {
        if (cNo && cNo === qUpper) {
          baseScore = 100;
          matchReason = "Exact Cadet Number match";
        } else if (searchBy === "cadet_number" && cNo && cNo.includes(qUpper)) {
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
    const results = scored.slice(0, 10).map((s) => s.preview);
    const ambiguousMultiple = results.length > 1;

    return res.json({
      results,
      totalMatches: scored.length,
      ambiguousMultiple,
    });
  });

  // =========================================================================
  // 2. AUTHENTICATED USER CLAIM SUBMISSION & STATUS TRACKER
  // =========================================================================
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
      const verificationDetails = {
        fatherName: safeCleanText(vRaw.fatherName || "", 160),
        motherName: safeCleanText(vRaw.motherName || "", 160),
        dateOfBirth: safeCleanText(vRaw.dateOfBirth || "", 40),
        batch: safeCleanText(vRaw.batch || "", 80),
        exCadetNumber: safeCleanText(vRaw.exCadetNumber || "", 64),
        mobileHint: safeCleanText(vRaw.mobileHint || "", 32),
        verificationNote: safeCleanText(vRaw.verificationNote || "", 600),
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
  });

  app.get("/api/admin/central-cadets", requireAuth(fullAdminRoles), (req, res) => {
    const store = readCentralStore();
    const q = safeCleanText(req.query?.q || "", 120).trim().toLowerCase();
    const batch = safeCleanText(req.query?.batch || "", 64).trim().toLowerCase();
    const wing = safeCleanText(req.query?.wing || "", 64).trim().toLowerCase();
    const rank = safeCleanText(req.query?.rank || "", 64).trim().toLowerCase();
    const status = safeCleanText(req.query?.status || "", 40).trim().toLowerCase();
    const claimStatus = safeCleanText(req.query?.claimStatus || "", 40).trim().toUpperCase();
    const missingOnly = req.query?.missingOnly === "true";
    const duplicatesOnly = req.query?.duplicatesOnly === "true";

    const filtered = store.records.filter((r) => {
      if (q) {
        const hay = [
          r.internalRecordId,
          r.cadetNumber,
          r.exCadetNumber,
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
    const store = readCentralStore();
    const statusFilter = safeCleanText(req.query?.status || "", 40).toUpperCase();
    const enriched = store.claims
      .filter((c) => (!statusFilter ? true : c.status === statusFilter))
      .map((c) => {
        const rec = store.records.find((r) => r.internalRecordId === c.cadetRecordId) || null;
        return {
          ...c,
          historicalRecord: rec,
        };
      });
    return res.json({
      claims: enriched,
      stats: buildOverviewStats(store),
    });
  });

  app.get("/api/admin/central-cadets/:recordId", requireAuth(fullAdminRoles), (req, res) => {
    const recordId = safeCleanText(req.params.recordId, 128);
    const store = readCentralStore();
    const record = store.records.find((r) => r.internalRecordId === recordId);
    if (!record) {
      return res.status(404).json({ error: "Central Cadet record not found" });
    }
    const claims = store.claims.filter((c) => c.cadetRecordId === recordId);
    const history = store.history.filter((h) => h.cadetRecordId === recordId);
    return res.json({ record, claims, history });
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
              ? body[field]
              : prev.profilePhotoUrl
            : safeCleanText(body[field], 1000);
        if (nextVal !== prev[field]) {
          changedFields[field] = { before: prev[field], after: nextVal };
          (next as any)[field] = nextVal;
        }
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

        // Update Claim Request
        store.claims[cIdx] = {
          ...claim,
          status: "APPROVED",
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
        const permanentUserId = existingUser?.permanentUserId || claim.submittedPermanentUserId || makePermanentUserId(targetUid);

        store.records[recIdx] = {
          ...record,
          claimStatus: "CLAIMED",
          claimedByUserId: targetUid,
          claimedByPermanentUserId: permanentUserId,
          linkedCadetProfileId: targetUid,
          claimedAt: nowIso,
          claimApprovedBy: actorUid,
          claimApprovedByName: actorName,
          updatedAt: nowIso,
        };

        store.history.unshift({
          id: `hist_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
          cadetRecordId: record.internalRecordId,
          cadetNumber: record.cadetNumber,
          action: "CLAIM_APPROVED",
          actorUid,
          actorName,
          source: "admin_claim_approval",
          details: `Approved claim ${claim.id}: linked Central Cadet ${record.cadetNumber} to User ${permanentUserId} (${claim.registeredEmail || targetUid}).`,
          timestamp: nowIso,
        });

        // Create/Link Official Cadet Profile in cadetSystemStore preserving permanent User ID & registered Gmail
        const mappedCadetStatus = record.isFormerCadet ? "Ex-Cadet" : "Active Cadet";
        const cleanWing = /navy/i.test(record.wing)
          ? "Navy"
          : /air/i.test(record.wing)
          ? "Air"
          : "Army";
        const publicVerificationId = `BNCC-VRF-${record.cadetNumber.replace(/[^A-Z0-9-]/g, "")}`;
        const existingProfileIdx = sysStore.cadetProfiles.findIndex((cp: any) => cp.userId === targetUid);

        const linkedCadetProfile = {
          id: targetUid,
          userId: targetUid,
          permanentUserId,
          cadetNumber: record.cadetNumber,
          publicVerificationId,
          fullNameEnglish: record.fullName,
          fullNameBangla: record.banglaName || "",
          photoUrl: record.profilePhotoUrl || existingUser?.photoURL || "",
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
          photoURL: existingUser?.photoURL || record.profilePhotoUrl || "",
          role:
            existingUser?.role && ["super_admin", "admin", "moderator", "sub_admin"].includes(existingUser.role)
              ? existingUser.role
              : mappedCadetStatus === "Active Cadet"
              ? "cadet"
              : "user",
          accountStatus: existingUser?.accountStatus || "Active",
          isActive: true,
          cadetStatus: mappedCadetStatus,
          cadetProfileId: targetUid,
          cadetNumber: record.cadetNumber,
          profileUrl: `/profile/${targetUid}`,
          updatedAt: nowIso,
        };
        if (uIdx >= 0) sysStore.users[uIdx] = nextUser;
        else sysStore.users.unshift(nextUser);

        // Preserve/merge personal profile without wiping existing fields
        const pIdx = sysStore.userProfiles.findIndex((p: any) => p.uid === targetUid);
        const existingPersonal = pIdx >= 0 ? sysStore.userProfiles[pIdx] : null;
        const nextPersonal = {
          ...(existingPersonal || {}),
          uid: targetUid,
          permanentUserId,
          fullNameEnglish: record.fullName || existingPersonal?.fullNameEnglish || claim.submittedFullName,
          fullNameBangla: record.banglaName || existingPersonal?.fullNameBangla || "",
          dob: existingPersonal?.dob || record.dateOfBirth || "",
          gender: existingPersonal?.gender || record.gender || "",
          bloodGroup: existingPersonal?.bloodGroup || record.bloodGroup || "",
          phone: existingPersonal?.phone || record.mobileNumber || "",
          email: existingUser?.email || claim.registeredEmail || existingPersonal?.email || "",
          emergencyContactPhone: existingPersonal?.emergencyContactPhone || record.guardianContact || "",
          presentAddress: existingPersonal?.presentAddress || record.fullAddress || "",
          institution: existingPersonal?.institution || record.institution || "Cox's Bazar City College",
          department: existingPersonal?.department || record.departmentOrGroup || "",
          photoURL: existingPersonal?.photoURL || record.profilePhotoUrl || "",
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
          cadetProfile: linkedCadetProfile,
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
}
