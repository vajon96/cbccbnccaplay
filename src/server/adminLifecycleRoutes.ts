import type express from "express";
import fs from "fs";
import path from "path";
import crypto from "crypto";
import type { CentralCadetStore } from "./centralCadetRoutes";
import type {
  AdminDeletionAuditRecord,
  CadetIdentityCorrectionRequest,
  CadetNumberHistoryEntry,
  CadetPhotoHistoryEntry,
  CentralCadetRecord,
  DeletionExecutionResponse,
  DeletionPreviewResponse,
  DeletionTargetType,
} from "../types/centralCadet";

export interface DeletedAccountEntry {
  uid: string;
  applicantId?: string;
  deletedAt: string;
  deletionRefId: string;
}

export interface MediaDeleteBackup {
  url: string;
  filePath: string;
  buffer: Buffer;
}

export interface RegisterAdminLifecycleRoutesParams {
  app: express.Express;
  dataRootDir: string;
  superAdminEmail: string;
  requireAuth: (allowedRoles?: string[]) => express.RequestHandler;
  rateLimit: (windowMs: number, maxRequests: number) => express.RequestHandler;
  verifySameOriginMutation: (req: express.Request) => boolean;
  safeCleanText: (input: unknown, maxLen?: number) => string;
  fullAdminRoles: string[];
  adminRoleList: string[];
  readCadetSystemStore: () => any;
  writeCadetSystemStore: (store: any) => void;
  cadetSystemFilePath: string;
  readCentralStore: () => CentralCadetStore;
  writeCentralStore: (store: CentralCadetStore) => void;
  centralCadetsFilePath: string;
  readStoredApplicants: () => any[];
  writeStoredApplicants: (items: any[]) => void;
  applicantsFilePath: string;
  passwordResetsFilePath: string;
  messagesFilePath: string;
  deletedAccountsFilePath: string;
  mediaMetaFilePath: string;
  makePermanentUserId: (uid: string) => string;
  makeCadetSystemAuditEntry: (params: any) => any;
  buildPublicCadetProjection: (cadet: any) => any;
  deleteStoredLocalMedia: (urlsOrRefs: string[]) => {
    deletedCount: number;
    backups: MediaDeleteBackup[];
  };
  restoreStoredLocalMedia: (backups: MediaDeleteBackup[]) => void;
}

function makeShortRef(prefix: string): string {
  return `${prefix}-${Date.now().toString(36).toUpperCase()}-${crypto
    .randomBytes(3)
    .toString("hex")
    .toUpperCase()}`;
}

function normCode(val?: string | null): string {
  return String(val || "").trim().toUpperCase();
}

function runWithFileRollback<T>(
  filePaths: string[],
  restoreMedia: (backups: MediaDeleteBackup[]) => void,
  fn: () => { result: T; mediaBackups?: MediaDeleteBackup[] }
): T {
  const snapshots = new Map<string, Buffer | null>();
  for (const fp of filePaths) {
    try {
      snapshots.set(fp, fs.existsSync(fp) ? fs.readFileSync(fp) : null);
    } catch {
      snapshots.set(fp, null);
    }
  }

  let capturedMediaBackups: MediaDeleteBackup[] = [];
  try {
    const out = fn();
    if (Array.isArray(out.mediaBackups)) {
      capturedMediaBackups = out.mediaBackups;
    }
    return out.result;
  } catch (err) {
    for (const [fp, content] of snapshots.entries()) {
      try {
        if (content === null) {
          if (fs.existsSync(fp)) fs.unlinkSync(fp);
        } else {
          fs.mkdirSync(path.dirname(fp), { recursive: true });
          fs.writeFileSync(fp, content);
        }
      } catch {
        // Best-effort restore
      }
    }
    if (capturedMediaBackups.length > 0) {
      try {
        restoreMedia(capturedMediaBackups);
      } catch {
        // Best-effort restore
      }
    }
    throw err;
  }
}

export function registerAdminLifecycleRoutes(params: RegisterAdminLifecycleRoutesParams) {
  const {
    app,
    dataRootDir,
    superAdminEmail,
    requireAuth,
    rateLimit,
    verifySameOriginMutation,
    safeCleanText,
    fullAdminRoles,
    adminRoleList,
    readCadetSystemStore,
    writeCadetSystemStore,
    cadetSystemFilePath,
    readCentralStore,
    writeCentralStore,
    centralCadetsFilePath,
    readStoredApplicants,
    writeStoredApplicants,
    applicantsFilePath,
    passwordResetsFilePath,
    messagesFilePath,
    deletedAccountsFilePath,
    mediaMetaFilePath,
    makePermanentUserId,
    makeCadetSystemAuditEntry,
    buildPublicCadetProjection,
    deleteStoredLocalMedia,
    restoreStoredLocalMedia,
  } = params;

  const rollbackFiles = [
    cadetSystemFilePath,
    centralCadetsFilePath,
    applicantsFilePath,
    passwordResetsFilePath,
    messagesFilePath,
    deletedAccountsFilePath,
    mediaMetaFilePath,
  ];

  function readJsonListSafe(fp: string): any[] {
    try {
      if (!fs.existsSync(fp)) return [];
      const parsed = JSON.parse(fs.readFileSync(fp, "utf8"));
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function writeJsonListSafe(fp: string, items: any[]) {
    fs.mkdirSync(dataRootDir, { recursive: true });
    fs.writeFileSync(fp, JSON.stringify(items, null, 2), "utf8");
  }

  function appendDeletedAccountRevocations(entries: DeletedAccountEntry[]) {
    if (entries.length === 0) return;
    const existing = readJsonListSafe(deletedAccountsFilePath) as DeletedAccountEntry[];
    const seen = new Set(existing.map((e) => e.uid));
    const next = [...existing];
    for (const entry of entries) {
      if (entry.uid && !seen.has(entry.uid)) {
        seen.add(entry.uid);
        next.unshift(entry);
      }
    }
    writeJsonListSafe(deletedAccountsFilePath, next.slice(0, 5000));
  }

  function collectUrlsReferencedOutside(params: {
    sysStore: any;
    centralStore: CentralCadetStore;
    applicants: any[];
    excludeUserIds: Set<string>;
    excludeCentralRecordIds: Set<string>;
  }): Set<string> {
    const keep = new Set<string>();
    const add = (u?: string | null) => {
      if (u && typeof u === "string" && u.trim()) keep.add(u.trim());
    };
    for (const r of params.centralStore.records || []) {
      if (params.excludeCentralRecordIds.has(r.internalRecordId)) continue;
      add(r.profilePhotoUrl);
      add(r.originalPhotoUrl);
      add(r.currentPhotoUrl);
    }
    for (const p of params.centralStore.photoHistory || []) {
      if (params.excludeCentralRecordIds.has(p.cadetRecordId) || params.excludeUserIds.has(p.userId)) {
        continue;
      }
      add(p.photoUrl);
    }
    for (const cp of params.sysStore.cadetProfiles || []) {
      if (params.excludeUserIds.has(cp.userId)) continue;
      add(cp.photoUrl);
      add(cp.originalPhotoUrl);
      add(cp.currentPhotoUrl);
    }
    for (const up of params.sysStore.userProfiles || []) {
      if (params.excludeUserIds.has(up.uid)) continue;
      add(up.photoURL);
    }
    for (const u of params.sysStore.users || []) {
      if (params.excludeUserIds.has(u.uid)) continue;
      add(u.photoURL);
    }
    for (const a of params.applicants || []) {
      const uid = a.ownerUid && a.ownerUid !== "public_applicant" ? a.ownerUid : a.id;
      if (params.excludeUserIds.has(uid) || params.excludeUserIds.has(a.id)) continue;
      add(a.photo);
    }
    return keep;
  }

  function centralRecordRefOr(list?: CentralCadetRecord[]) {
    return Array.isArray(list) ? list : [];
  }

  function resolveTargetGraph(targetType: DeletionTargetType, targetId: string) {
    const sysStore = readCadetSystemStore();
    const centralStore = readCentralStore();
    const applicants = readStoredApplicants();

    let centralRecord: CentralCadetRecord | null = null;
    let cadetProfile: any | null = null;
    let userRec: any | null = null;
    let userProfile: any | null = null;

    if (targetType === "central_record") {
      centralRecord =
        centralStore.records.find((r) => r.internalRecordId === targetId) || null;
      if (centralRecord?.claimedByUserId) {
        userRec = sysStore.users.find((u: any) => u.uid === centralRecord!.claimedByUserId) || null;
        cadetProfile =
          sysStore.cadetProfiles.find((c: any) => c.userId === centralRecord!.claimedByUserId) ||
          null;
        userProfile =
          sysStore.userProfiles.find((p: any) => p.uid === centralRecord!.claimedByUserId) || null;
      }
      if (!cadetProfile && centralRecord) {
        cadetProfile =
          sysStore.cadetProfiles.find((c: any) => c.centralRecordId === centralRecord!.internalRecordId) ||
          null;
      }
    } else if (targetType === "cadet_profile") {
      cadetProfile =
        sysStore.cadetProfiles.find((c: any) => c.userId === targetId || c.id === targetId) || null;
      const uid = cadetProfile?.userId || targetId;
      userRec = sysStore.users.find((u: any) => u.uid === uid) || null;
      userProfile = sysStore.userProfiles.find((p: any) => p.uid === uid) || null;
      centralRecord =
        centralStore.records.find(
          (r) =>
            (cadetProfile?.centralRecordId && r.internalRecordId === cadetProfile.centralRecordId) ||
            r.claimedByUserId === uid
        ) || null;
    } else {
      userRec = sysStore.users.find((u: any) => u.uid === targetId) || null;
      cadetProfile =
        sysStore.cadetProfiles.find((c: any) => c.userId === targetId || c.id === targetId) || null;
      userProfile = sysStore.userProfiles.find((p: any) => p.uid === targetId) || null;
      centralRecord =
        centralStore.records.find(
          (r) =>
            r.claimedByUserId === targetId ||
            (cadetProfile?.centralRecordId && r.internalRecordId === cadetProfile.centralRecordId)
        ) || null;
    }

    const resolvedUid =
      userRec?.uid ||
      cadetProfile?.userId ||
      centralRecord?.claimedByUserId ||
      (targetType === "user" ? targetId : null) ||
      null;

    const matchedApplicants = applicants.filter(
      (a) =>
        (resolvedUid && (a.ownerUid === resolvedUid || a.id === resolvedUid)) ||
        (userRec?.applicantId && a.id === userRec.applicantId) ||
        (cadetProfile?.applicantId && a.id === cadetProfile.applicantId)
    );

    if (!userRec && !cadetProfile && !centralRecord && matchedApplicants.length === 0) {
      return null;
    }

    const claims = centralStore.claims.filter(
      (c) =>
        (centralRecord && c.cadetRecordId === centralRecord.internalRecordId) ||
        (resolvedUid && c.submittedUserId === resolvedUid)
    );
    const profileLinks = centralStore.profileLinks.filter(
      (l) =>
        (centralRecord && l.cadetRecordId === centralRecord.internalRecordId) ||
        (resolvedUid && l.userId === resolvedUid)
    );
    const photoHistory = centralStore.photoHistory.filter(
      (p) =>
        (centralRecord && p.cadetRecordId === centralRecord.internalRecordId) ||
        (resolvedUid && p.userId === resolvedUid)
    );
    const numberHistory = (sysStore.numberHistory || []).filter(
      (nh: any) =>
        (resolvedUid && nh.userId === resolvedUid) ||
        (centralRecord && nh.centralRecordId === centralRecord.internalRecordId)
    );

    const countByUid = (arr: any[]) =>
      resolvedUid ? (arr || []).filter((item) => item.userId === resolvedUid).length : 0;

    return {
      sysStore,
      centralStore,
      applicants,
      centralRecord,
      cadetProfile,
      userRec,
      userProfile,
      resolvedUid,
      matchedApplicants,
      claims,
      profileLinks,
      photoHistory,
      numberHistory,
      counts: {
        cadetProfiles: cadetProfile ? 1 : 0,
        claimRequests: claims.length,
        profileLinks: profileLinks.length,
        numberHistory: numberHistory.length,
        serviceRecords: countByUid(sysStore.serviceRecords),
        trainingRecords: countByUid(sysStore.trainingRecords),
        attendance: countByUid(sysStore.attendance),
        certificates: countByUid(sysStore.certificates),
        achievements: countByUid(sysStore.achievements),
        documents: countByUid(sysStore.documents),
        activities: countByUid(sysStore.activities),
        applicants: matchedApplicants.length,
      },
    };
  }

  function evaluateTargetProtection(
    actor: any,
    userRec: any,
    resolvedUid: string | null
  ): { isProtected: boolean; reason?: string } {
    const actorUid = String(actor.uid || actor.id || "");
    if (resolvedUid && actorUid && resolvedUid === actorUid) {
      return {
        isProtected: true,
        reason: "Self-deletion of your currently active administrator account is not permitted.",
      };
    }
    const targetEmail = String(userRec?.email || "").trim().toLowerCase();
    const targetRole = String(userRec?.role || "user").trim().toLowerCase();
    if (targetRole === "super_admin" || (targetEmail && targetEmail === superAdminEmail)) {
      return {
        isProtected: true,
        reason: "Protected Super Admin accounts cannot be deleted.",
      };
    }
    if (adminRoleList.includes(targetRole) && String(actor.role || "").toLowerCase() !== "super_admin") {
      return {
        isProtected: true,
        reason: "Only Super Admin may delete staff or administrator accounts.",
      };
    }
    return { isProtected: false };
  }

  function hasPermanentDeletePermission(actor: any): boolean {
    const role = String(actor?.role || "").toLowerCase();
    if (role === "super_admin") return true;
    return fullAdminRoles.includes(role) && Boolean(actor?.permissions?.canDelete);
  }

  // -----------------------------------------------------------------------
  // 1. DELETION PREVIEW
  // -----------------------------------------------------------------------
  app.get("/api/admin/deletion-preview", requireAuth(fullAdminRoles), (req, res) => {
    const actor = (req as any).serverUser;
    const rawType = safeCleanText(req.query?.targetType || "user", 40) as DeletionTargetType;
    const targetType: DeletionTargetType = ["user", "cadet_profile", "central_record"].includes(rawType)
      ? rawType
      : "user";
    const targetId = safeCleanText(req.query?.targetId, 128);
    if (!targetId) {
      return res.status(400).json({ error: "targetId is required." });
    }

    const graph = resolveTargetGraph(targetType, targetId);
    if (!graph) {
      return res.status(404).json({ error: "Target user or cadet record was not found." });
    }

    const {
      centralRecord,
      cadetProfile,
      userRec,
      userProfile,
      resolvedUid,
      matchedApplicants,
      photoHistory,
      counts,
    } = graph;

    const protection = evaluateTargetProtection(actor, userRec, resolvedUid);
    const uniquePhotos = new Set<string>();
    for (const p of photoHistory) {
      if (p.photoUrl) uniquePhotos.add(p.photoUrl);
    }
    if (cadetProfile?.currentPhotoUrl) uniquePhotos.add(cadetProfile.currentPhotoUrl);
    if (cadetProfile?.photoUrl) uniquePhotos.add(cadetProfile.photoUrl);
    if (centralRecord?.originalPhotoUrl) uniquePhotos.add(centralRecord.originalPhotoUrl);
    if (centralRecord?.profilePhotoUrl) uniquePhotos.add(centralRecord.profilePhotoUrl);
    if (userProfile?.photoURL) uniquePhotos.add(userProfile.photoURL);
    if (userRec?.photoURL) uniquePhotos.add(userRec.photoURL);

    const userUploadedCount = photoHistory.filter((p) => p.photoType === "USER_UPLOADED").length;
    const officialNo =
      cadetProfile?.officialCadetNumber ||
      centralRecord?.officialCadetNumber ||
      centralRecord?.cadetNumber ||
      userRec?.officialCadetNumber ||
      "Not Assigned";
    const currentProfileNo =
      cadetProfile?.currentProfileCadetNumber ||
      cadetProfile?.cadetNumber ||
      centralRecord?.linkedProfileCadetNumber ||
      userRec?.currentProfileCadetNumber ||
      userRec?.cadetNumber ||
      "None";

    const preview: DeletionPreviewResponse = {
      targetType,
      targetId,
      cadetName:
        cadetProfile?.fullNameEnglish ||
        centralRecord?.fullName ||
        userProfile?.fullNameEnglish ||
        userRec?.displayName ||
        matchedApplicants[0]?.fullNameEnglish ||
        "Unnamed Record",
      email:
        userRec?.email ||
        userProfile?.email ||
        centralRecord?.emailAddress ||
        matchedApplicants[0]?.studentEmail ||
        "",
      userId: resolvedUid,
      permanentUserId:
        cadetProfile?.permanentUserId ||
        userRec?.permanentUserId ||
        centralRecord?.claimedByPermanentUserId ||
        (resolvedUid ? makePermanentUserId(resolvedUid) : null),
      centralRecordId: centralRecord?.internalRecordId || null,
      officialCadetNumber: officialNo,
      currentProfileCadetNumber: currentProfileNo,
      idCardNumber:
        cadetProfile?.idCardNumber || centralRecord?.idCardNumber || userRec?.idCardNumber || "",
      accountStatus: resolvedUid
        ? userRec?.accountStatus ||
          (userRec?.isActive === false ? "Suspended" : "Active")
        : "No Linked User Account",
      linkedProfileStatus: centralRecord
        ? `${centralRecord.claimStatus}${cadetProfile ? ` · ${cadetProfile.cadetStatus}` : ""}`
        : cadetProfile
        ? cadetProfile.cadetStatus
        : "Unlinked Profile",
      associatedPhotoCount: uniquePhotos.size,
      userUploadedPhotoCount: userUploadedCount,
      originalHistoricalPhotoPresent: Boolean(
        centralRecord?.originalPhotoUrl || centralRecord?.profilePhotoUrl
      ),
      dependentCounts: counts,
      canDeleteUserAccount: !protection.isProtected && Boolean(resolvedUid),
      canPermanentDelete:
        !protection.isProtected &&
        hasPermanentDeletePermission(actor) &&
        Boolean(centralRecord || cadetProfile || resolvedUid),
      isProtectedAdmin: protection.isProtected,
      protectionReason: protection.reason,
      deletionCategoriesAccountOnly: [
        "User login identity & authentication revocation",
        "User Personal Profile & Portal User account",
        "Linked active Cadet Profile & service/rank/training/attendance/certificates/documents",
        "Verification claim requests, 1-to-1 profile links & number change logs",
        "User-uploaded replacement profile photographs & stored photo files",
        centralRecord
          ? "Reverts Central Historical Record back to UNCLAIMED (Original historical archive & original photo are PRESERVED)"
          : "No historical Central Cadet archive record affected",
      ],
      deletionCategoriesPermanent: [
        "Historical record in Central Cadet Database (IRREVERSIBLE)",
        "Original Historical Photograph metadata & exclusively referenced local media",
        "User login identity, personal profile, portal account & applicant dossier",
        "Linked Cadet Profile & all service/rank/training/attendance/certificates/documents",
        "All claim requests, profile links, number history & versioned photo history",
      ],
    };

    return res.json({ preview });
  });

  // -----------------------------------------------------------------------
  // 2. OPERATION A — DELETE USER ACCOUNT ONLY (Preserves Historical Central Record)
  // -----------------------------------------------------------------------
  app.post("/api/admin/users/:uid/delete-account", requireAuth(fullAdminRoles), (req, res) => {
    if (!verifySameOriginMutation(req)) {
      return res.status(403).json({ error: "Cross-origin request rejected" });
    }
    const actor = (req as any).serverUser;
    const uid = safeCleanText(req.params.uid, 128);
    if (!uid) {
      return res.status(400).json({ error: "User ID is required." });
    }

    const preGraph = resolveTargetGraph("user", uid);
    if (!preGraph || !preGraph.resolvedUid) {
      return res.status(404).json({ error: "User account not found." });
    }
    const protection = evaluateTargetProtection(actor, preGraph.userRec, uid);
    if (protection.isProtected) {
      return res.status(403).json({ error: protection.reason || "Action forbidden." });
    }

    try {
      const responsePayload = runWithFileRollback<DeletionExecutionResponse>(
        rollbackFiles,
        restoreStoredLocalMedia,
        () => {
          const sysStore = readCadetSystemStore();
          const centralStore = readCentralStore();
          const applicants = readStoredApplicants();
          const passwordResets = readJsonListSafe(passwordResetsFilePath);
          const messages = readJsonListSafe(messagesFilePath);
          const nowIso = new Date().toISOString();
          const deletionRefId = makeShortRef("DEL-USR");

          const userRec = sysStore.users.find((u: any) => u.uid === uid) || null;
          const cadetProfile =
            sysStore.cadetProfiles.find((c: any) => c.userId === uid || c.id === uid) || null;
          const userProfile = sysStore.userProfiles.find((p: any) => p.uid === uid) || null;
          const targetEmail = String(userRec?.email || userProfile?.email || "").trim().toLowerCase();

          const excludeUserIds = new Set<string>([uid]);
          const matchedApps = applicants.filter((a) => a.ownerUid === uid || a.id === uid);
          for (const a of matchedApps) excludeUserIds.add(a.id);

          // Collect candidate user-uploaded local photo URLs (never delete historical original photo URLs!)
          const candidateMediaUrls = new Set<string>();
          for (const ph of centralStore.photoHistory) {
            if (ph.userId === uid && ph.photoType === "USER_UPLOADED" && ph.photoUrl) {
              candidateMediaUrls.add(ph.photoUrl);
            }
          }
          if (cadetProfile?.currentPhotoUrl && cadetProfile.currentPhotoUrl !== cadetProfile.originalPhotoUrl) {
            candidateMediaUrls.add(cadetProfile.currentPhotoUrl);
          }
          if (userProfile?.photoURL) candidateMediaUrls.add(userProfile.photoURL);
          if (userRec?.photoURL) candidateMediaUrls.add(userRec.photoURL);

          // Purge Central Store links/claims/user-uploaded photoHistory; revert claimed records to UNCLAIMED
          const claimsBefore = centralStore.claims.length;
          centralStore.claims = centralStore.claims.filter((c) => c.submittedUserId !== uid);
          const removedClaims = claimsBefore - centralStore.claims.length;

          const linksBefore = centralStore.profileLinks.length;
          centralStore.profileLinks = centralStore.profileLinks.filter((l) => l.userId !== uid);
          const removedLinks = linksBefore - centralStore.profileLinks.length;

          const phBefore = centralStore.photoHistory.length;
          centralStore.photoHistory = centralStore.photoHistory.filter(
            (p) => !(p.userId === uid && p.photoType === "USER_UPLOADED")
          );
          const removedUserPhotos = phBefore - centralStore.photoHistory.length;

          let historicalPreserved = false;
          let unlinkedCentralRecordId: string | null = null;
          centralStore.records = centralStore.records.map((rec) => {
            const origUrl = rec.originalPhotoUrl || rec.profilePhotoUrl || "";
            const wasClaimedByUser = rec.claimedByUserId === uid;
            const remainingClaimOnRec = centralStore.claims.some(
              (c) =>
                c.cadetRecordId === rec.internalRecordId &&
                ["PENDING_VERIFICATION", "ADDITIONAL_INFO_REQUESTED", "MANUAL_VERIFICATION"].includes(
                  c.status
                )
            );
            if (wasClaimedByUser || (rec.claimStatus === "PENDING_CLAIM" && !remainingClaimOnRec)) {
              historicalPreserved = true;
              if (wasClaimedByUser && !unlinkedCentralRecordId) {
                unlinkedCentralRecordId = rec.internalRecordId;
              }
              return {
                ...rec,
                claimStatus: "UNCLAIMED",
                claimedByUserId: null,
                claimedByPermanentUserId: null,
                linkedCadetProfileId: null,
                linkedProfileCadetNumber: undefined,
                claimedAt: null,
                claimApprovedBy: null,
                claimApprovedByName: null,
                currentPhotoUrl: origUrl || undefined,
                currentPhotoRef: rec.originalPhotoRef || (origUrl ? "historical_import_url" : undefined),
                photoVersion: 1,
                photoUpdatedAt: undefined,
                photoUpdatedByUserId: undefined,
                photoApprovalStatus: origUrl ? "APPROVED" : undefined,
                updatedAt: nowIso,
              };
            }
            return rec;
          });

          // Remove from cadetSystemStore
          const countBefore = {
            users: sysStore.users.length,
            userProfiles: sysStore.userProfiles.length,
            cadetProfiles: sysStore.cadetProfiles.length,
            serviceRecords: sysStore.serviceRecords.length,
            rankHistory: sysStore.rankHistory.length,
            trainingRecords: sysStore.trainingRecords.length,
            attendance: sysStore.attendance.length,
            certificates: sysStore.certificates.length,
            achievements: sysStore.achievements.length,
            documents: sysStore.documents.length,
            activities: sysStore.activities.length,
            numberHistory: (sysStore.numberHistory || []).length,
          };

          sysStore.users = sysStore.users.filter((u: any) => u.uid !== uid);
          sysStore.userProfiles = sysStore.userProfiles.filter((p: any) => p.uid !== uid);
          sysStore.cadetProfiles = sysStore.cadetProfiles.filter(
            (c: any) => c.userId !== uid && c.id !== uid
          );
          sysStore.serviceRecords = sysStore.serviceRecords.filter((x: any) => x.userId !== uid);
          sysStore.rankHistory = sysStore.rankHistory.filter((x: any) => x.userId !== uid);
          sysStore.trainingRecords = sysStore.trainingRecords.filter((x: any) => x.userId !== uid);
          sysStore.attendance = sysStore.attendance.filter((x: any) => x.userId !== uid);
          sysStore.certificates = sysStore.certificates.filter((x: any) => x.userId !== uid);
          sysStore.achievements = sysStore.achievements.filter((x: any) => x.userId !== uid);
          sysStore.documents = sysStore.documents.filter((x: any) => x.userId !== uid);
          sysStore.activities = sysStore.activities.filter((x: any) => x.userId !== uid);
          sysStore.numberHistory = (sysStore.numberHistory || []).filter((x: any) => x.userId !== uid);
          sysStore.identityCorrectionRequests = (sysStore.identityCorrectionRequests || []).filter(
            (r: CadetIdentityCorrectionRequest) =>
              r.previousUserId !== uid && r.newUserId !== uid
          );

          const nextApplicants = applicants.filter((a) => !excludeUserIds.has(a.id) && a.ownerUid !== uid);
          const removedApplicants = applicants.length - nextApplicants.length;
          const nextResets = passwordResets.filter(
            (r: any) =>
              !excludeUserIds.has(r.applicantId) &&
              (!targetEmail || String(r.identifier || "").toLowerCase() !== targetEmail)
          );
          const nextMessages = messages.filter(
            (m: any) => m.ownerUid !== uid && m.senderId !== uid && m.recipientId !== uid
          );

          // Determine safely deletable local media files not referenced by any remaining record
          const keepUrls = collectUrlsReferencedOutside({
            sysStore,
            centralStore,
            applicants: nextApplicants,
            excludeUserIds: new Set<string>(),
            excludeCentralRecordIds: new Set<string>(),
          });
          const deletableUrls = Array.from(candidateMediaUrls).filter((u) => !keepUrls.has(u));
          const mediaDel = deleteStoredLocalMedia(deletableUrls);

          const removedCountsSummary: Record<string, number> = {
            users: countBefore.users - sysStore.users.length,
            userProfiles: countBefore.userProfiles - sysStore.userProfiles.length,
            cadetProfiles: countBefore.cadetProfiles - sysStore.cadetProfiles.length,
            applicants: removedApplicants,
            claims: removedClaims,
            profileLinks: removedLinks,
            userUploadedPhotos: removedUserPhotos,
            mediaFilesDeleted: mediaDel.deletedCount,
            dependentEntries:
              countBefore.serviceRecords -
              sysStore.serviceRecords.length +
              (countBefore.rankHistory - sysStore.rankHistory.length) +
              (countBefore.trainingRecords - sysStore.trainingRecords.length) +
              (countBefore.attendance - sysStore.attendance.length) +
              (countBefore.certificates - sysStore.certificates.length) +
              (countBefore.achievements - sysStore.achievements.length) +
              (countBefore.documents - sysStore.documents.length) +
              (countBefore.activities - sysStore.activities.length) +
              (countBefore.numberHistory - sysStore.numberHistory.length),
          };

          // Minimal non-PII deletion audit record (zero PII of deleted user!)
          const deletionAuditEntry: AdminDeletionAuditRecord = {
            id: `daud_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
            deletionRefId,
            operation: "DELETE_USER_ACCOUNT",
            targetType: "user",
            actorUid: String(actor.uid || actor.id || "admin"),
            actorRole: String(actor.role || "admin"),
            timestamp: nowIso,
            removedCountsSummary,
          };
          if (!Array.isArray(sysStore.deletionAuditLogs)) sysStore.deletionAuditLogs = [];
          sysStore.deletionAuditLogs.unshift(deletionAuditEntry);
          sysStore.deletionAuditLogs = sysStore.deletionAuditLogs.slice(0, 1000);

          sysStore.auditLogs.unshift(
            makeCadetSystemAuditEntry({
              actor,
              action: "USER_ACCOUNT_DELETED",
              details: `Completed coordinated User Account deletion (Ref: ${deletionRefId}). Central historical record preserved as UNCLAIMED.`,
            })
          );

          appendDeletedAccountRevocations([
            {
              uid,
              applicantId: matchedApps[0]?.id,
              deletedAt: nowIso,
              deletionRefId,
            },
          ]);
          writeCentralStore(centralStore);
          writeCadetSystemStore(sysStore);
          writeStoredApplicants(nextApplicants);
          if (nextResets.length !== passwordResets.length) {
            writeJsonListSafe(passwordResetsFilePath, nextResets);
          }
          if (nextMessages.length !== messages.length) {
            writeJsonListSafe(messagesFilePath, nextMessages);
          }

          return {
            mediaBackups: mediaDel.backups,
            result: {
              success: true,
              operation: "DELETE_USER_ACCOUNT",
              deletionRefId,
              deletedUserId: uid,
              deletedCentralRecordId: null,
              unlinkedCentralRecordId,
              deletedEmail: targetEmail || null,
              removedCategories: [
                "User Account & Login Session",
                "Personal Profile",
                "Cadet Profile & Dependent Records",
                "Claim Requests & Active Links",
                "User-Uploaded Photographs",
              ],
              removedCounts: removedCountsSummary,
              deletedFilesCount: mediaDel.deletedCount,
              historicalRecordPreserved: historicalPreserved,
              auditRecord: deletionAuditEntry,
              message:
                "User account, profile, claims, and uploaded photos deleted. Original Central Historical Record preserved.",
            },
          };
        }
      );

      return res.json(responsePayload);
    } catch (err: any) {
      return res.status(500).json({
        error: err?.message || "Account deletion failed and changes were rolled back.",
      });
    }
  });

  // -----------------------------------------------------------------------
  // 3. OPERATION B — PERMANENTLY DELETE COMPLETE CADET RECORD (Restricted)
  // -----------------------------------------------------------------------
  function handlePermanentDelete(
    req: express.Request,
    res: express.Response,
    preferredTargetType: DeletionTargetType
  ) {
    if (!verifySameOriginMutation(req)) {
      return res.status(403).json({ error: "Cross-origin request rejected" });
    }
    const actor = (req as any).serverUser;
    if (!hasPermanentDeletePermission(actor)) {
      return res.status(403).json({
        error:
          "Restricted permission required: only Super Admin or administrators with Delete Record privilege can permanently delete complete Cadet records.",
      });
    }

    const rawId = safeCleanText(req.params.recordId || req.params.targetId, 128);
    const reason = safeCleanText(req.body?.reason || "", 500).trim();
    const confirmPermanent = req.body?.confirmPermanent === true;
    const secondConfirmation = req.body?.secondConfirmation === true;

    if (!rawId) {
      return res.status(400).json({ error: "Target record ID is required." });
    }
    if (!reason || reason.length < 3) {
      return res.status(400).json({ error: "Deletion reason is required for permanent deletion." });
    }
    if (!confirmPermanent || !secondConfirmation) {
      return res.status(400).json({
        error: "Both confirmation checkbox and second explicit confirmation step are required.",
      });
    }

    const requestedType = safeCleanText(req.body?.targetType || preferredTargetType, 40) as DeletionTargetType;
    const targetType: DeletionTargetType = ["user", "cadet_profile", "central_record"].includes(requestedType)
      ? requestedType
      : preferredTargetType;

    const preGraph =
      resolveTargetGraph(targetType, rawId) ||
      resolveTargetGraph("central_record", rawId) ||
      resolveTargetGraph("cadet_profile", rawId);
    if (!preGraph) {
      return res.status(404).json({ error: "Target Cadet record was not found." });
    }

    const protection = evaluateTargetProtection(actor, preGraph.userRec, preGraph.resolvedUid);
    if (protection.isProtected) {
      return res.status(403).json({ error: protection.reason || "Protected account cannot be deleted." });
    }

    try {
      const responsePayload = runWithFileRollback<DeletionExecutionResponse>(
        rollbackFiles,
        restoreStoredLocalMedia,
        () => {
          const sysStore = readCadetSystemStore();
          const centralStore = readCentralStore();
          const applicants = readStoredApplicants();
          const passwordResets = readJsonListSafe(passwordResetsFilePath);
          const messages = readJsonListSafe(messagesFilePath);
          const nowIso = new Date().toISOString();
          const deletionRefId = makeShortRef("DEL-PERM");

          const centralRecId = preGraph.centralRecord?.internalRecordId || null;
          const targetUid = preGraph.resolvedUid || null;
          const excludeUserIds = new Set<string>(targetUid ? [targetUid] : []);
          const excludeCentralIds = new Set<string>(centralRecId ? [centralRecId] : []);

          for (const a of preGraph.matchedApplicants) {
            excludeUserIds.add(a.id);
          }

          // Collect all media URLs used by target records
          const candidateMediaUrls = new Set<string>();
          if (preGraph.centralRecord) {
            if (preGraph.centralRecord.originalPhotoUrl)
              candidateMediaUrls.add(preGraph.centralRecord.originalPhotoUrl);
            if (preGraph.centralRecord.profilePhotoUrl)
              candidateMediaUrls.add(preGraph.centralRecord.profilePhotoUrl);
            if (preGraph.centralRecord.currentPhotoUrl)
              candidateMediaUrls.add(preGraph.centralRecord.currentPhotoUrl);
          }
          if (preGraph.cadetProfile) {
            if (preGraph.cadetProfile.photoUrl) candidateMediaUrls.add(preGraph.cadetProfile.photoUrl);
            if (preGraph.cadetProfile.currentPhotoUrl)
              candidateMediaUrls.add(preGraph.cadetProfile.currentPhotoUrl);
            if (preGraph.cadetProfile.originalPhotoUrl)
              candidateMediaUrls.add(preGraph.cadetProfile.originalPhotoUrl);
          }
          if (preGraph.userProfile?.photoURL) candidateMediaUrls.add(preGraph.userProfile.photoURL);
          if (preGraph.userRec?.photoURL) candidateMediaUrls.add(preGraph.userRec.photoURL);
          for (const ph of preGraph.photoHistory) {
            if (ph.photoUrl) candidateMediaUrls.add(ph.photoUrl);
          }

          // 1. Delete from Central Cadet Store
          const centralCountsBefore = {
            records: centralStore.records.length,
            claims: centralStore.claims.length,
            links: centralStore.profileLinks.length,
            photoHistory: centralStore.photoHistory.length,
            history: centralStore.history.length,
          };

          if (centralRecId) {
            centralStore.records = centralStore.records.filter(
              (r) => r.internalRecordId !== centralRecId
            );
          }
          centralStore.claims = centralStore.claims.filter(
            (c) =>
              !(centralRecId && c.cadetRecordId === centralRecId) &&
              !(targetUid && c.submittedUserId === targetUid)
          );
          centralStore.profileLinks = centralStore.profileLinks.filter(
            (l) =>
              !(centralRecId && l.cadetRecordId === centralRecId) &&
              !(targetUid && l.userId === targetUid)
          );
          centralStore.photoHistory = centralStore.photoHistory.filter(
            (p) =>
              !(centralRecId && p.cadetRecordId === centralRecId) &&
              !(targetUid && p.userId === targetUid)
          );
          if (centralRecId) {
            centralStore.history = centralStore.history.filter(
              (h) => h.cadetRecordId !== centralRecId
            );
          }

          // 2. Delete from Cadet System Store
          const sysCountsBefore = {
            users: sysStore.users.length,
            userProfiles: sysStore.userProfiles.length,
            cadetProfiles: sysStore.cadetProfiles.length,
            dependent:
              sysStore.serviceRecords.length +
              sysStore.rankHistory.length +
              sysStore.trainingRecords.length +
              sysStore.attendance.length +
              sysStore.certificates.length +
              sysStore.achievements.length +
              sysStore.documents.length +
              sysStore.activities.length +
              (sysStore.numberHistory || []).length,
          };

          if (targetUid) {
            sysStore.users = sysStore.users.filter((u: any) => u.uid !== targetUid);
            sysStore.userProfiles = sysStore.userProfiles.filter((p: any) => p.uid !== targetUid);
            sysStore.cadetProfiles = sysStore.cadetProfiles.filter(
              (c: any) =>
                c.userId !== targetUid &&
                c.id !== targetUid &&
                !(centralRecId && c.centralRecordId === centralRecId)
            );
            sysStore.serviceRecords = sysStore.serviceRecords.filter((x: any) => x.userId !== targetUid);
            sysStore.rankHistory = sysStore.rankHistory.filter((x: any) => x.userId !== targetUid);
            sysStore.trainingRecords = sysStore.trainingRecords.filter((x: any) => x.userId !== targetUid);
            sysStore.attendance = sysStore.attendance.filter((x: any) => x.userId !== targetUid);
            sysStore.certificates = sysStore.certificates.filter((x: any) => x.userId !== targetUid);
            sysStore.achievements = sysStore.achievements.filter((x: any) => x.userId !== targetUid);
            sysStore.documents = sysStore.documents.filter((x: any) => x.userId !== targetUid);
            sysStore.activities = sysStore.activities.filter((x: any) => x.userId !== targetUid);
          } else if (centralRecId) {
            sysStore.cadetProfiles = sysStore.cadetProfiles.filter(
              (c: any) => c.centralRecordId !== centralRecId
            );
          }
          sysStore.numberHistory = (sysStore.numberHistory || []).filter(
            (x: any) =>
              !(targetUid && x.userId === targetUid) &&
              !(centralRecId && x.centralRecordId === centralRecId)
          );
          sysStore.identityCorrectionRequests = (sysStore.identityCorrectionRequests || []).filter(
            (r: CadetIdentityCorrectionRequest) =>
              !(centralRecId && r.centralRecordId === centralRecId) &&
              !(targetUid && (r.previousUserId === targetUid || r.newUserId === targetUid))
          );

          // 3. Delete Applicant / Resets / Messages
          const nextApplicants = applicants.filter(
            (a) => !excludeUserIds.has(a.id) && !(targetUid && a.ownerUid === targetUid)
          );
          const removedApplicants = applicants.length - nextApplicants.length;
          const targetEmail = String(
            preGraph.userRec?.email || preGraph.userProfile?.email || ""
          )
            .trim()
            .toLowerCase();
          const nextResets = passwordResets.filter(
            (r: any) =>
              !excludeUserIds.has(r.applicantId) &&
              (!targetEmail || String(r.identifier || "").toLowerCase() !== targetEmail)
          );
          const nextMessages = targetUid
            ? messages.filter(
                (m: any) =>
                  m.ownerUid !== targetUid && m.senderId !== targetUid && m.recipientId !== targetUid
              )
            : messages;

          // 4. Delete exclusively referenced local stored photo files
          const keepUrls = collectUrlsReferencedOutside({
            sysStore,
            centralStore,
            applicants: nextApplicants,
            excludeUserIds: new Set<string>(),
            excludeCentralRecordIds: new Set<string>(),
          });
          const deletableUrls = Array.from(candidateMediaUrls).filter((u) => !keepUrls.has(u));
          const mediaDel = deleteStoredLocalMedia(deletableUrls);

          const sysDepAfter =
            sysStore.serviceRecords.length +
            sysStore.rankHistory.length +
            sysStore.trainingRecords.length +
            sysStore.attendance.length +
            sysStore.certificates.length +
            sysStore.achievements.length +
            sysStore.documents.length +
            sysStore.activities.length +
            (sysStore.numberHistory || []).length;

          const removedCountsSummary: Record<string, number> = {
            centralRecords: centralCountsBefore.records - centralStore.records.length,
            users: sysCountsBefore.users - sysStore.users.length,
            userProfiles: sysCountsBefore.userProfiles - sysStore.userProfiles.length,
            cadetProfiles: sysCountsBefore.cadetProfiles - sysStore.cadetProfiles.length,
            claims: centralCountsBefore.claims - centralStore.claims.length,
            profileLinks: centralCountsBefore.links - centralStore.profileLinks.length,
            photoHistory: centralCountsBefore.photoHistory - centralStore.photoHistory.length,
            centralHistory: centralCountsBefore.history - centralStore.history.length,
            applicants: removedApplicants,
            dependentEntries: sysCountsBefore.dependent - sysDepAfter,
            mediaFilesDeleted: mediaDel.deletedCount,
          };

          // Minimal non-PII deletion audit record ONLY (no deleted name/email/phone/cadetNo/photo!)
          const deletionAuditEntry: AdminDeletionAuditRecord = {
            id: `daud_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
            deletionRefId,
            operation: "PERMANENT_DELETE_RECORD",
            targetType,
            actorUid: String(actor.uid || actor.id || "admin"),
            actorRole: String(actor.role || "admin"),
            timestamp: nowIso,
            removedCountsSummary,
          };
          if (!Array.isArray(sysStore.deletionAuditLogs)) sysStore.deletionAuditLogs = [];
          sysStore.deletionAuditLogs.unshift(deletionAuditEntry);
          sysStore.deletionAuditLogs = sysStore.deletionAuditLogs.slice(0, 1000);

          sysStore.auditLogs.unshift(
            makeCadetSystemAuditEntry({
              actor,
              action: "CADET_RECORD_PERMANENTLY_DELETED",
              details: `Permanent complete record deletion executed (Ref: ${deletionRefId}).`,
            })
          );

          if (targetUid) {
            appendDeletedAccountRevocations([
              {
                uid: targetUid,
                applicantId: preGraph.matchedApplicants[0]?.id,
                deletedAt: nowIso,
                deletionRefId,
              },
            ]);
          }

          writeCentralStore(centralStore);
          writeCadetSystemStore(sysStore);
          writeStoredApplicants(nextApplicants);
          if (nextResets.length !== passwordResets.length) {
            writeJsonListSafe(passwordResetsFilePath, nextResets);
          }
          if (nextMessages.length !== messages.length) {
            writeJsonListSafe(messagesFilePath, nextMessages);
          }

          return {
            mediaBackups: mediaDel.backups,
            result: {
              success: true,
              operation: "PERMANENT_DELETE_RECORD",
              deletionRefId,
              deletedUserId: targetUid,
              deletedCentralRecordId: centralRecId,
              deletedEmail: targetEmail || null,
              removedCategories: [
                "Central Historical Cadet Record",
                "User Account & Login Session",
                "User Personal Profile",
                "Linked Cadet Profile & Dependent Records",
                "Claims, Profile Links & Change History",
                "Stored Photo Files & Version History",
              ],
              removedCounts: removedCountsSummary,
              deletedFilesCount: mediaDel.deletedCount,
              historicalRecordPreserved: false,
              auditRecord: deletionAuditEntry,
              message:
                "Complete Cadet record and all linked user, profile, verification, and local media files permanently deleted.",
            },
          };
        }
      );

      return res.json(responsePayload);
    } catch (err: any) {
      return res.status(500).json({
        error: err?.message || "Permanent deletion failed and all changes were rolled back.",
      });
    }
  }

  app.post(
    "/api/admin/central-cadets/:recordId/permanent-delete",
    requireAuth(fullAdminRoles),
    (req, res) => handlePermanentDelete(req, res, "central_record")
  );

  app.post(
    "/api/admin/cadet-records/:targetId/permanent-delete",
    requireAuth(fullAdminRoles),
    (req, res) => handlePermanentDelete(req, res, "cadet_profile")
  );

  app.get("/api/admin/deletion-audit-logs", requireAuth(fullAdminRoles), (_req, res) => {
    const sysStore = readCadetSystemStore();
    const logs = Array.isArray(sysStore.deletionAuditLogs) ? sysStore.deletionAuditLogs : [];
    return res.json({ logs });
  });

  // -----------------------------------------------------------------------
  // 4. CADET ID CORRECTION, ID CARD NUMBER & REASSIGNMENT MANAGEMENT
  // -----------------------------------------------------------------------
  function findGlobalCadetNumberConflict(params: {
    sysStore: any;
    centralStore: CentralCadetStore;
    candidateNumber: string;
    excludeUserIds?: Set<string>;
    excludeCentralRecordIds?: Set<string>;
  }): string | null {
    const upper = normCode(params.candidateNumber);
    if (!upper) return null;
    const exUsers = params.excludeUserIds || new Set<string>();
    const exCentral = params.excludeCentralRecordIds || new Set<string>();

    for (const cp of params.sysStore.cadetProfiles || []) {
      if (exUsers.has(cp.userId)) continue;
      if (
        normCode(cp.cadetNumber) === upper ||
        normCode(cp.currentProfileCadetNumber) === upper ||
        normCode(cp.officialCadetNumber) === upper
      ) {
        return `Cadet Number "${params.candidateNumber}" is already assigned to profile "${cp.fullNameEnglish}" (${cp.permanentUserId || cp.userId}).`;
      }
    }
    for (const rec of params.centralStore.records || []) {
      if (exCentral.has(rec.internalRecordId)) continue;
      if (rec.claimedByUserId && exUsers.has(rec.claimedByUserId)) continue;
      if (
        normCode(rec.cadetNumber) === upper ||
        normCode(rec.officialCadetNumber) === upper ||
        normCode(rec.linkedProfileCadetNumber) === upper
      ) {
        return `Cadet Number "${params.candidateNumber}" belongs to historical Central record ${rec.internalRecordId} (${rec.fullName}).`;
      }
    }
    return null;
  }

  function findGlobalIdCardConflict(params: {
    sysStore: any;
    centralStore: CentralCadetStore;
    candidateIdCard: string;
    excludeUserIds?: Set<string>;
    excludeCentralRecordIds?: Set<string>;
  }): string | null {
    const upper = normCode(params.candidateIdCard);
    if (!upper) return null;
    const exUsers = params.excludeUserIds || new Set<string>();
    const exCentral = params.excludeCentralRecordIds || new Set<string>();

    for (const cp of params.sysStore.cadetProfiles || []) {
      if (exUsers.has(cp.userId)) continue;
      if (normCode(cp.idCardNumber) === upper) {
        return `ID Card Number "${params.candidateIdCard}" is already issued to "${cp.fullNameEnglish}" (${cp.cadetNumber}).`;
      }
    }
    for (const rec of params.centralStore.records || []) {
      if (exCentral.has(rec.internalRecordId)) continue;
      if (rec.claimedByUserId && exUsers.has(rec.claimedByUserId)) continue;
      if (normCode(rec.idCardNumber) === upper) {
        return `ID Card Number "${params.candidateIdCard}" is already assigned to historical record "${rec.fullName}" (${rec.cadetNumber}).`;
      }
    }
    return null;
  }

  app.get("/api/admin/identity-corrections/search", requireAuth(fullAdminRoles), (req, res) => {
    const q = safeCleanText(req.query?.q || "", 120).trim();
    const qLower = q.toLowerCase();
    const sysStore = readCadetSystemStore();
    const centralStore = readCentralStore();

    const matchesQuery = (fields: Array<unknown>) => {
      if (!qLower) return true;
      return fields.some((f) => String(f || "").toLowerCase().includes(qLower));
    };

    const cadetProfiles = (sysStore.cadetProfiles || [])
      .filter((cp: any) =>
        matchesQuery([
          cp.cadetNumber,
          cp.officialCadetNumber,
          cp.currentProfileCadetNumber,
          cp.previousProfileCadetNumber,
          cp.idCardNumber,
          cp.fullNameEnglish,
          cp.fullNameBangla,
          cp.userId,
          cp.permanentUserId,
        ])
      )
      .slice(0, 60);

    const centralRecords = centralStore.records
      .filter((r) =>
        matchesQuery([
          r.cadetNumber,
          r.officialCadetNumber,
          r.linkedProfileCadetNumber,
          r.exCadetNumber,
          r.idCardNumber,
          r.fullName,
          r.banglaName,
          r.internalRecordId,
          r.claimedByUserId,
          r.emailAddress,
        ])
      )
      .slice(0, 60);

    const users = (sysStore.users || [])
      .filter((u: any) =>
        matchesQuery([
          u.uid,
          u.permanentUserId,
          u.displayName,
          u.email,
          u.cadetNumber,
          u.officialCadetNumber,
          u.currentProfileCadetNumber,
          u.idCardNumber,
        ])
      )
      .slice(0, 60);

    const pendingRequests = (sysStore.identityCorrectionRequests || []).sort((a: any, b: any) =>
      String(b.requestedAt || "").localeCompare(String(a.requestedAt || ""))
    );

    const history = (sysStore.numberHistory || [])
      .filter((nh: any) =>
        !qLower
          ? true
          : matchesQuery([
              nh.officialCadetNumber,
              nh.previousProfileCadetNumber,
              nh.newProfileCadetNumber,
              nh.previousIdCardNumber,
              nh.newIdCardNumber,
              nh.userId,
              nh.previousUserId,
              nh.newUserId,
              nh.changeReason,
            ])
      )
      .sort((a: any, b: any) => String(b.changedAt || "").localeCompare(String(a.changedAt || "")))
      .slice(0, 100);

    // Detect active conflicts across profiles and historical records
    const conflicts: Array<{
      cadetNumber: string;
      idCardNumber?: string;
      issue: string;
      affectedIds: string[];
    }> = [];

    const byActiveNum = new Map<string, any[]>();
    for (const cp of sysStore.cadetProfiles || []) {
      const k = normCode(cp.currentProfileCadetNumber || cp.cadetNumber);
      if (!k) continue;
      if (!byActiveNum.has(k)) byActiveNum.set(k, []);
      byActiveNum.get(k)!.push(cp);
    }
    for (const [k, list] of byActiveNum.entries()) {
      if (list.length > 1) {
        conflicts.push({
          cadetNumber: k,
          issue: "Duplicate Active Profile Cadet Number across multiple accounts",
          affectedIds: list.map((x) => x.userId),
        });
      }
    }

    const byIdCard = new Map<string, string[]>();
    for (const cp of sysStore.cadetProfiles || []) {
      const k = normCode(cp.idCardNumber);
      if (!k) continue;
      if (!byIdCard.has(k)) byIdCard.set(k, []);
      byIdCard.get(k)!.push(`profile:${cp.userId}`);
    }
    for (const r of centralStore.records || []) {
      const k = normCode(r.idCardNumber);
      if (!k) continue;
      if (r.claimedByUserId && (sysStore.cadetProfiles || []).some((cp: any) => cp.userId === r.claimedByUserId && normCode(cp.idCardNumber) === k)) {
        continue;
      }
      if (!byIdCard.has(k)) byIdCard.set(k, []);
      byIdCard.get(k)!.push(`central:${r.internalRecordId}`);
    }
    for (const [k, list] of byIdCard.entries()) {
      if (list.length > 1) {
        conflicts.push({
          cadetNumber: "",
          idCardNumber: k,
          issue: "Duplicate ID Card Number assigned across multiple records",
          affectedIds: list,
        });
      }
    }

    return res.json({
      cadetProfiles,
      centralRecords,
      users,
      pendingRequests,
      history,
      conflicts,
    });
  });

  // Update Profile Cadet Number and/or ID Card Number directly (with duplicate checks & immutable history)
  app.post("/api/admin/identity-corrections/profile", requireAuth(fullAdminRoles), (req, res) => {
    if (!verifySameOriginMutation(req)) {
      return res.status(403).json({ error: "Cross-origin request rejected" });
    }
    const actor = (req as any).serverUser;
    const userId = safeCleanText(req.body?.userId || "", 128).trim();
    const centralRecordId = safeCleanText(req.body?.centralRecordId || "", 128).trim();
    const newProfileCadetNumber = safeCleanText(req.body?.newProfileCadetNumber || "", 64).trim();
    const newIdCardNumber =
      req.body?.idCardNumber !== undefined
        ? safeCleanText(req.body.idCardNumber, 64).trim()
        : undefined;
    const reason = safeCleanText(req.body?.reason || "", 500).trim();

    if (!userId && !centralRecordId) {
      return res.status(400).json({ error: "Either userId or centralRecordId is required." });
    }
    if (!reason || reason.length < 3) {
      return res.status(400).json({ error: "Correction reason is required." });
    }
    if (!newProfileCadetNumber && newIdCardNumber === undefined) {
      return res.status(400).json({ error: "Provide newProfileCadetNumber or idCardNumber to update." });
    }

    try {
      const out = runWithFileRollback(rollbackFiles, restoreStoredLocalMedia, () => {
        const sysStore = readCadetSystemStore();
        const centralStore = readCentralStore();
        const nowIso = new Date().toISOString();
        const actorUid = String(actor.uid || actor.id || "admin");
        const actorName = String(actor.name || actor.email || "Administrator");

        let cpIdx = userId
          ? sysStore.cadetProfiles.findIndex((c: any) => c.userId === userId || c.id === userId)
          : -1;
        let recIdx = centralRecordId
          ? centralStore.records.findIndex((r) => r.internalRecordId === centralRecordId)
          : -1;
        if (recIdx < 0 && cpIdx >= 0 && sysStore.cadetProfiles[cpIdx]?.centralRecordId) {
          recIdx = centralStore.records.findIndex(
            (r) => r.internalRecordId === sysStore.cadetProfiles[cpIdx].centralRecordId
          );
        }
        if (recIdx < 0 && userId) {
          recIdx = centralStore.records.findIndex((r) => r.claimedByUserId === userId);
        }
        if (cpIdx < 0 && recIdx >= 0 && centralStore.records[recIdx].claimedByUserId) {
          cpIdx = sysStore.cadetProfiles.findIndex(
            (c: any) => c.userId === centralStore.records[recIdx].claimedByUserId
          );
        }

        if (cpIdx < 0 && recIdx < 0) {
          throw Object.assign(new Error("Target Cadet profile or historical record not found."), {
            statusCode: 404,
          });
        }

        const effectiveUid =
          (cpIdx >= 0 ? sysStore.cadetProfiles[cpIdx].userId : "") ||
          (recIdx >= 0 ? centralStore.records[recIdx].claimedByUserId || "" : "");
        const effectiveCentralId =
          (recIdx >= 0 ? centralStore.records[recIdx].internalRecordId : "") ||
          (cpIdx >= 0 ? sysStore.cadetProfiles[cpIdx].centralRecordId || "" : "");

        const excludeUsers = new Set<string>(effectiveUid ? [effectiveUid] : []);
        const excludeCentral = new Set<string>(effectiveCentralId ? [effectiveCentralId] : []);

        if (newProfileCadetNumber) {
          if (cpIdx < 0) {
            throw Object.assign(
              new Error(
                "No active Cadet Profile linked to this historical record. Link an account or use Restricted Historical Correction."
              ),
              { statusCode: 400 }
            );
          }
          const numConflict = findGlobalCadetNumberConflict({
            sysStore,
            centralStore,
            candidateNumber: newProfileCadetNumber,
            excludeUserIds: excludeUsers,
            excludeCentralRecordIds: excludeCentral,
          });
          if (numConflict) {
            throw Object.assign(new Error(numConflict), { statusCode: 409 });
          }
        }

        if (newIdCardNumber) {
          const idConflict = findGlobalIdCardConflict({
            sysStore,
            centralStore,
            candidateIdCard: newIdCardNumber,
            excludeUserIds: excludeUsers,
            excludeCentralRecordIds: excludeCentral,
          });
          if (idConflict) {
            throw Object.assign(new Error(idConflict), { statusCode: 409 });
          }
        }

        const prevProfile = cpIdx >= 0 ? sysStore.cadetProfiles[cpIdx] : null;
        const prevRec = recIdx >= 0 ? centralStore.records[recIdx] : null;
        const officialNo =
          prevProfile?.officialCadetNumber ||
          prevRec?.officialCadetNumber ||
          prevRec?.cadetNumber ||
          prevProfile?.cadetNumber ||
          "";
        const prevActiveNo =
          prevProfile?.currentProfileCadetNumber ||
          prevProfile?.cadetNumber ||
          prevRec?.linkedProfileCadetNumber ||
          prevRec?.cadetNumber ||
          "";
        const nextActiveNo = newProfileCadetNumber || prevActiveNo;
        const prevIdCard = prevProfile?.idCardNumber || prevRec?.idCardNumber || "";
        const nextIdCard = newIdCardNumber !== undefined ? newIdCardNumber : prevIdCard;

        let updatedProfile: any = prevProfile;
        if (cpIdx >= 0 && prevProfile) {
          updatedProfile = {
            ...prevProfile,
            officialCadetNumber: officialNo,
            previousProfileCadetNumber: newProfileCadetNumber
              ? prevActiveNo
              : prevProfile.previousProfileCadetNumber,
            currentProfileCadetNumber: nextActiveNo,
            cadetNumber: nextActiveNo,
            publicVerificationId: `BNCC-VRF-${nextActiveNo.replace(/[^A-Z0-9-]/gi, "").toUpperCase()}`,
            idCardNumber: nextIdCard,
            idCardUpdatedAt: newIdCardNumber !== undefined ? nowIso : prevProfile.idCardUpdatedAt,
            idCardUpdatedBy: newIdCardNumber !== undefined ? actorName : prevProfile.idCardUpdatedBy,
            cadetNumberChangeReason: newProfileCadetNumber ? reason : prevProfile.cadetNumberChangeReason,
            cadetNumberChangedBy: newProfileCadetNumber ? actorName : prevProfile.cadetNumberChangedBy,
            cadetNumberChangedAt: newProfileCadetNumber ? nowIso : prevProfile.cadetNumberChangedAt,
            updatedAt: nowIso,
          };
          sysStore.cadetProfiles[cpIdx] = updatedProfile;
        }

        if (effectiveUid) {
          const uIdx = sysStore.users.findIndex((u: any) => u.uid === effectiveUid);
          if (uIdx >= 0) {
            sysStore.users[uIdx] = {
              ...sysStore.users[uIdx],
              cadetNumber: nextActiveNo || sysStore.users[uIdx].cadetNumber,
              officialCadetNumber: officialNo || sysStore.users[uIdx].officialCadetNumber,
              currentProfileCadetNumber:
                nextActiveNo || sysStore.users[uIdx].currentProfileCadetNumber,
              idCardNumber: nextIdCard,
              updatedAt: nowIso,
            };
          }
        }

        if (recIdx >= 0 && prevRec) {
          centralStore.records[recIdx] = {
            ...prevRec,
            officialCadetNumber: officialNo || prevRec.cadetNumber,
            linkedProfileCadetNumber: newProfileCadetNumber
              ? newProfileCadetNumber
              : prevRec.linkedProfileCadetNumber,
            idCardNumber: nextIdCard,
            idCardUpdatedAt: newIdCardNumber !== undefined ? nowIso : prevRec.idCardUpdatedAt,
            idCardUpdatedBy: newIdCardNumber !== undefined ? actorName : prevRec.idCardUpdatedBy,
            updatedAt: nowIso,
          };
          centralStore.history.unshift({
            id: `hist_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
            cadetRecordId: prevRec.internalRecordId,
            cadetNumber: officialNo || prevRec.cadetNumber,
            action: newProfileCadetNumber ? "CADET_NUMBER_CHANGED" : "ID_CARD_UPDATED",
            actorUid,
            actorName,
            source: "admin_identity_correction",
            details: `Identity correction: Profile No. ${prevActiveNo} -> ${nextActiveNo}; ID Card ${prevIdCard || "None"} -> ${nextIdCard || "None"}. Reason: ${reason}`,
            timestamp: nowIso,
          });
        }

        if (effectiveUid) {
          centralStore.profileLinks = centralStore.profileLinks.map((l) =>
            l.status === "ACTIVE" && l.userId === effectiveUid
              ? {
                  ...l,
                  cadetNumber: nextActiveNo || l.cadetNumber,
                  officialCadetNumber: l.officialCadetNumber || officialNo,
                }
              : l
          );
        }

        const historyEntry: CadetNumberHistoryEntry = {
          id: `cnh_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
          userId: effectiveUid || effectiveCentralId,
          permanentUserId:
            prevProfile?.permanentUserId ||
            prevRec?.claimedByPermanentUserId ||
            (effectiveUid ? makePermanentUserId(effectiveUid) : "CENTRAL-ARCHIVE"),
          centralRecordId: effectiveCentralId || undefined,
          officialCadetNumber: officialNo || nextActiveNo,
          previousProfileCadetNumber: prevActiveNo || officialNo,
          newProfileCadetNumber: nextActiveNo || officialNo,
          previousIdCardNumber: prevIdCard || undefined,
          newIdCardNumber: nextIdCard || undefined,
          actionType:
            newProfileCadetNumber && newIdCardNumber === undefined
              ? "PROFILE_NUMBER_UPDATE"
              : "ID_CARD_UPDATE",
          approvalStatus: "DIRECT",
          changeReason: reason,
          changedBy: actorName,
          changedByUid: actorUid,
          changedAt: nowIso,
        };
        if (!Array.isArray(sysStore.numberHistory)) sysStore.numberHistory = [];
        sysStore.numberHistory.unshift(historyEntry);

        if (effectiveUid) {
          sysStore.serviceRecords.unshift({
            id: `srv_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
            userId: effectiveUid,
            cadetProfileId: effectiveUid,
            eventType: newProfileCadetNumber ? "CADET_NUMBER_ASSIGNED" : "ID_CARD_UPDATED",
            title: newProfileCadetNumber
              ? `Profile Identity Updated: Cadet No. ${nextActiveNo}`
              : `ID Card Number Updated: ${nextIdCard || "Cleared"}`,
            description: `Official Historical No. (${officialNo}) preserved. ${newIdCardNumber !== undefined ? `ID Card: ${prevIdCard || "None"} -> ${nextIdCard || "None"}. ` : ""}Reason: ${reason}`,
            effectiveDate: nowIso.slice(0, 10),
            recordedByUid: actorUid,
            recordedByName: actorName,
            createdAt: nowIso,
          });
        }

        sysStore.auditLogs.unshift(
          makeCadetSystemAuditEntry({
            actor,
            action: "IDENTITY_CORRECTION_APPLIED",
            targetUserId: effectiveUid || undefined,
            targetCadetNumber: nextActiveNo || officialNo,
            details: `Updated Profile No. (${prevActiveNo} -> ${nextActiveNo}) / ID Card (${prevIdCard || "None"} -> ${nextIdCard || "None"}). Reason: ${reason}`,
          })
        );

        writeCentralStore(centralStore);
        writeCadetSystemStore(sysStore);

        return {
          result: {
            success: true,
            cadetProfile: updatedProfile,
            centralRecord: recIdx >= 0 ? centralStore.records[recIdx] : null,
            historyEntry,
            publicVerification: updatedProfile ? buildPublicCadetProjection(updatedProfile) : null,
          },
        };
      });

      return res.json(out);
    } catch (err: any) {
      return res.status(err?.statusCode || 500).json({
        error: err?.message || "Failed to update identity details.",
      });
    }
  });

  // Unlink incorrect account from historical record / profile
  app.post("/api/admin/identity-corrections/unlink", requireAuth(fullAdminRoles), (req, res) => {
    if (!verifySameOriginMutation(req)) {
      return res.status(403).json({ error: "Cross-origin request rejected" });
    }
    const actor = (req as any).serverUser;
    const centralRecordId = safeCleanText(req.body?.centralRecordId || "", 128).trim();
    const userId = safeCleanText(req.body?.userId || "", 128).trim();
    const reason = safeCleanText(req.body?.reason || "", 500).trim();
    if (!reason || reason.length < 3) {
      return res.status(400).json({ error: "Reason for unlinking is required." });
    }
    if (!centralRecordId && !userId) {
      return res.status(400).json({ error: "centralRecordId or userId is required." });
    }

    try {
      const out = runWithFileRollback(rollbackFiles, restoreStoredLocalMedia, () => {
        const sysStore = readCadetSystemStore();
        const centralStore = readCentralStore();
        const nowIso = new Date().toISOString();
        const actorUid = String(actor.uid || actor.id || "admin");
        const actorName = String(actor.name || actor.email || "Administrator");

        const recIdx = centralRecordId
          ? centralStore.records.findIndex((r) => r.internalRecordId === centralRecordId)
          : centralStore.records.findIndex((r) => r.claimedByUserId === userId);
        const rec = recIdx >= 0 ? centralStore.records[recIdx] : null;
        const targetUid = userId || rec?.claimedByUserId || "";

        if (!rec && !targetUid) {
          throw Object.assign(new Error("No linked account or historical record found."), {
            statusCode: 404,
          });
        }

        const prevProfile = targetUid
          ? sysStore.cadetProfiles.find((c: any) => c.userId === targetUid) || null
          : null;

        centralStore.profileLinks = centralStore.profileLinks.map((l) =>
          ((rec && l.cadetRecordId === rec.internalRecordId) || (targetUid && l.userId === targetUid)) &&
          l.status === "ACTIVE"
            ? {
                ...l,
                status: "REVOKED",
                unlinkedAt: nowIso,
                unlinkedBy: actorName,
                unlinkReason: reason,
              }
            : l
        );

        if (recIdx >= 0 && rec) {
          const origPhoto = rec.originalPhotoUrl || rec.profilePhotoUrl || "";
          centralStore.records[recIdx] = {
            ...rec,
            claimStatus: "UNCLAIMED",
            claimedByUserId: null,
            claimedByPermanentUserId: null,
            linkedCadetProfileId: null,
            linkedProfileCadetNumber: undefined,
            claimedAt: null,
            claimApprovedBy: null,
            claimApprovedByName: null,
            currentPhotoUrl: origPhoto || undefined,
            currentPhotoRef: rec.originalPhotoRef || undefined,
            photoVersion: 1,
            updatedAt: nowIso,
          };
          centralStore.history.unshift({
            id: `hist_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
            cadetRecordId: rec.internalRecordId,
            cadetNumber: rec.officialCadetNumber || rec.cadetNumber,
            action: "ACCOUNT_UNLINKED",
            actorUid,
            actorName,
            source: "admin_identity_correction",
            details: `Unlinked account ${targetUid} from historical record ${rec.officialCadetNumber || rec.cadetNumber}. Reason: ${reason}`,
            timestamp: nowIso,
          });
        }

        if (targetUid) {
          sysStore.cadetProfiles = sysStore.cadetProfiles.filter(
            (cp: any) =>
              !(
                cp.userId === targetUid &&
                (!rec || !cp.centralRecordId || cp.centralRecordId === rec.internalRecordId)
              )
          );
          const uIdx = sysStore.users.findIndex((u: any) => u.uid === targetUid);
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
              idCardNumber: "",
              updatedAt: nowIso,
            };
          }
          if (!Array.isArray(sysStore.numberHistory)) sysStore.numberHistory = [];
          sysStore.numberHistory.unshift({
            id: `cnh_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
            userId: targetUid,
            permanentUserId: prevProfile?.permanentUserId || makePermanentUserId(targetUid),
            centralRecordId: rec?.internalRecordId,
            officialCadetNumber:
              rec?.officialCadetNumber || rec?.cadetNumber || prevProfile?.officialCadetNumber || "",
            previousProfileCadetNumber:
              prevProfile?.currentProfileCadetNumber || prevProfile?.cadetNumber || "",
            newProfileCadetNumber: "UNLINKED",
            previousUserId: targetUid,
            actionType: "ACCOUNT_UNLINK",
            approvalStatus: "DIRECT",
            changeReason: reason,
            changedBy: actorName,
            changedByUid: actorUid,
            changedAt: nowIso,
          });
        }

        sysStore.auditLogs.unshift(
          makeCadetSystemAuditEntry({
            actor,
            action: "CADET_ACCOUNT_UNLINKED",
            targetUserId: targetUid || undefined,
            targetCadetNumber: rec?.officialCadetNumber || rec?.cadetNumber,
            details: `Unlinked user ${targetUid} via Identity Correction panel. Reason: ${reason}`,
          })
        );

        writeCentralStore(centralStore);
        writeCadetSystemStore(sysStore);
        return {
          result: {
            success: true,
            unlinkedUserId: targetUid,
            centralRecord: recIdx >= 0 ? centralStore.records[recIdx] : null,
          },
        };
      });

      return res.json(out);
    } catch (err: any) {
      return res.status(err?.statusCode || 500).json({ error: err?.message || "Unlink failed." });
    }
  });

  // Link unclaimed historical record to verified existing user
  app.post("/api/admin/identity-corrections/link", requireAuth(fullAdminRoles), (req, res) => {
    if (!verifySameOriginMutation(req)) {
      return res.status(403).json({ error: "Cross-origin request rejected" });
    }
    const actor = (req as any).serverUser;
    const centralRecordId = safeCleanText(req.body?.centralRecordId || "", 128).trim();
    const userId = safeCleanText(req.body?.userId || "", 128).trim();
    const idCardNumber = safeCleanText(req.body?.idCardNumber || "", 64).trim();
    const reason = safeCleanText(req.body?.reason || "", 500).trim();
    const userSnapshot = req.body?.userSnapshot || null;

    if (!centralRecordId || !userId || reason.length < 3) {
      return res.status(400).json({
        error: "centralRecordId, userId, and link reason are required.",
      });
    }

    try {
      const out = runWithFileRollback(rollbackFiles, restoreStoredLocalMedia, () => {
        const sysStore = readCadetSystemStore();
        const centralStore = readCentralStore();
        const nowIso = new Date().toISOString();
        const actorUid = String(actor.uid || actor.id || "admin");
        const actorName = String(actor.name || actor.email || "Administrator");

        const recIdx = centralStore.records.findIndex(
          (r) => r.internalRecordId === centralRecordId
        );
        if (recIdx < 0) {
          throw Object.assign(new Error("Central historical record not found."), { statusCode: 404 });
        }
        const record = centralStore.records[recIdx];
        if (record.claimStatus === "CLAIMED" && record.claimedByUserId && record.claimedByUserId !== userId) {
          throw Object.assign(
            new Error(
              `Record ${record.cadetNumber} is already claimed by ${record.claimedByUserId}. Unlink or submit a Reassignment Request.`
            ),
            { statusCode: 409 }
          );
        }

        const existingOtherProfile = sysStore.cadetProfiles.find(
          (c: any) => c.userId === userId && c.centralRecordId && c.centralRecordId !== centralRecordId
        );
        if (existingOtherProfile) {
          throw Object.assign(
            new Error(
              `User ${userId} is already linked to Cadet Profile ${existingOtherProfile.cadetNumber}. Unlink that profile first.`
            ),
            { statusCode: 409 }
          );
        }

        const uIdx = sysStore.users.findIndex((u: any) => u.uid === userId);
        const existingUser = uIdx >= 0 ? sysStore.users[uIdx] : userSnapshot;
        if (!existingUser) {
          throw Object.assign(new Error(`Verified target user "${userId}" not found in portal registry.`), {
            statusCode: 404,
          });
        }
        if (existingUser.accountStatus === "Suspended" || existingUser.isActive === false) {
          throw Object.assign(new Error("Cannot link historical record to a suspended user account."), {
            statusCode: 400,
          });
        }

        if (idCardNumber) {
          const idConflict = findGlobalIdCardConflict({
            sysStore,
            centralStore,
            candidateIdCard: idCardNumber,
            excludeUserIds: new Set([userId]),
            excludeCentralRecordIds: new Set([centralRecordId]),
          });
          if (idConflict) throw Object.assign(new Error(idConflict), { statusCode: 409 });
        }

        const permId = existingUser.permanentUserId || makePermanentUserId(userId);
        const officialNo = record.officialCadetNumber || record.cadetNumber;
        const activeNo = record.linkedProfileCadetNumber || officialNo;
        const origPhoto = record.originalPhotoUrl || record.profilePhotoUrl || "";
        const existingPersonalIdx = sysStore.userProfiles.findIndex((p: any) => p.uid === userId);
        const existingPersonal = existingPersonalIdx >= 0 ? sysStore.userProfiles[existingPersonalIdx] : null;
        const activePhoto = origPhoto || existingUser.photoURL || existingPersonal?.photoURL || "";
        const effectiveIdCard = idCardNumber || record.idCardNumber || "";

        centralStore.records[recIdx] = {
          ...record,
          officialCadetNumber: officialNo,
          linkedProfileCadetNumber: activeNo,
          idCardNumber: effectiveIdCard || undefined,
          claimStatus: "CLAIMED",
          claimedByUserId: userId,
          claimedByPermanentUserId: permId,
          linkedCadetProfileId: userId,
          claimedAt: nowIso,
          claimApprovedBy: actorUid,
          claimApprovedByName: actorName,
          originalPhotoUrl: origPhoto || undefined,
          originalPhotoRef: record.originalPhotoRef || (origPhoto ? "historical_import_url" : undefined),
          currentPhotoUrl: activePhoto || undefined,
          currentPhotoRef: origPhoto ? "historical_import_url" : undefined,
          photoVersion: record.photoVersion || 1,
          photoApprovalStatus: activePhoto ? "APPROVED" : undefined,
          updatedAt: nowIso,
        };

        if (origPhoto && !centralStore.photoHistory.some((p) => p.cadetRecordId === centralRecordId && p.photoType === "ORIGINAL")) {
          centralStore.photoHistory.unshift({
            id: `pht_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
            cadetRecordId: centralRecordId,
            cadetNumber: officialNo,
            userId,
            previousPhotoUrl: "",
            previousPhotoRef: "",
            photoUrl: origPhoto,
            storageReference: record.originalPhotoRef || origPhoto,
            photoType: "ORIGINAL",
            uploadedAt: record.importedAt || nowIso,
            uploadedBy: actorUid,
            uploadedByName: actorName,
            fileName: "historical_archive_photo.jpg",
            fileSize: 0,
            imageType: "image/jpeg",
            approvalStatus: "APPROVED",
            versionNumber: 1,
          });
        }

        const profileLink = {
          id: `LNK-${userId}-${centralRecordId}`,
          userId,
          permanentUserId: permId,
          cadetRecordId: centralRecordId,
          cadetProfileId: userId,
          cadetNumber: activeNo,
          officialCadetNumber: officialNo,
          linkedAt: nowIso,
          linkedBy: actorUid,
          linkedByName: actorName,
          status: "ACTIVE" as const,
        };
        const exLnk = centralStore.profileLinks.findIndex((l) => l.userId === userId && l.cadetRecordId === centralRecordId);
        if (exLnk >= 0) centralStore.profileLinks[exLnk] = profileLink;
        else centralStore.profileLinks.unshift(profileLink);

        const mappedStatus = record.isFormerCadet ? "Ex-Cadet" : "Active Cadet";
        const cleanWing = /navy/i.test(record.wing) ? "Navy" : /air/i.test(record.wing) ? "Air" : "Army";
        const newProfile = {
          id: userId,
          userId,
          permanentUserId: permId,
          centralRecordId,
          cadetNumber: activeNo,
          officialCadetNumber: officialNo,
          currentProfileCadetNumber: activeNo,
          idCardNumber: effectiveIdCard,
          publicVerificationId: `BNCC-VRF-${activeNo.replace(/[^A-Z0-9-]/gi, "").toUpperCase()}`,
          fullNameEnglish: record.fullName,
          fullNameBangla: record.banglaName || "",
          photoUrl: activePhoto,
          originalPhotoUrl: origPhoto,
          currentPhotoUrl: activePhoto,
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
          cadetStatus: mappedStatus,
          verificationStatus: "Verified",
          approvedByUid: actorUid,
          approvedByName: actorName,
          approvedAt: nowIso,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        const exCpIdx = sysStore.cadetProfiles.findIndex((c: any) => c.userId === userId);
        if (exCpIdx >= 0) sysStore.cadetProfiles[exCpIdx] = newProfile;
        else sysStore.cadetProfiles.unshift(newProfile);

        const prevRole = existingUser.role;
        const preserveStaff = ["super_admin", "admin", "moderator", "sub_admin"].includes(prevRole);
        const updatedUser = {
          ...existingUser,
          uid: userId,
          permanentUserId: permId,
          displayName: record.fullName || existingUser.displayName,
          photoURL: activePhoto || existingUser.photoURL || "",
          role: preserveStaff ? prevRole : "cadet",
          accountStatus: existingUser.accountStatus || "Active",
          isActive: true,
          cadetStatus: mappedStatus,
          cadetProfileId: userId,
          cadetNumber: activeNo,
          officialCadetNumber: officialNo,
          currentProfileCadetNumber: activeNo,
          idCardNumber: effectiveIdCard,
          updatedAt: nowIso,
        };
        if (uIdx >= 0) sysStore.users[uIdx] = updatedUser;
        else sysStore.users.unshift(updatedUser);

        const updatedPersonal = {
          ...(existingPersonal || {}),
          uid: userId,
          permanentUserId: permId,
          fullNameEnglish: record.fullName || existingPersonal?.fullNameEnglish || updatedUser.displayName,
          fullNameBangla: record.banglaName || existingPersonal?.fullNameBangla || "",
          dob: record.dateOfBirth || existingPersonal?.dob || "",
          gender: record.gender || existingPersonal?.gender || "",
          bloodGroup: record.bloodGroup || existingPersonal?.bloodGroup || "",
          phone: record.mobileNumber || existingPersonal?.phone || "",
          email: updatedUser.email || existingPersonal?.email || "",
          emergencyContactPhone: record.guardianContact || existingPersonal?.emergencyContactPhone || "",
          presentAddress: record.fullAddress || existingPersonal?.presentAddress || "",
          institution: record.institution || existingPersonal?.institution || "Cox's Bazar City College",
          photoURL: activePhoto || existingPersonal?.photoURL || "",
          updatedAt: nowIso,
        };
        if (existingPersonalIdx >= 0) sysStore.userProfiles[existingPersonalIdx] = updatedPersonal;
        else sysStore.userProfiles.unshift(updatedPersonal);

        if (!Array.isArray(sysStore.numberHistory)) sysStore.numberHistory = [];
        sysStore.numberHistory.unshift({
          id: `cnh_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
          userId,
          permanentUserId: permId,
          centralRecordId,
          officialCadetNumber: officialNo,
          previousProfileCadetNumber: "UNLINKED",
          newProfileCadetNumber: activeNo,
          newIdCardNumber: effectiveIdCard || undefined,
          newUserId: userId,
          actionType: "ACCOUNT_LINK",
          approvalStatus: "DIRECT",
          changeReason: reason,
          changedBy: actorName,
          changedByUid: actorUid,
          changedAt: nowIso,
        });

        centralStore.history.unshift({
          id: `hist_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
          cadetRecordId: centralRecordId,
          cadetNumber: officialNo,
          action: "ACCOUNT_LINKED",
          actorUid,
          actorName,
          source: "admin_identity_correction",
          details: `Linked historical record ${officialNo} to verified user ${userId}. Reason: ${reason}`,
          timestamp: nowIso,
        });

        sysStore.auditLogs.unshift(
          makeCadetSystemAuditEntry({
            actor,
            action: "CADET_ACCOUNT_LINKED",
            targetUserId: userId,
            targetCadetNumber: activeNo,
            details: `Linked historical record ${officialNo} to user ${userId}. Reason: ${reason}`,
          })
        );

        writeCentralStore(centralStore);
        writeCadetSystemStore(sysStore);

        return {
          result: {
            success: true,
            centralRecord: centralStore.records[recIdx],
            cadetProfile: newProfile,
            user: updatedUser,
            userProfile: updatedPersonal,
            publicVerification: buildPublicCadetProjection(newProfile),
          },
        };
      });

      return res.json(out);
    } catch (err: any) {
      return res.status(err?.statusCode || 500).json({ error: err?.message || "Link failed." });
    }
  });

  // High-Risk Reassignment (User A -> User B) or Restricted Historical Number Correction -> Dual-Admin Queue
  app.post("/api/admin/identity-corrections/reassign", requireAuth(fullAdminRoles), (req, res) => {
    if (!verifySameOriginMutation(req)) {
      return res.status(403).json({ error: "Cross-origin request rejected" });
    }
    const actor = (req as any).serverUser;
    const requestType =
      req.body?.requestType === "HISTORICAL_NUMBER_EDIT"
        ? "HISTORICAL_NUMBER_EDIT"
        : "REASSIGN_NUMBER";
    const centralRecordId = safeCleanText(req.body?.centralRecordId || "", 128).trim();
    const previousUserId = safeCleanText(req.body?.previousUserId || "", 128).trim();
    const newUserId = safeCleanText(req.body?.newUserId || "", 128).trim();
    const newCadetNumber = safeCleanText(req.body?.newCadetNumber || "", 64).trim();
    const newIdCardNumber = safeCleanText(req.body?.newIdCardNumber || "", 64).trim();
    const reason = safeCleanText(req.body?.reason || "", 500).trim();
    const evidenceRef = safeCleanText(req.body?.evidenceRef || "", 300).trim();

    if (!reason || reason.length < 4) {
      return res.status(400).json({ error: "Detailed reason is required for high-risk correction." });
    }
    if (requestType === "HISTORICAL_NUMBER_EDIT") {
      if (!centralRecordId || !newCadetNumber || !evidenceRef) {
        return res.status(400).json({
          error:
            "Historical record correction requires centralRecordId, newCadetNumber, and supporting evidenceRef.",
        });
      }
    } else {
      if (!previousUserId || !newUserId || previousUserId === newUserId) {
        return res.status(400).json({
          error: "Distinct source (previousUserId) and target (newUserId) verified users are required.",
        });
      }
    }

    const sysStore = readCadetSystemStore();
    const centralStore = readCentralStore();

    let rec: CentralCadetRecord | null = centralRecordId
      ? centralStore.records.find((r) => r.internalRecordId === centralRecordId) || null
      : null;
    const prevProfile = previousUserId
      ? sysStore.cadetProfiles.find((c: any) => c.userId === previousUserId) || null
      : null;
    if (!rec && prevProfile?.centralRecordId) {
      rec = centralStore.records.find((r) => r.internalRecordId === prevProfile.centralRecordId) || null;
    }
    if (!rec && previousUserId) {
      rec = centralStore.records.find((r) => r.claimedByUserId === previousUserId) || null;
    }

    if (requestType === "HISTORICAL_NUMBER_EDIT" && !rec) {
      return res.status(404).json({ error: "Historical Central record not found." });
    }
    if (requestType === "REASSIGN_NUMBER" && !prevProfile && !rec) {
      return res.status(404).json({ error: "Source User A has no Cadet assignment to reassign." });
    }

    const conflictFlags: string[] = [];
    const excludeUsers = new Set<string>([previousUserId, newUserId].filter(Boolean));
    const excludeCentral = new Set<string>(rec ? [rec.internalRecordId] : []);

    const effectiveNewNo =
      newCadetNumber ||
      prevProfile?.currentProfileCadetNumber ||
      prevProfile?.cadetNumber ||
      rec?.officialCadetNumber ||
      rec?.cadetNumber ||
      "";
    const effectivePrevNo =
      prevProfile?.currentProfileCadetNumber ||
      prevProfile?.cadetNumber ||
      rec?.officialCadetNumber ||
      rec?.cadetNumber ||
      "";

    if (requestType === "REASSIGN_NUMBER") {
      const targetUser =
        (sysStore.users || []).find((u: any) => u.uid === newUserId) || req.body?.newUserSnapshot;
      if (!targetUser) {
        return res.status(404).json({ error: `Verified recipient user "${newUserId}" not found.` });
      }
      if (targetUser.accountStatus === "Suspended" || targetUser.isActive === false) {
        return res.status(400).json({ error: "Recipient user account is suspended." });
      }
      const existingBProfile = sysStore.cadetProfiles.find(
        (c: any) => c.userId === newUserId && (!rec || c.centralRecordId !== rec.internalRecordId)
      );
      if (existingBProfile) {
        conflictFlags.push(`RECIPIENT_HAS_PROFILE_${existingBProfile.cadetNumber}`);
      }
    }

    const numConflict = findGlobalCadetNumberConflict({
      sysStore,
      centralStore,
      candidateNumber: effectiveNewNo,
      excludeUserIds: excludeUsers,
      excludeCentralRecordIds: excludeCentral,
    });
    if (numConflict) {
      return res.status(409).json({ error: numConflict });
    }

    if (newIdCardNumber) {
      const idConflict = findGlobalIdCardConflict({
        sysStore,
        centralStore,
        candidateIdCard: newIdCardNumber,
        excludeUserIds: excludeUsers,
        excludeCentralRecordIds: excludeCentral,
      });
      if (idConflict) {
        return res.status(409).json({ error: idConflict });
      }
    }

    const nowIso = new Date().toISOString();
    const actorUid = String(actor.uid || actor.id || "admin");
    const actorName = String(actor.name || actor.email || "Administrator");
    const prevUser = (sysStore.users || []).find((u: any) => u.uid === previousUserId);
    const nextUser = (sysStore.users || []).find((u: any) => u.uid === newUserId);

    const requestItem: CadetIdentityCorrectionRequest = {
      id: `icr_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
      requestType,
      status: "PENDING_SECOND_APPROVAL",
      centralRecordId: rec?.internalRecordId || undefined,
      previousCadetNumber: effectivePrevNo,
      newCadetNumber: effectiveNewNo,
      previousIdCardNumber: prevProfile?.idCardNumber || rec?.idCardNumber || "",
      newIdCardNumber: newIdCardNumber || prevProfile?.idCardNumber || rec?.idCardNumber || "",
      previousUserId: previousUserId || undefined,
      previousUserName: prevProfile?.fullNameEnglish || prevUser?.displayName || rec?.fullName || "",
      newUserId: newUserId || undefined,
      newUserName: nextUser?.displayName || "",
      reason,
      evidenceRef: evidenceRef || undefined,
      conflictFlags,
      requestedByUid: actorUid,
      requestedByName: actorName,
      requestedByRole: String(actor.role || "admin"),
      requestedAt: nowIso,
    };

    if (!Array.isArray(sysStore.identityCorrectionRequests)) {
      sysStore.identityCorrectionRequests = [];
    }
    sysStore.identityCorrectionRequests.unshift(requestItem);

    if (rec) {
      centralStore.history.unshift({
        id: `hist_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
        cadetRecordId: rec.internalRecordId,
        cadetNumber: rec.officialCadetNumber || rec.cadetNumber,
        action: "IDENTITY_CORRECTION_REQUESTED",
        actorUid,
        actorName,
        source: "dual_admin_queue",
        details: `Requested ${requestType} (${effectivePrevNo} -> ${effectiveNewNo}). Awaiting second administrator approval.`,
        timestamp: nowIso,
      });
      writeCentralStore(centralStore);
    }

    sysStore.auditLogs.unshift(
      makeCadetSystemAuditEntry({
        actor,
        action: "IDENTITY_CORRECTION_REQUESTED",
        targetUserId: newUserId || previousUserId || undefined,
        targetCadetNumber: effectiveNewNo,
        details: `Submitted ${requestType} request ${requestItem.id} awaiting second admin approval. Reason: ${reason}`,
      })
    );
    writeCadetSystemStore(sysStore);

    return res.status(201).json({
      success: true,
      request: requestItem,
      message: "High-risk identity correction queued for independent second-administrator approval.",
    });
  });

  // Review / Dual-Admin Approval Endpoint
  app.post(
    "/api/admin/identity-corrections/requests/:requestId/review",
    requireAuth(fullAdminRoles),
    (req, res) => {
      if (!verifySameOriginMutation(req)) {
        return res.status(403).json({ error: "Cross-origin request rejected" });
      }
      const actor = (req as any).serverUser;
      const requestId = safeCleanText(req.params.requestId, 128);
      const decision = req.body?.decision === "reject" ? "reject" : "approve";
      const reviewNote = safeCleanText(req.body?.reviewNote || "", 400).trim();
      const actorUid = String(actor.uid || actor.id || "admin");
      const actorName = String(actor.name || actor.email || "Administrator");

      try {
        const out = runWithFileRollback<{
          success: boolean;
          request: CadetIdentityCorrectionRequest;
          centralRecord?: CentralCadetRecord | null;
          cadetProfile?: any;
        }>(rollbackFiles, restoreStoredLocalMedia, () => {
          const sysStore = readCadetSystemStore();
          const centralStore = readCentralStore();
          const reqs: CadetIdentityCorrectionRequest[] = sysStore.identityCorrectionRequests || [];
          const idx = reqs.findIndex((r) => r.id === requestId);
          if (idx < 0) {
            throw Object.assign(new Error("Identity correction request not found."), {
              statusCode: 404,
            });
          }
          const reqItem = reqs[idx];
          if (reqItem.status !== "PENDING_SECOND_APPROVAL") {
            throw Object.assign(
              new Error(`Request has already been ${reqItem.status.toLowerCase()}.`),
              { statusCode: 400 }
            );
          }

          // Enforce Dual-Admin Separation: requesting admin cannot approve/finalize their own request
          if (decision === "approve" && reqItem.requestedByUid === actorUid) {
            throw Object.assign(
              new Error(
                "Dual-admin approval required: the administrator who submitted this high-risk correction cannot approve it."
              ),
              { statusCode: 403 }
            );
          }

          const nowIso = new Date().toISOString();

          if (decision === "reject") {
            reqs[idx] = {
              ...reqItem,
              status: "REJECTED",
              reviewedByUid: actorUid,
              reviewedByName: actorName,
              reviewedAt: nowIso,
              reviewNote: reviewNote || "Rejected during second-administrator review.",
            };
            sysStore.identityCorrectionRequests = reqs;
            if (reqItem.centralRecordId) {
              centralStore.history.unshift({
                id: `hist_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
                cadetRecordId: reqItem.centralRecordId,
                cadetNumber: reqItem.previousCadetNumber,
                action: "IDENTITY_CORRECTION_REJECTED",
                actorUid,
                actorName,
                source: "dual_admin_review",
                details: `Rejected ${reqItem.requestType} (${reqItem.id}): ${reviewNote || "No note"}`,
                timestamp: nowIso,
              });
              writeCentralStore(centralStore);
            }
            writeCadetSystemStore(sysStore);
            return { result: { success: true, request: reqs[idx] } };
          }

          // APPROVE PATH
          const excludeUsers = new Set<string>(
            [reqItem.previousUserId || "", reqItem.newUserId || ""].filter(Boolean)
          );
          const excludeCentral = new Set<string>(
            reqItem.centralRecordId ? [reqItem.centralRecordId] : []
          );

          const conflict = findGlobalCadetNumberConflict({
            sysStore,
            centralStore,
            candidateNumber: reqItem.newCadetNumber,
            excludeUserIds: excludeUsers,
            excludeCentralRecordIds: excludeCentral,
          });
          if (conflict) {
            throw Object.assign(new Error(conflict), { statusCode: 409 });
          }

          if (reqItem.newIdCardNumber) {
            const idConf = findGlobalIdCardConflict({
              sysStore,
              centralStore,
              candidateIdCard: reqItem.newIdCardNumber,
              excludeUserIds: excludeUsers,
              excludeCentralRecordIds: excludeCentral,
            });
            if (idConf) throw Object.assign(new Error(idConf), { statusCode: 409 });
          }

          if (reqItem.requestType === "HISTORICAL_NUMBER_EDIT") {
            const recIdx = centralStore.records.findIndex(
              (r) => r.internalRecordId === reqItem.centralRecordId
            );
            if (recIdx < 0) {
              throw Object.assign(new Error("Target historical Central record no longer exists."), {
                statusCode: 404,
              });
            }
            const rec = centralStore.records[recIdx];
            const prevOfficial = rec.officialCadetNumber || rec.cadetNumber;
            const nextNo = reqItem.newCadetNumber;

            centralStore.records[recIdx] = {
              ...rec,
              cadetNumber: nextNo,
              officialCadetNumber: nextNo,
              linkedProfileCadetNumber:
                rec.linkedProfileCadetNumber === prevOfficial || !rec.linkedProfileCadetNumber
                  ? nextNo
                  : rec.linkedProfileCadetNumber,
              idCardNumber: reqItem.newIdCardNumber || rec.idCardNumber,
              updatedAt: nowIso,
            };

            if (rec.claimedByUserId) {
              const cpIdx = sysStore.cadetProfiles.findIndex(
                (c: any) => c.userId === rec.claimedByUserId
              );
              if (cpIdx >= 0) {
                const cp = sysStore.cadetProfiles[cpIdx];
                const nextCurrent =
                  cp.currentProfileCadetNumber === prevOfficial ? nextNo : cp.currentProfileCadetNumber;
                sysStore.cadetProfiles[cpIdx] = {
                  ...cp,
                  officialCadetNumber: nextNo,
                  currentProfileCadetNumber: nextCurrent,
                  cadetNumber: nextCurrent,
                  publicVerificationId: `BNCC-VRF-${nextCurrent.replace(/[^A-Z0-9-]/gi, "").toUpperCase()}`,
                  updatedAt: nowIso,
                };
              }
              const uIdx = sysStore.users.findIndex((u: any) => u.uid === rec.claimedByUserId);
              if (uIdx >= 0) {
                sysStore.users[uIdx] = {
                  ...sysStore.users[uIdx],
                  officialCadetNumber: nextNo,
                  updatedAt: nowIso,
                };
              }
            }

            centralStore.profileLinks = centralStore.profileLinks.map((l) =>
              l.cadetRecordId === rec.internalRecordId && l.status === "ACTIVE"
                ? { ...l, officialCadetNumber: nextNo }
                : l
            );

            centralStore.history.unshift({
              id: `hist_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
              cadetRecordId: rec.internalRecordId,
              cadetNumber: nextNo,
              action: "HISTORICAL_NUMBER_CORRECTED",
              actorUid,
              actorName,
              source: "dual_admin_approval",
              details: `Dual-admin approved Official Historical Cadet Number correction ${prevOfficial} -> ${nextNo} (Evidence: ${reqItem.evidenceRef || "N/A"}). Requested by ${reqItem.requestedByName}, Approved by ${actorName}.`,
              changedFields: {
                officialCadetNumber: { before: prevOfficial, after: nextNo },
              },
              timestamp: nowIso,
            });

            if (!Array.isArray(sysStore.numberHistory)) sysStore.numberHistory = [];
            sysStore.numberHistory.unshift({
              id: `cnh_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
              userId: rec.claimedByUserId || rec.internalRecordId,
              permanentUserId: rec.claimedByPermanentUserId || "CENTRAL-ARCHIVE",
              centralRecordId: rec.internalRecordId,
              officialCadetNumber: nextNo,
              previousProfileCadetNumber: prevOfficial,
              newProfileCadetNumber: nextNo,
              actionType: "HISTORICAL_NUMBER_CORRECTION",
              evidenceRef: reqItem.evidenceRef,
              approvalStatus: "APPROVED",
              approvedBy: actorName,
              approvedByUid: actorUid,
              approvedAt: nowIso,
              changeReason: reqItem.reason,
              changedBy: reqItem.requestedByName,
              changedByUid: reqItem.requestedByUid,
              changedAt: nowIso,
            });
          } else {
            // REASSIGN_NUMBER: Transfer assignment/number from previousUserId (A) to verified newUserId (B)
            const prevUid = reqItem.previousUserId!;
            const nextUid = reqItem.newUserId!;
            const nextNo = reqItem.newCadetNumber;
            const nextIdCard = reqItem.newIdCardNumber || "";

            const prevCp = sysStore.cadetProfiles.find((c: any) => c.userId === prevUid) || null;
            const recIdx = reqItem.centralRecordId
              ? centralStore.records.findIndex((r) => r.internalRecordId === reqItem.centralRecordId)
              : centralStore.records.findIndex((r) => r.claimedByUserId === prevUid);
            const rec = recIdx >= 0 ? centralStore.records[recIdx] : null;
            const nextUIdx = sysStore.users.findIndex((u: any) => u.uid === nextUid);
            const nextUser = nextUIdx >= 0 ? sysStore.users[nextUIdx] : null;
            if (!nextUser) {
              throw Object.assign(new Error("Recipient user no longer exists."), { statusCode: 404 });
            }

            // 1. Detach User A cleanly
            sysStore.cadetProfiles = sysStore.cadetProfiles.filter((c: any) => c.userId !== prevUid);
            const prevUIdx = sysStore.users.findIndex((u: any) => u.uid === prevUid);
            if (prevUIdx >= 0) {
              const prevRole = sysStore.users[prevUIdx].role;
              const preserveStaff = ["super_admin", "admin", "moderator", "sub_admin"].includes(
                prevRole
              );
              sysStore.users[prevUIdx] = {
                ...sysStore.users[prevUIdx],
                role: preserveStaff ? prevRole : "user",
                cadetStatus: "Standard User",
                cadetProfileId: "",
                cadetNumber: "",
                officialCadetNumber: "",
                currentProfileCadetNumber: "",
                idCardNumber: "",
                updatedAt: nowIso,
              };
            }
            centralStore.profileLinks = centralStore.profileLinks.map((l) =>
              l.userId === prevUid && l.status === "ACTIVE"
                ? {
                    ...l,
                    status: "REVOKED",
                    unlinkedAt: nowIso,
                    unlinkedBy: actorName,
                    unlinkReason: `Reassigned to ${nextUid}: ${reqItem.reason}`,
                  }
                : l
            );

            // 2. Bind verified User B
            const permB = nextUser.permanentUserId || makePermanentUserId(nextUid);
            const officialNo = rec?.officialCadetNumber || rec?.cadetNumber || nextNo;
            const origPhoto = rec?.originalPhotoUrl || rec?.profilePhotoUrl || "";
            const nextPersonalIdx = sysStore.userProfiles.findIndex((p: any) => p.uid === nextUid);
            const nextPersonal = nextPersonalIdx >= 0 ? sysStore.userProfiles[nextPersonalIdx] : null;
            const activePhoto =
              origPhoto || nextUser.photoURL || nextPersonal?.photoURL || "";
            const mappedStatus = rec?.isFormerCadet
              ? "Ex-Cadet"
              : prevCp?.cadetStatus || "Active Cadet";

            if (recIdx >= 0 && rec) {
              centralStore.records[recIdx] = {
                ...rec,
                claimStatus: "CLAIMED",
                claimedByUserId: nextUid,
                claimedByPermanentUserId: permB,
                linkedCadetProfileId: nextUid,
                linkedProfileCadetNumber: nextNo,
                idCardNumber: nextIdCard || rec.idCardNumber,
                claimedAt: nowIso,
                claimApprovedBy: actorUid,
                claimApprovedByName: actorName,
                originalPhotoUrl: origPhoto || undefined,
                currentPhotoUrl: activePhoto || undefined,
                updatedAt: nowIso,
              };
              centralStore.profileLinks.unshift({
                id: `LNK-${nextUid}-${rec.internalRecordId}`,
                userId: nextUid,
                permanentUserId: permB,
                cadetRecordId: rec.internalRecordId,
                cadetProfileId: nextUid,
                cadetNumber: nextNo,
                officialCadetNumber: officialNo,
                linkedAt: nowIso,
                linkedBy: actorUid,
                linkedByName: actorName,
                status: "ACTIVE",
              });
              centralStore.history.unshift({
                id: `hist_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
                cadetRecordId: rec.internalRecordId,
                cadetNumber: officialNo,
                action: "CADET_NUMBER_REASSIGNED",
                actorUid,
                actorName,
                source: "dual_admin_approval",
                details: `Dual-admin reassigned Cadet No. ${nextNo} from ${prevUid} to verified ${nextUid}. Reason: ${reqItem.reason}`,
                timestamp: nowIso,
              });
            }

            const targetProfile = {
              id: nextUid,
              userId: nextUid,
              permanentUserId: permB,
              centralRecordId: rec?.internalRecordId || undefined,
              cadetNumber: nextNo,
              officialCadetNumber: officialNo,
              previousProfileCadetNumber: reqItem.previousCadetNumber,
              currentProfileCadetNumber: nextNo,
              idCardNumber: nextIdCard,
              publicVerificationId: `BNCC-VRF-${nextNo.replace(/[^A-Z0-9-]/gi, "").toUpperCase()}`,
              fullNameEnglish: rec?.fullName || nextUser.displayName || prevCp?.fullNameEnglish || "BNCC Cadet",
              fullNameBangla: rec?.banglaName || prevCp?.fullNameBangla || "",
              photoUrl: activePhoto,
              originalPhotoUrl: origPhoto,
              currentPhotoUrl: activePhoto,
              publicPhotoApproved: true,
              wing: prevCp?.wing || (/navy/i.test(rec?.wing || "") ? "Navy" : /air/i.test(rec?.wing || "") ? "Air" : "Army"),
              regiment: prevCp?.regiment || "Karnaphuli Regiment",
              battalion: prevCp?.battalion || "15 BNCC Battalion",
              company: prevCp?.company || "E Company",
              institution: rec?.institution || prevCp?.institution || "Cox's Bazar City College",
              platoon: prevCp?.platoon || "Cox's Bazar City College Mixed Platoon",
              joiningDate: rec?.batch || prevCp?.joiningDate || nowIso.slice(0, 10),
              currentRank: rec?.rank || prevCp?.currentRank || "Cadet",
              currentAppointment: rec?.platoonResponsibility || prevCp?.currentAppointment || "General Cadet",
              cadetStatus: mappedStatus,
              verificationStatus: "Verified",
              approvedByUid: actorUid,
              approvedByName: actorName,
              approvedAt: nowIso,
              createdAt: nowIso,
              updatedAt: nowIso,
            };
            const exBIdx = sysStore.cadetProfiles.findIndex((c: any) => c.userId === nextUid);
            if (exBIdx >= 0) sysStore.cadetProfiles[exBIdx] = targetProfile;
            else sysStore.cadetProfiles.unshift(targetProfile);

            const bRole = nextUser.role;
            const preserveBStaff = ["super_admin", "admin", "moderator", "sub_admin"].includes(bRole);
            sysStore.users[nextUIdx] = {
              ...nextUser,
              role: preserveBStaff ? bRole : "cadet",
              cadetStatus: mappedStatus,
              cadetProfileId: nextUid,
              cadetNumber: nextNo,
              officialCadetNumber: officialNo,
              currentProfileCadetNumber: nextNo,
              idCardNumber: nextIdCard,
              photoURL: activePhoto || nextUser.photoURL || "",
              updatedAt: nowIso,
            };

            if (!Array.isArray(sysStore.numberHistory)) sysStore.numberHistory = [];
            sysStore.numberHistory.unshift({
              id: `cnh_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
              userId: nextUid,
              permanentUserId: permB,
              centralRecordId: rec?.internalRecordId,
              officialCadetNumber: officialNo,
              previousProfileCadetNumber: reqItem.previousCadetNumber,
              newProfileCadetNumber: nextNo,
              previousIdCardNumber: reqItem.previousIdCardNumber,
              newIdCardNumber: nextIdCard || undefined,
              previousUserId: prevUid,
              newUserId: nextUid,
              actionType: "NUMBER_REASSIGNMENT",
              evidenceRef: reqItem.evidenceRef,
              approvalStatus: "APPROVED",
              approvedBy: actorName,
              approvedByUid: actorUid,
              approvedAt: nowIso,
              changeReason: reqItem.reason,
              changedBy: reqItem.requestedByName,
              changedByUid: reqItem.requestedByUid,
              changedAt: nowIso,
            });

            sysStore.serviceRecords.unshift({
              id: `srv_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
              userId: nextUid,
              cadetProfileId: nextUid,
              eventType: "CADET_NUMBER_REASSIGNED",
              title: `Cadet Number Reassigned: ${nextNo}`,
              description: `Dual-admin approved reassignment to ${nextUid}. Reason: ${reqItem.reason}`,
              effectiveDate: nowIso.slice(0, 10),
              recordedByUid: actorUid,
              recordedByName: actorName,
              createdAt: nowIso,
            });
          }

          reqs[idx] = {
            ...reqItem,
            status: "APPROVED",
            reviewedByUid: actorUid,
            reviewedByName: actorName,
            reviewedAt: nowIso,
            reviewNote: reviewNote || "Approved by independent second administrator.",
          };
          sysStore.identityCorrectionRequests = reqs;

          sysStore.auditLogs.unshift(
            makeCadetSystemAuditEntry({
              actor,
              action: "IDENTITY_CORRECTION_APPROVED",
              targetUserId: reqItem.newUserId || reqItem.previousUserId || undefined,
              targetCadetNumber: reqItem.newCadetNumber,
              details: `Dual-admin approved ${reqItem.requestType} (${reqItem.id}) requested by ${reqItem.requestedByName}.`,
            })
          );

          writeCentralStore(centralStore);
          writeCadetSystemStore(sysStore);

          return {
            result: {
              success: true,
              request: reqs[idx],
              centralRecord: reqItem.centralRecordId
                ? centralStore.records.find((r) => r.internalRecordId === reqItem.centralRecordId) ||
                  null
                : null,
              cadetProfile: reqItem.newUserId
                ? sysStore.cadetProfiles.find((c: any) => c.userId === reqItem.newUserId) || null
                : null,
            },
          };
        });

        return res.json(out);
      } catch (err: any) {
        return res.status(err?.statusCode || 500).json({
          error: err?.message || "Dual-admin review failed.",
        });
      }
    }
  );
}
