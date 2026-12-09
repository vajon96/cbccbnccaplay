import {
  auth,
  db,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  collection,
  query,
  where,
} from "../firebase";
import { apiFetch, isJsonResponse } from "../lib/api";
import { derivePermanentUserId, getServerAuthHeaders, getSession, setSession } from "../lib/auth";
import { lookupStaticPublicCadet } from "../data/publicCadetRegistry";
import { loadLocalCadetStore, verifyLocalCadet } from "./cadetLocalStore";
import { fetchSectorLogsFromBackend } from "./cadetSyncService";
import type {
  CadetNumberHistoryEntry,
  CadetPhotoHistoryEntry,
  CadetProfileLink,
  CentralCadetRecord,
} from "../types/centralCadet";
import {
  AdminAuditLogRecord,
  CadetAchievementRecord,
  CadetActivityRecord,
  CadetAttendanceRecord,
  CadetCertificateRecord,
  CadetDocumentRecord,
  CadetLifecycleStatus,
  CadetOrgConfig,
  CadetProfileRecord,
  CadetRankHistoryRecord,
  CadetServiceRecord,
  CadetTrainingRecord,
  DEFAULT_CADET_ORG_CONFIG,
  DynamicProfileBundle,
  PublicCadetVerificationRecord,
  UserAccountRecord,
  UserPersonalProfile,
} from "../types/cadetProfile";

function sanitizeDocKey(input: string): string {
  return String(input || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_.:-]/g, "-");
}

function makeId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function mergeArraysById<T extends { id: string }>(primary: T[], secondary: T[]): T[] {
  const map = new Map<string, T>();
  for (const item of secondary) {
    if (item?.id) map.set(item.id, item);
  }
  for (const item of primary) {
    if (item?.id) map.set(item.id, { ...(map.get(item.id) || {}), ...item });
  }
  return Array.from(map.values());
}

function hasLiveFirebaseUser(): boolean {
  return Boolean(auth.currentUser && !auth.currentUser.isAnonymous);
}

export async function getCadetOrgConfig(): Promise<CadetOrgConfig> {
  try {
    const res = await apiFetch("/api/cadet-system/org-config");
    if (res.ok && isJsonResponse(res)) {
      const data = await res.json();
      if (data?.config) return { ...DEFAULT_CADET_ORG_CONFIG, ...data.config };
    }
  } catch {
    // Fallback to Firestore
  }
  try {
    const snap = await getDoc(doc(db, "cadet_org_config", "global"));
    if (snap.exists()) {
      return { ...DEFAULT_CADET_ORG_CONFIG, ...(snap.data() as any) };
    }
  } catch {
    // Fallback to defaults
  }
  return DEFAULT_CADET_ORG_CONFIG;
}

export async function saveCadetOrgConfig(
  config: Omit<CadetOrgConfig, "id" | "updatedAt" | "updatedBy">
): Promise<CadetOrgConfig> {
  const session = getSession();
  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  let savedConfig: CadetOrgConfig = {
    id: "global",
    ...config,
    updatedAt: new Date().toISOString(),
    updatedBy: session?.name || session?.email || "Administrator",
  };

  const res = await apiFetch("/api/cadet-system/org-config", {
    method: "PUT",
    headers,
    credentials: "include",
    body: JSON.stringify(config),
  }).catch(() => null);

  if (res?.ok && isJsonResponse(res)) {
    const data = await res.json().catch(() => null);
    if (data?.config) savedConfig = data.config;
  }

  if (hasLiveFirebaseUser()) {
    await setDoc(doc(db, "cadet_org_config", "global"), savedConfig, { merge: true }).catch(() => {});
  }
  return savedConfig;
}

export async function listRegisteredUsersAndCadets(): Promise<{
  users: UserAccountRecord[];
  cadetProfiles: CadetProfileRecord[];
}> {
  const userMap = new Map<string, UserAccountRecord>();
  const cadetMap = new Map<string, CadetProfileRecord>();

  // 1. Express Server unified list
  try {
    const headers = await getServerAuthHeaders();
    const res = await apiFetch("/api/cadet-system/users", {
      headers,
      credentials: "include",
    });
    if (res.ok && isJsonResponse(res)) {
      const data = await res.json();
      (data?.users || []).forEach((u: any) => {
        if (u?.uid) userMap.set(u.uid, u);
      });
      (data?.cadetProfiles || []).forEach((c: any) => {
        if (c?.userId) cadetMap.set(c.userId, c);
      });
    }
  } catch {
    // Continue to Firestore
  }

  // 2. Firestore live users, cadet_profiles, and applicants
  if (hasLiveFirebaseUser()) {
    try {
      const [usersSnap, cadetsSnap, appsSnap] = await Promise.all([
        getDocs(collection(db, "users")).catch(() => null),
        getDocs(collection(db, "cadet_profiles")).catch(() => null),
        getDocs(collection(db, "applicants")).catch(() => null),
      ]);

      cadetsSnap?.docs.forEach((d) => {
        const c = { id: d.id, ...d.data() } as CadetProfileRecord;
        const uid = c.userId || d.id;
        cadetMap.set(uid, c);
      });

      usersSnap?.docs.forEach((d) => {
        const raw = d.data() as any;
        const uid = raw.uid || d.id;
        const linkedCadet = cadetMap.get(uid);
        const prev = userMap.get(uid);
        userMap.set(uid, {
          ...(prev || {}),
          uid,
          permanentUserId: raw.permanentUserId || prev?.permanentUserId || derivePermanentUserId(uid),
          email: raw.email || prev?.email || "",
          displayName: raw.displayName || prev?.displayName || "BNCC Member",
          photoURL: raw.photoURL || prev?.photoURL || "",
          phone: raw.phone || prev?.phone || "",
          role:
            linkedCadet?.cadetStatus === "Active Cadet"
              ? "cadet"
              : raw.role || prev?.role || "user",
          accountStatus: raw.accountStatus || prev?.accountStatus || "Active",
          isActive: raw.isActive ?? prev?.isActive ?? true,
          cadetStatus:
            linkedCadet?.cadetStatus ||
            raw.cadetStatus ||
            prev?.cadetStatus ||
            "Standard User",
          cadetProfileId: linkedCadet?.id || raw.cadetProfileId || prev?.cadetProfileId || "",
          cadetNumber: linkedCadet?.currentProfileCadetNumber || linkedCadet?.cadetNumber || raw.cadetNumber || prev?.cadetNumber || "",
          officialCadetNumber: linkedCadet?.officialCadetNumber || raw.officialCadetNumber || prev?.officialCadetNumber || "",
          currentProfileCadetNumber: linkedCadet?.currentProfileCadetNumber || linkedCadet?.cadetNumber || raw.currentProfileCadetNumber || prev?.currentProfileCadetNumber || "",
          applicantId: raw.applicantId || prev?.applicantId || "",
          registrationNumber: raw.registrationNumber || prev?.registrationNumber || "",
          profileUrl: raw.profileUrl || `/profile/${uid}`,
          provider: raw.provider || prev?.provider,
          emailVerified: Boolean(raw.emailVerified ?? prev?.emailVerified),
          lastLoginAt: raw.lastLoginAt || prev?.lastLoginAt,
        });
      });

      appsSnap?.docs.forEach((d) => {
        const a = d.data() as any;
        const uid =
          a.ownerUid && a.ownerUid !== "public_applicant" ? String(a.ownerUid) : d.id;
        const prev = userMap.get(uid);
        const linkedCadet = cadetMap.get(uid);
        userMap.set(uid, {
          ...(prev || {}),
          uid,
          permanentUserId: prev?.permanentUserId || derivePermanentUserId(uid),
          email: prev?.email || a.studentEmail || "",
          displayName:
            prev?.displayName || a.fullNameEnglish || a.fullNameBangla || "Applicant",
          photoURL: prev?.photoURL || a.photo || "",
          phone: prev?.phone || a.studentPhone || "",
          role:
            linkedCadet?.cadetStatus === "Active Cadet"
              ? "cadet"
              : prev?.role || a.role || "user",
          accountStatus: prev?.accountStatus || a.accountStatus || "Active",
          cadetStatus:
            linkedCadet?.cadetStatus ||
            prev?.cadetStatus ||
            (String(a.status || "").toLowerCase() === "approved"
              ? "Pending Cadet Verification"
              : "Applicant"),
          cadetProfileId: linkedCadet?.id || prev?.cadetProfileId || "",
          cadetNumber: linkedCadet?.cadetNumber || prev?.cadetNumber || "",
          applicantId: d.id,
          registrationNumber: a.registrationNumber || d.id,
          profileUrl: `/profile/${uid}`,
        });
      });
    } catch {
      // Return already collected results
    }
  }

  return {
    users: Array.from(userMap.values()),
    cadetProfiles: Array.from(cadetMap.values()),
  };
}

export async function getDynamicProfileBundle(userId: string): Promise<DynamicProfileBundle | null> {
  if (!userId) return null;

  let serverBundle: DynamicProfileBundle | null = null;
  try {
    const headers = await getServerAuthHeaders();
    const res = await apiFetch(`/api/cadet-system/profile/${encodeURIComponent(userId)}`, {
      headers,
      credentials: "include",
    });
    if (res.ok && isJsonResponse(res)) {
      const data = await res.json();
      if (data?.bundle) serverBundle = data.bundle as DynamicProfileBundle;
    }
  } catch {
    // Continue to Firestore
  }

  let fsUser: UserAccountRecord | null = null;
  let fsPersonal: UserPersonalProfile | null = null;
  let fsCadet: CadetProfileRecord | null = null;
  let fsHistoricalRecord: CentralCadetRecord | null = null;
  let fsProfileLink: CadetProfileLink | null = null;
  let fsPhotoHistory: CadetPhotoHistoryEntry[] = [];
  let fsNumberHistory: CadetNumberHistoryEntry[] = [];
  let fsService: CadetServiceRecord[] = [];
  let fsRank: CadetRankHistoryRecord[] = [];
  let fsTraining: CadetTrainingRecord[] = [];
  let fsAttendance: CadetAttendanceRecord[] = [];
  let fsCertificates: CadetCertificateRecord[] = [];
  let fsAchievements: CadetAchievementRecord[] = [];
  let fsDocuments: CadetDocumentRecord[] = [];
  let fsActivities: CadetActivityRecord[] = [];

  if (hasLiveFirebaseUser()) {
    try {
      const [
        userSnap,
        profSnap,
        cadetSnap,
        appSnap,
        centralRecSnap,
        linkSnap,
        photoHistSnap,
        numHistSnap,
        srvSnap,
        rnkSnap,
        trnSnap,
        attSnap,
        crtSnap,
        achSnap,
        docSnap,
        actSnap,
      ] = await Promise.all([
        getDoc(doc(db, "users", userId)).catch(() => null),
        getDoc(doc(db, "user_profiles", userId)).catch(() => null),
        getDoc(doc(db, "cadet_profiles", userId)).catch(() => null),
        getDocs(query(collection(db, "applicants"), where("ownerUid", "==", userId))).catch(() => null),
        getDocs(
          query(
            collection(db, "central_cadet_records"),
            where("claimedByUserId", "==", userId),
            where("claimStatus", "==", "CLAIMED")
          )
        ).catch(() => null),
        getDocs(query(collection(db, "cadet_profile_links"), where("userId", "==", userId))).catch(() => null),
        getDocs(query(collection(db, "cadet_photo_history"), where("userId", "==", userId))).catch(() => null),
        getDocs(query(collection(db, "cadet_profile_number_history"), where("userId", "==", userId))).catch(() => null),
        getDocs(query(collection(db, "cadet_service_records"), where("userId", "==", userId))).catch(() => null),
        getDocs(query(collection(db, "cadet_rank_history"), where("userId", "==", userId))).catch(() => null),
        getDocs(query(collection(db, "cadet_training_records"), where("userId", "==", userId))).catch(() => null),
        getDocs(query(collection(db, "cadet_attendance"), where("userId", "==", userId))).catch(() => null),
        getDocs(query(collection(db, "cadet_certificates"), where("userId", "==", userId))).catch(() => null),
        getDocs(query(collection(db, "cadet_achievements"), where("userId", "==", userId))).catch(() => null),
        getDocs(query(collection(db, "cadet_documents"), where("userId", "==", userId))).catch(() => null),
        getDocs(query(collection(db, "cadet_activities"), where("userId", "==", userId))).catch(() => null),
      ]);

      const appData = appSnap && !appSnap.empty ? { id: appSnap.docs[0].id, ...appSnap.docs[0].data() as any } : null;

      if (centralRecSnap && !centralRecSnap.empty) {
        fsHistoricalRecord = centralRecSnap.docs[0].data() as CentralCadetRecord;
      }
      if (linkSnap && !linkSnap.empty) {
        fsProfileLink = linkSnap.docs[0].data() as CadetProfileLink;
      }
      if (photoHistSnap && !photoHistSnap.empty) {
        fsPhotoHistory = photoHistSnap.docs.map((d) => ({ id: d.id, ...(d.data() as any) })) as CadetPhotoHistoryEntry[];
      }
      if (numHistSnap && !numHistSnap.empty) {
        fsNumberHistory = numHistSnap.docs.map((d) => ({ id: d.id, ...(d.data() as any) })) as CadetNumberHistoryEntry[];
      }

      if (cadetSnap?.exists()) {
        fsCadet = { id: cadetSnap.id, ...(cadetSnap.data() as any) };
      }
      if (userSnap?.exists()) {
        const u = userSnap.data() as any;
        fsUser = {
          uid: userId,
          permanentUserId: u.permanentUserId || derivePermanentUserId(userId),
          email: u.email || appData?.studentEmail || "",
          displayName: u.displayName || appData?.fullNameEnglish || fsHistoricalRecord?.fullName || "BNCC Member",
          photoURL: u.photoURL || appData?.photo || fsHistoricalRecord?.currentPhotoUrl || fsHistoricalRecord?.profilePhotoUrl || "",
          phone: u.phone || appData?.studentPhone || fsHistoricalRecord?.mobileNumber || "",
          role:
            fsCadet?.cadetStatus === "Active Cadet" || fsCadet?.cadetStatus === "Ex-Cadet"
              ? "cadet"
              : u.role || "user",
          accountStatus: u.accountStatus || "Active",
          isActive: u.isActive !== false,
          cadetStatus:
            fsCadet?.cadetStatus ||
            (fsHistoricalRecord ? (fsHistoricalRecord.isFormerCadet ? "Ex-Cadet" : "Active Cadet") : "") ||
            u.cadetStatus ||
            (appData ? "Applicant" : "Standard User"),
          cadetProfileId: fsCadet?.id || u.cadetProfileId || "",
          cadetNumber: fsCadet?.cadetNumber || fsHistoricalRecord?.cadetNumber || u.cadetNumber || "",
          applicantId: u.applicantId || appData?.id || "",
          registrationNumber: u.registrationNumber || fsHistoricalRecord?.cadetNumber || appData?.registrationNumber || "",
          accountType: u.accountType || (fsCadet || fsHistoricalRecord ? "Cadet" : appData ? "Applicant" : undefined),
          linkingStatus:
            u.linkingStatus ||
            (fsHistoricalRecord || fsCadet?.cadetStatus === "Active Cadet" || fsCadet?.cadetStatus === "Ex-Cadet"
              ? "Linked"
              : "Unlinked"),
          linkingRemarks: u.linkingRemarks || "",
          additionalInfoResponse: u.additionalInfoResponse || "",
          linkedHistoricalCadetId: u.linkedHistoricalCadetId || fsHistoricalRecord?.internalRecordId || undefined,
          linkedCadetNumber: u.linkedCadetNumber || fsHistoricalRecord?.cadetNumber || undefined,
          fatherName: u.fatherName || fsCadet?.fatherName || fsHistoricalRecord?.fatherName || "",
          motherName: u.motherName || fsCadet?.motherName || fsHistoricalRecord?.motherName || "",
          dob: u.dob || fsCadet?.dob || fsHistoricalRecord?.dateOfBirth || "",
          institution: u.institution || fsCadet?.institution || fsHistoricalRecord?.institution || "",
          profileUrl: u.profileUrl || `/profile/${userId}`,
          provider: u.provider,
          emailVerified: u.emailVerified,
          lastLoginAt: u.lastLoginAt,
        };
      }
      if (profSnap?.exists()) {
        fsPersonal = profSnap.data() as UserPersonalProfile;
      } else if (appData || fsUser || fsHistoricalRecord) {
        fsPersonal = {
          uid: userId,
          permanentUserId: fsUser?.permanentUserId || derivePermanentUserId(userId),
          fullNameEnglish: fsUser?.displayName || fsHistoricalRecord?.fullName || appData?.fullNameEnglish || "BNCC Member",
          fullNameBangla: appData?.fullNameBangla || fsHistoricalRecord?.banglaName || "",
          dob: appData?.dob || fsHistoricalRecord?.dateOfBirth || "",
          gender: appData?.gender || fsHistoricalRecord?.gender || "",
          bloodGroup: appData?.bloodGroup || fsHistoricalRecord?.bloodGroup || "",
          phone: fsUser?.phone || appData?.studentPhone || fsHistoricalRecord?.mobileNumber || "",
          email: fsUser?.email || appData?.studentEmail || fsHistoricalRecord?.emailAddress || "",
          emergencyContactName: appData?.emergencyContactName || "",
          emergencyContactPhone: appData?.emergencyContactPhone || fsHistoricalRecord?.guardianContact || "",
          emergencyContactRelation: appData?.emergencyContactRelation || "",
          presentAddress: appData?.presentAddress || fsHistoricalRecord?.fullAddress || "",
          permanentAddress: appData?.permanentAddress || fsHistoricalRecord?.fullAddress || "",
          institution: appData?.collegeName || fsHistoricalRecord?.institution || "Cox's Bazar City College",
          educationalQualification: appData?.studyStatus || "",
          department: appData?.subject || fsHistoricalRecord?.departmentOrGroup || "",
          academicSession: appData?.session || "",
          classRoll: appData?.classRoll || "",
          photoURL: fsUser?.photoURL || appData?.photo || fsHistoricalRecord?.currentPhotoUrl || fsHistoricalRecord?.profilePhotoUrl || "",
          skills: { leadership: "", communication: "", computer: "", firstAid: "", other: [] },
        };
      }

      fsService = (srvSnap?.docs.map((d) => ({ id: d.id, ...(d.data() as any) })) || []) as CadetServiceRecord[];
      fsRank = (rnkSnap?.docs.map((d) => ({ id: d.id, ...(d.data() as any) })) || []) as CadetRankHistoryRecord[];
      fsTraining = (trnSnap?.docs.map((d) => ({ id: d.id, ...(d.data() as any) })) || []) as CadetTrainingRecord[];
      fsAttendance = (attSnap?.docs.map((d) => ({ id: d.id, ...(d.data() as any) })) || []) as CadetAttendanceRecord[];
      fsCertificates = (crtSnap?.docs.map((d) => ({ id: d.id, ...(d.data() as any) })) || []) as CadetCertificateRecord[];
      fsAchievements = (achSnap?.docs.map((d) => ({ id: d.id, ...(d.data() as any) })) || []) as CadetAchievementRecord[];
      fsDocuments = (docSnap?.docs.map((d) => ({ id: d.id, ...(d.data() as any) })) || []) as CadetDocumentRecord[];
      fsActivities = (actSnap?.docs.map((d) => ({ id: d.id, ...(d.data() as any) })) || []) as CadetActivityRecord[];
    } catch {
      // Fallback to serverBundle
    }
  }

  if (!serverBundle && !fsUser && !fsCadet && !fsPersonal && !fsHistoricalRecord) {
    return null;
  }

  const mergedHistorical = fsHistoricalRecord || serverBundle?.historicalRecord || null;
  const mergedCadet = fsCadet || serverBundle?.cadetProfile || null;
  const fallbackUser: UserAccountRecord = fsUser ||
    serverBundle?.user || {
      uid: userId,
      permanentUserId: derivePermanentUserId(userId),
      email: fsPersonal?.email || "",
      displayName: fsPersonal?.fullNameEnglish || mergedCadet?.fullNameEnglish || mergedHistorical?.fullName || "BNCC Member",
      role: mergedCadet?.cadetStatus === "Active Cadet" || mergedCadet?.cadetStatus === "Ex-Cadet" ? "cadet" : "user",
      accountStatus: "Active",
      cadetStatus: mergedCadet?.cadetStatus || (mergedHistorical ? (mergedHistorical.isFormerCadet ? "Ex-Cadet" : "Active Cadet") : "Standard User"),
      cadetProfileId: mergedCadet?.id || "",
      cadetNumber: mergedCadet?.cadetNumber || mergedHistorical?.cadetNumber || "",
      profileUrl: `/profile/${userId}`,
    };

  const mergedPersonal: UserPersonalProfile = {
    ...(serverBundle?.userProfile || {}),
    ...(fsPersonal || {}),
    uid: userId,
    permanentUserId:
      fsPersonal?.permanentUserId ||
      serverBundle?.userProfile?.permanentUserId ||
      fallbackUser.permanentUserId,
    fullNameEnglish:
      fsPersonal?.fullNameEnglish ||
      serverBundle?.userProfile?.fullNameEnglish ||
      fallbackUser.displayName,
  };

  const centralPhoto =
    mergedHistorical?.originalPhotoUrl ||
    mergedHistorical?.profilePhotoUrl ||
    mergedCadet?.originalPhotoUrl ||
    "";
  const personalPhoto =
    mergedCadet?.personalPhotoUrl ||
    mergedPersonal.personalPhotoUrl ||
    fallbackUser.personalPhotoUrl ||
    "";
  const resolvedCadetPhoto =
    personalPhoto ||
    centralPhoto ||
    mergedCadet?.currentPhotoUrl ||
    mergedCadet?.photoUrl ||
    mergedPersonal.photoURL ||
    fallbackUser.photoURL ||
    "";

  const officialNo =
    mergedCadet?.officialCadetNumber ||
    mergedHistorical?.officialCadetNumber ||
    mergedHistorical?.cadetNumber ||
    mergedCadet?.cadetNumber ||
    "";
  const currentNo = mergedCadet?.currentProfileCadetNumber || mergedCadet?.cadetNumber || officialNo;

  const hydratedCadet = mergedCadet
    ? {
        ...mergedCadet,
        officialCadetNumber: officialNo || mergedCadet.cadetNumber,
        currentProfileCadetNumber: currentNo,
        cadetNumber: currentNo,
        idCardNumber: mergedCadet.idCardNumber || mergedHistorical?.idCardNumber || "",
        idCardUpdatedAt: mergedCadet.idCardUpdatedAt || mergedHistorical?.idCardUpdatedAt || "",
        idCardUpdatedBy: mergedCadet.idCardUpdatedBy || mergedHistorical?.idCardUpdatedBy || "",
        personalPhotoUrl: personalPhoto,
        photoUrl: resolvedCadetPhoto,
        currentPhotoUrl: resolvedCadetPhoto,
        originalPhotoUrl: centralPhoto,
      }
    : null;

  const mergedPhotoHistory = mergeArraysById(fsPhotoHistory, serverBundle?.photoHistory || []).sort(
    (a, b) => (b.versionNumber || 0) - (a.versionNumber || 0)
  );
  const mergedNumberHistory = mergeArraysById(
    fsNumberHistory,
    serverBundle?.numberHistory || []
  ).sort((a, b) => String(b.changedAt || "").localeCompare(String(a.changedAt || "")));

  return {
    user: {
      ...fallbackUser,
      photoURL: resolvedCadetPhoto || fallbackUser.photoURL || "",
      cadetStatus: hydratedCadet?.cadetStatus || fallbackUser.cadetStatus,
      cadetProfileId: hydratedCadet?.id || fallbackUser.cadetProfileId,
      cadetNumber: hydratedCadet?.cadetNumber || fallbackUser.cadetNumber,
      officialCadetNumber: hydratedCadet?.officialCadetNumber || fallbackUser.officialCadetNumber || "",
      currentProfileCadetNumber: hydratedCadet?.currentProfileCadetNumber || hydratedCadet?.cadetNumber || "",
    },
    userProfile: {
      ...mergedPersonal,
      photoURL: resolvedCadetPhoto || mergedPersonal.photoURL || "",
    },
    cadetProfile: hydratedCadet,
    historicalRecord: mergedHistorical,
    profileLink: fsProfileLink || serverBundle?.profileLink || null,
    photoHistory: mergedPhotoHistory,
    numberHistory: mergedNumberHistory,
    serviceRecords: mergeArraysById(fsService, serverBundle?.serviceRecords || []).sort((a, b) =>
      String(b.effectiveDate || "").localeCompare(String(a.effectiveDate || ""))
    ),
    rankHistory: mergeArraysById(fsRank, serverBundle?.rankHistory || []).sort((a, b) =>
      String(b.promotionDate || "").localeCompare(String(a.promotionDate || ""))
    ),
    trainingRecords: mergeArraysById(fsTraining, serverBundle?.trainingRecords || []),
    attendance: mergeArraysById(fsAttendance, serverBundle?.attendance || []).sort((a, b) =>
      String(b.date || "").localeCompare(String(a.date || ""))
    ),
    certificates: mergeArraysById(fsCertificates, serverBundle?.certificates || []),
    achievements: mergeArraysById(fsAchievements, serverBundle?.achievements || []),
    documents: mergeArraysById(fsDocuments, serverBundle?.documents || []),
    activities: mergeArraysById(fsActivities, serverBundle?.activities || []),
  };
}

export async function uploadCadetProfilePhoto(
  userId: string,
  payload: { fileName: string; mimeType: string; dataBase64: string }
): Promise<{
  photoUrl: string;
  storageReference: string;
  photoEntry: CadetPhotoHistoryEntry;
  historicalRecord?: CentralCadetRecord | null;
  cadetProfile?: CadetProfileRecord | null;
  photoHistory?: CadetPhotoHistoryEntry[];
}> {
  let data: any = null;
  try {
    const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
    const res = await apiFetch(`/api/cadet-system/profile/${encodeURIComponent(userId)}/photo`, {
      method: "POST",
      headers,
      credentials: "include",
      body: JSON.stringify(payload),
    });
    if (isJsonResponse(res)) {
      const parsed = await res.json().catch(() => ({}));
      if (!res.ok || !parsed?.photoUrl) {
        throw new Error(parsed?.error || "Failed to update profile photograph.");
      }
      data = parsed;
    }
  } catch (err: any) {
    if (err?.message && !String(err.message).toLowerCase().includes("fetch")) {
      throw err;
    }
  }

  // Firestore-direct fallback when Express backend is absent on static hosting
  if (!data) {
    if (!hasLiveFirebaseUser() || !auth.currentUser) {
      throw new Error("প্রোফাইল ছবি পরিবর্তনের জন্য প্রথমে সাইন-ইন করুন।");
    }
    const cleanMime = String(payload.mimeType || "image/jpeg").toLowerCase();
    if (!["image/jpeg", "image/jpg", "image/png", "image/webp"].includes(cleanMime)) {
      throw new Error("Only JPG, PNG, and WEBP images are supported.");
    }
    const rawBase64 = String(payload.dataBase64 || "").replace(/^data:[^;]+;base64,/, "");
    const photoUrl = `data:${cleanMime};base64,${rawBase64}`;
    if (photoUrl.length > 490000) {
      throw new Error("ছবির সাইজ ৪৫০ KB-এর মধ্যে রাখুন।");
    }

    const nowIso = new Date().toISOString();
    const session = getSession();
    const [cadetSnap, centralSnap, existingHistSnap] = await Promise.all([
      getDoc(doc(db, "cadet_profiles", userId)).catch(() => null),
      getDocs(
        query(
          collection(db, "central_cadet_records"),
          where("claimedByUserId", "==", userId),
          where("claimStatus", "==", "CLAIMED")
        )
      ).catch(() => null),
      getDocs(query(collection(db, "cadet_photo_history"), where("userId", "==", userId))).catch(() => null),
    ]);

    const existingCadet = cadetSnap?.exists() ? (cadetSnap.data() as CadetProfileRecord) : null;
    const existingCentral =
      centralSnap && !centralSnap.empty ? (centralSnap.docs[0].data() as CentralCadetRecord) : null;
    const existingHist = (existingHistSnap?.docs.map((d) => d.data() as CadetPhotoHistoryEntry) || []);
    const nextVersion = existingHist.reduce((max, h) => Math.max(max, Number(h.versionNumber || 1)), 1) + 1;
    const previousPhotoUrl =
      existingCentral?.currentPhotoUrl || existingCadet?.currentPhotoUrl || existingCadet?.photoUrl || "";
    const storageReference = `firestore-inline://${userId}/v${nextVersion}_${payload.fileName}`;

    const photoEntry: CadetPhotoHistoryEntry = {
      id: makeId("PHT"),
      cadetRecordId: existingCentral?.internalRecordId || existingCadet?.id || userId,
      cadetNumber: existingCentral?.cadetNumber || existingCadet?.cadetNumber || "",
      userId,
      previousPhotoUrl,
      previousPhotoRef: existingCentral?.currentPhotoRef || existingCadet?.currentPhotoRef || "",
      photoUrl,
      storageReference,
      photoType: "USER_UPLOADED",
      uploadedAt: nowIso,
      uploadedBy: auth.currentUser.uid,
      uploadedByName: session?.name || auth.currentUser.displayName || "Cadet",
      fileName: payload.fileName,
      fileSize: Math.round((rawBase64.length * 3) / 4),
      imageType: cleanMime,
      approvalStatus: "APPROVED",
      versionNumber: nextVersion,
    };

    await setDoc(doc(db, "cadet_photo_history", photoEntry.id), photoEntry);

    if (existingCadet) {
      await updateDoc(doc(db, "cadet_profiles", userId), {
        personalPhotoUrl: photoUrl,
        photoUrl,
        currentPhotoUrl: photoUrl,
        currentPhotoRef: storageReference,
        photoUploadedAt: nowIso,
        photoUploadedByUserId: auth.currentUser.uid,
        photoVersion: nextVersion,
        photoApprovalStatus: "APPROVED",
        updatedAt: nowIso,
      }).catch(() => {});
    }
    // CRITICAL: Never update central_cadet_records on user profile photo upload
    await Promise.all([
      updateDoc(doc(db, "users", userId), {
        personalPhotoUrl: photoUrl,
        photoURL: photoUrl,
        updatedAt: nowIso,
      }).catch(() => {}),
      setDoc(
        doc(db, "user_profiles", userId),
        {
          uid: userId,
          permanentUserId: derivePermanentUserId(userId),
          fullNameEnglish: existingCadet?.fullNameEnglish || existingCentral?.fullName || session?.name || "BNCC Member",
          personalPhotoUrl: photoUrl,
          photoURL: photoUrl,
          updatedAt: nowIso,
        },
        { merge: true }
      ).catch(() => {}),
    ]);

    const currentSess = getSession();
    if (currentSess && (currentSess.uid === userId || currentSess.id === userId)) {
      setSession({ ...currentSess, photoURL: photoUrl });
    }

    return {
      photoUrl,
      storageReference,
      photoEntry,
      historicalRecord: existingCentral || null,
      cadetProfile: existingCadet ? { ...existingCadet, personalPhotoUrl: photoUrl, photoUrl, currentPhotoUrl: photoUrl } : null,
      photoHistory: [photoEntry, ...existingHist].sort((a, b) => (b.versionNumber || 0) - (a.versionNumber || 0)),
    };
  }

  // Sync active session photo for immediate navigation & UI refresh
  const currentSess = getSession();
  if (currentSess && (currentSess.uid === userId || currentSess.id === userId)) {
    setSession({
      ...currentSess,
      photoURL: data.photoUrl,
    });
  }

  // Mirror personal profile photo updates into Firestore without altering central_cadet_records
  if (hasLiveFirebaseUser()) {
    const nowIso = new Date().toISOString();
    await Promise.all([
      updateDoc(doc(db, "users", userId), {
        personalPhotoUrl: data.photoUrl,
        photoURL: data.photoUrl,
        updatedAt: nowIso,
      }).catch(() => {}),
      setDoc(
        doc(db, "user_profiles", userId),
        {
          uid: userId,
          personalPhotoUrl: data.photoUrl,
          photoURL: data.photoUrl,
          updatedAt: nowIso,
        },
        { merge: true }
      ).catch(() => {}),
      data.cadetProfile
        ? setDoc(doc(db, "cadet_profiles", userId), data.cadetProfile, { merge: true }).catch(() => {})
        : Promise.resolve(),
      data.photoEntry?.id
        ? setDoc(doc(db, "cadet_photo_history", data.photoEntry.id), data.photoEntry, {
            merge: true,
          }).catch(() => {})
        : Promise.resolve(),
      data.cadetProfile ? syncPublicCadetProjectionToFirestore(data.cadetProfile) : Promise.resolve(),
    ]);
  }

  return data;
}

export async function removeCadetProfilePhoto(userId: string): Promise<{
  photoUrl: string;
  personalPhotoUrl: string;
  centralPhotoUrl: string;
  photoEntry?: CadetPhotoHistoryEntry;
  historicalRecord?: CentralCadetRecord | null;
  cadetProfile?: CadetProfileRecord | null;
  photoHistory?: CadetPhotoHistoryEntry[];
}> {
  let data: any = null;
  try {
    const headers = await getServerAuthHeaders();
    const res = await apiFetch(`/api/cadet-system/profile/${encodeURIComponent(userId)}/photo`, {
      method: "DELETE",
      headers,
      credentials: "include",
    });
    if (isJsonResponse(res)) {
      const parsed = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(parsed?.error || "Failed to remove personal profile photograph.");
      }
      data = parsed;
    }
  } catch (err: any) {
    if (err?.message && !String(err.message).toLowerCase().includes("fetch")) {
      throw err;
    }
  }

  if (!data) {
    if (!hasLiveFirebaseUser() || !auth.currentUser) {
      throw new Error("প্রোফাইল ছবি রিমুভ করার জন্য প্রথমে সাইন-ইন করুন।");
    }
    const nowIso = new Date().toISOString();
    const session = getSession();
    const [cadetSnap, centralSnap, existingHistSnap] = await Promise.all([
      getDoc(doc(db, "cadet_profiles", userId)).catch(() => null),
      getDocs(
        query(
          collection(db, "central_cadet_records"),
          where("claimedByUserId", "==", userId),
          where("claimStatus", "==", "CLAIMED")
        )
      ).catch(() => null),
      getDocs(query(collection(db, "cadet_photo_history"), where("userId", "==", userId))).catch(() => null),
    ]);
    const existingCadet = cadetSnap?.exists() ? (cadetSnap.data() as CadetProfileRecord) : null;
    const existingCentral =
      centralSnap && !centralSnap.empty ? (centralSnap.docs[0].data() as CentralCadetRecord) : null;
    const existingHist = existingHistSnap?.docs.map((d) => d.data() as CadetPhotoHistoryEntry) || [];
    const centralPhotoUrl =
      existingCentral?.originalPhotoUrl ||
      existingCentral?.profilePhotoUrl ||
      existingCadet?.originalPhotoUrl ||
      "";
    const nextVersion = existingHist.reduce((max, h) => Math.max(max, Number(h.versionNumber || 1)), 1) + 1;
    const photoEntry: CadetPhotoHistoryEntry = {
      id: makeId("PHT"),
      cadetRecordId: existingCentral?.internalRecordId || existingCadet?.id || userId,
      cadetNumber: existingCentral?.cadetNumber || existingCadet?.cadetNumber || "",
      userId,
      previousPhotoUrl: existingCadet?.personalPhotoUrl || existingCadet?.photoUrl || "",
      previousPhotoRef: existingCadet?.currentPhotoRef || "",
      photoUrl: centralPhotoUrl,
      storageReference: centralPhotoUrl ? "historical_import_url" : "removed",
      photoType: "USER_UPLOADED",
      uploadedAt: nowIso,
      uploadedBy: auth.currentUser.uid,
      uploadedByName: session?.name || auth.currentUser.displayName || "Cadet",
      fileName: "personal-photo-removed",
      fileSize: 0,
      imageType: "image/jpeg",
      approvalStatus: "REMOVED",
      versionNumber: nextVersion,
    };

    await setDoc(doc(db, "cadet_photo_history", photoEntry.id), photoEntry).catch(() => {});
    const updatedCadet = existingCadet
      ? {
          ...existingCadet,
          personalPhotoUrl: "",
          originalPhotoUrl: centralPhotoUrl,
          photoUrl: centralPhotoUrl,
          currentPhotoUrl: centralPhotoUrl,
          photoApprovalStatus: centralPhotoUrl ? ("RESTORED" as const) : ("REMOVED" as const),
          updatedAt: nowIso,
        }
      : null;

    await Promise.all([
      updateDoc(doc(db, "users", userId), {
        personalPhotoUrl: "",
        photoURL: centralPhotoUrl,
        updatedAt: nowIso,
      }).catch(() => {}),
      setDoc(
        doc(db, "user_profiles", userId),
        { uid: userId, personalPhotoUrl: "", photoURL: centralPhotoUrl, updatedAt: nowIso },
        { merge: true }
      ).catch(() => {}),
      updatedCadet
        ? setDoc(doc(db, "cadet_profiles", userId), updatedCadet, { merge: true }).catch(() => {})
        : Promise.resolve(),
      updatedCadet ? syncPublicCadetProjectionToFirestore(updatedCadet) : Promise.resolve(),
    ]);

    const currentSess = getSession();
    if (currentSess && (currentSess.uid === userId || currentSess.id === userId)) {
      setSession({ ...currentSess, photoURL: centralPhotoUrl });
    }

    return {
      photoUrl: centralPhotoUrl,
      personalPhotoUrl: "",
      centralPhotoUrl,
      photoEntry,
      historicalRecord: existingCentral || null,
      cadetProfile: updatedCadet,
      photoHistory: [photoEntry, ...existingHist].sort((a, b) => (b.versionNumber || 0) - (a.versionNumber || 0)),
    };
  }

  const currentSess = getSession();
  if (currentSess && (currentSess.uid === userId || currentSess.id === userId)) {
    setSession({ ...currentSess, photoURL: data.photoUrl || "" });
  }

  if (hasLiveFirebaseUser()) {
    const nowIso = new Date().toISOString();
    await Promise.all([
      updateDoc(doc(db, "users", userId), {
        personalPhotoUrl: "",
        photoURL: data.photoUrl || "",
        updatedAt: nowIso,
      }).catch(() => {}),
      setDoc(
        doc(db, "user_profiles", userId),
        {
          uid: userId,
          personalPhotoUrl: "",
          photoURL: data.photoUrl || "",
          updatedAt: nowIso,
        },
        { merge: true }
      ).catch(() => {}),
      data.cadetProfile
        ? setDoc(doc(db, "cadet_profiles", userId), data.cadetProfile, { merge: true }).catch(() => {})
        : Promise.resolve(),
      data.photoEntry?.id
        ? setDoc(doc(db, "cadet_photo_history", data.photoEntry.id), data.photoEntry, { merge: true }).catch(() => {})
        : Promise.resolve(),
      data.cadetProfile ? syncPublicCadetProjectionToFirestore(data.cadetProfile) : Promise.resolve(),
    ]);
  }

  return data;
}

export async function savePersonalProfile(
  userId: string,
  payload: Partial<UserPersonalProfile>
): Promise<UserPersonalProfile> {
  const permId = payload.permanentUserId || derivePermanentUserId(userId);
  const fullPayload: UserPersonalProfile = {
    uid: userId,
    permanentUserId: permId,
    fullNameEnglish: String(payload.fullNameEnglish || "BNCC Member").trim(),
    fullNameBangla: String(payload.fullNameBangla || "").trim(),
    dob: payload.dob || "",
    gender: payload.gender || "",
    bloodGroup: payload.bloodGroup || "",
    phone: payload.phone || "",
    email: payload.email || "",
    emergencyContactName: payload.emergencyContactName || "",
    emergencyContactPhone: payload.emergencyContactPhone || "",
    emergencyContactRelation: payload.emergencyContactRelation || "",
    presentAddress: payload.presentAddress || "",
    permanentAddress: payload.permanentAddress || "",
    institution: payload.institution || "",
    educationalQualification: payload.educationalQualification || "",
    department: payload.department || "",
    academicSession: payload.academicSession || "",
    classRoll: payload.classRoll || "",
    skills: payload.skills || { leadership: "", communication: "", computer: "", firstAid: "", other: [] },
    bio: payload.bio || "",
    photoURL: payload.photoURL || "",
    updatedAt: new Date().toISOString(),
  };

  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const res = await apiFetch(`/api/cadet-system/profile/${encodeURIComponent(userId)}/personal`, {
    method: "PATCH",
    headers,
    credentials: "include",
    body: JSON.stringify(fullPayload),
  }).catch(() => null);

  if (res && isJsonResponse(res)) {
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(data?.error || "Failed to save profile changes.");
    }
    if (data?.userProfile) return data.userProfile;
  }

  if (hasLiveFirebaseUser()) {
    await setDoc(doc(db, "user_profiles", userId), fullPayload, { merge: true }).catch(() => {});
  }

  return fullPayload;
}

export interface CadetNumberConflictInfo {
  available: boolean;
  conflictSource?: "cadet_profile" | "public_verification" | "central_claimed";
  conflictName?: string;
  conflictUserId?: string;
  conflictStatus?: string;
  staleProjectionCleared?: boolean;
  centralMatch?: {
    id: string;
    fullName: string;
    claimStatus: string;
    batch?: string;
  } | null;
}

export async function inspectCadetNumberConflict(
  cadetNumber: string,
  excludeUserId?: string
): Promise<CadetNumberConflictInfo> {
  const clean = sanitizeDocKey(cadetNumber);
  if (!clean) {
    return { available: false, conflictStatus: "Empty Cadet Number" };
  }

  const { cadetProfiles } = await listRegisteredUsersAndCadets();
  const profileConflict = cadetProfiles.find((c) => {
    if (c.userId === excludeUserId) return false;
    return (
      sanitizeDocKey(c.cadetNumber) === clean ||
      (c.currentProfileCadetNumber && sanitizeDocKey(c.currentProfileCadetNumber) === clean) ||
      (c.officialCadetNumber && sanitizeDocKey(c.officialCadetNumber) === clean)
    );
  });

  let centralMatch: CadetNumberConflictInfo["centralMatch"] = null;
  let claimedCentralConflict: CentralCadetRecord | null = null;
  if (hasLiveFirebaseUser()) {
    try {
      const centralSnap = await getDocs(collection(db, "central_cadet_records"));
      centralSnap.docs.forEach((d) => {
        const r = { ...(d.data() as CentralCadetRecord), internalRecordId: d.id };
        const matchesNo =
          sanitizeDocKey(r.cadetNumber) === clean ||
          (r.officialCadetNumber && sanitizeDocKey(r.officialCadetNumber) === clean) ||
          (r.linkedProfileCadetNumber && sanitizeDocKey(r.linkedProfileCadetNumber) === clean);
        if (!matchesNo) return;
        centralMatch = {
          id: r.internalRecordId || d.id,
          fullName: r.fullName,
          claimStatus: r.claimStatus,
          batch: r.batch,
        };
        if (
          r.claimStatus === "CLAIMED" &&
          r.claimedByUserId &&
          r.claimedByUserId !== excludeUserId
        ) {
          claimedCentralConflict = r;
        }
      });
    } catch {
      // Ignore if rules block or offline
    }
  }

  if (profileConflict) {
    return {
      available: false,
      conflictSource: "cadet_profile",
      conflictName: profileConflict.fullNameEnglish || "Existing Cadet",
      conflictUserId: profileConflict.userId,
      conflictStatus: profileConflict.cadetStatus || "Active Cadet",
      centralMatch,
    };
  }

  if (claimedCentralConflict) {
    const rec: CentralCadetRecord = claimedCentralConflict;
    return {
      available: false,
      conflictSource: "central_claimed",
      conflictName: rec.fullName || "Claimed Central Cadet",
      conflictUserId: rec.claimedByUserId || undefined,
      conflictStatus: "CLAIMED (Central Archive)",
      centralMatch,
    };
  }

  let staleProjectionCleared = false;
  if (hasLiveFirebaseUser()) {
    try {
      const pubSnap = await getDoc(doc(db, "public_cadet_verifications", clean));
      if (pubSnap.exists()) {
        const pubData = pubSnap.data() as Partial<PublicCadetVerificationRecord>;
        const pubProfileId = pubData?.cadetProfileId || "";
        if (pubProfileId && pubProfileId !== excludeUserId) {
          const ownerProfile = cadetProfiles.find(
            (c) => c.userId === pubProfileId || c.id === pubProfileId
          );
          const ownerStillUsesNumber = ownerProfile
            ? sanitizeDocKey(ownerProfile.cadetNumber) === clean ||
              (ownerProfile.currentProfileCadetNumber &&
                sanitizeDocKey(ownerProfile.currentProfileCadetNumber) === clean) ||
              (ownerProfile.officialCadetNumber &&
                sanitizeDocKey(ownerProfile.officialCadetNumber) === clean)
            : false;

          if (ownerProfile && ownerStillUsesNumber) {
            return {
              available: false,
              conflictSource: "public_verification",
              conflictName:
                pubData.fullNameEnglish || ownerProfile.fullNameEnglish || "Verified Cadet",
              conflictUserId: pubProfileId,
              conflictStatus: pubData.cadetStatus || ownerProfile.cadetStatus || "Verified",
              centralMatch,
            };
          }
          // Stale or orphaned projection (profile deleted, unlinked, or changed number)
          staleProjectionCleared = true;
        }
      }
    } catch {
      // Ignore if rules block or offline
    }
  }

  return {
    available: true,
    staleProjectionCleared,
    centralMatch,
  };
}

export async function isCadetNumberAvailable(
  cadetNumber: string,
  excludeUserId?: string
): Promise<boolean> {
  const result = await inspectCadetNumberConflict(cadetNumber, excludeUserId);
  return result.available;
}

async function syncPublicCadetProjectionToFirestore(cadet: CadetProfileRecord) {
  if (!hasLiveFirebaseUser()) return;
  const activeNo = cadet.currentProfileCadetNumber || cadet.cadetNumber;
  const officialNo = cadet.officialCadetNumber || cadet.cadetNumber;
  const projection: PublicCadetVerificationRecord = {
    id: cadet.publicVerificationId,
    cadetProfileId: cadet.id || cadet.userId,
    publicVerificationId: cadet.publicVerificationId,
    cadetNumber: activeNo,
    officialCadetNumber: officialNo,
    currentProfileCadetNumber: activeNo,
    idCardNumber: cadet.idCardNumber || "",
    idCardUpdatedAt: cadet.idCardUpdatedAt || "",
    idCardUpdatedBy: cadet.idCardUpdatedBy || "",
    fullNameEnglish: cadet.fullNameEnglish,
    fullNameBangla: cadet.fullNameBangla || "",
    photoUrl: cadet.publicPhotoApproved ? cadet.photoUrl || "" : "",
    publicPhotoApproved: Boolean(cadet.publicPhotoApproved),
    wing: cadet.wing,
    regiment: cadet.regiment,
    battalion: cadet.battalion,
    company: cadet.company,
    institution: cadet.institution,
    platoon: cadet.platoon,
    currentRank: cadet.currentRank,
    currentAppointment: cadet.currentAppointment || "",
    cadetStatus: cadet.cadetStatus,
    verificationStatus: cadet.verificationStatus,
    joiningDate: cadet.joiningDate,
    endDate: cadet.endDate || "",
    updatedAt: new Date().toISOString(),
  };

  const keys = Array.from(
    new Set(
      [
        activeNo,
        `BNCC-VRF-${activeNo}`,
        cadet.publicVerificationId,
        officialNo,
        officialNo ? `BNCC-VRF-${officialNo}` : "",
        cadet.previousProfileCadetNumber || "",
      ]
        .map((k) => sanitizeDocKey(String(k || "")))
        .filter(Boolean)
    )
  );
  await Promise.all(
    keys.map((k) =>
      setDoc(doc(db, "public_cadet_verifications", k), projection, { merge: true }).catch(() => {})
    )
  );
}

async function recordFirestoreAuditLog(entry: Omit<AdminAuditLogRecord, "id" | "timestamp">) {
  if (!hasLiveFirebaseUser()) return;
  const id = makeId("aud");
  await setDoc(doc(db, "admin_audit_logs", id), {
    id,
    ...entry,
    timestamp: new Date().toISOString(),
  }).catch(() => {});
}

export async function designateUserAsCadet(input: {
  userId: string;
  permanentUserId?: string;
  fullNameEnglish: string;
  fullNameBangla?: string;
  email?: string;
  photoUrl?: string;
  publicPhotoApproved?: boolean;
  applicantId?: string;
  cadetNumber: string;
  wing: string;
  regiment: string;
  battalion: string;
  company: string;
  institution: string;
  platoon: string;
  joiningDate: string;
  initialRank: string;
  currentAppointment: string;
  cadetStatus: CadetLifecycleStatus;
  previousUnitInfo?: string;
  forceAssign?: boolean;
  transferFromExisting?: boolean;
}): Promise<CadetProfileRecord> {
  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const cleanNumber = input.cadetNumber.trim().toUpperCase();
  const permId = input.permanentUserId || derivePermanentUserId(input.userId);
  const nowIso = new Date().toISOString();
  const session = getSession();
  const actorUid = session?.uid || session?.id || "admin";
  const actorName = session?.name || session?.email || "Administrator";
  const forceAssign = Boolean(input.forceAssign);
  const transferFromExisting = Boolean(input.transferFromExisting);

  let created: CadetProfileRecord = {
    id: input.userId,
    userId: input.userId,
    permanentUserId: permId,
    applicantId: input.applicantId || "",
    cadetNumber: cleanNumber,
    officialCadetNumber: cleanNumber,
    currentProfileCadetNumber: cleanNumber,
    publicVerificationId: `BNCC-VRF-${cleanNumber.replace(/[^A-Z0-9-]/g, "")}`,
    fullNameEnglish: input.fullNameEnglish,
    fullNameBangla: input.fullNameBangla || "",
    photoUrl: input.photoUrl || "",
    publicPhotoApproved: Boolean(input.publicPhotoApproved ?? true),
    wing: input.wing,
    regiment: input.regiment,
    battalion: input.battalion,
    company: input.company,
    institution: input.institution,
    platoon: input.platoon,
    joiningDate: input.joiningDate,
    currentRank: input.initialRank,
    currentAppointment: input.currentAppointment,
    cadetStatus: input.cadetStatus,
    verificationStatus: input.cadetStatus === "Active Cadet" ? "Verified" : "Pending",
    previousUnitInfo: input.previousUnitInfo || "",
    approvedByUid: actorUid,
    approvedByName: actorName,
    approvedAt: nowIso,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const res = await apiFetch("/api/cadet-system/admin/designate-cadet", {
    method: "POST",
    headers,
    credentials: "include",
    body: JSON.stringify({
      ...input,
      cadetNumber: cleanNumber,
      forceAssign,
      transferFromExisting,
    }),
  }).catch(() => null);

  if (res && isJsonResponse(res)) {
    if (!res.ok) {
      const errBody = await res.json().catch(() => null);
      if (res.status === 409 || res.status === 400 || res.status === 403) {
        throw new Error(errBody?.error || "Cadet designation failed.");
      }
    } else {
      const data = await res.json().catch(() => null);
      if (data?.cadetProfile) created = data.cadetProfile;
    }
  }

  if (hasLiveFirebaseUser()) {
    const existingSnap = await getDoc(doc(db, "cadet_profiles", input.userId)).catch(() => null);
    if (existingSnap?.exists()) {
      throw new Error("এই ব্যবহারকারীর নামে ইতিমধ্যেই একটি Cadet Profile রয়েছে।");
    }
    if (!forceAssign) {
      const available = await isCadetNumberAvailable(cleanNumber, input.userId);
      if (!available) {
        throw new Error(`Cadet Number "${cleanNumber}" ইতিমধ্যেই ব্যবহৃত হয়েছে।`);
      }
    } else if (transferFromExisting) {
      const { cadetProfiles } = await listRegisteredUsersAndCadets();
      const cleanKey = sanitizeDocKey(cleanNumber);
      const conflictingProfiles = cadetProfiles.filter((c) => {
        if (c.userId === input.userId) return false;
        return (
          sanitizeDocKey(c.cadetNumber) === cleanKey ||
          (c.currentProfileCadetNumber && sanitizeDocKey(c.currentProfileCadetNumber) === cleanKey)
        );
      });
      for (const prevHolder of conflictingProfiles) {
        const reassignedTag = `REASSIGNED-${String(prevHolder.permanentUserId || prevHolder.userId)
          .slice(-6)
          .toUpperCase()}`.slice(0, 64);
        await updateDoc(doc(db, "cadet_profiles", prevHolder.userId), {
          previousProfileCadetNumber: cleanNumber,
          currentProfileCadetNumber: reassignedTag,
          cadetNumber: reassignedTag,
          cadetNumberChangeReason: `Reassigned ${cleanNumber} to ${input.fullNameEnglish} (${permId}) via Admin Override`,
          cadetNumberChangedBy: actorName,
          cadetNumberChangedAt: nowIso,
          updatedAt: nowIso,
        }).catch(() => {});
        await updateDoc(doc(db, "users", prevHolder.userId), {
          cadetNumber: reassignedTag,
          currentProfileCadetNumber: reassignedTag,
          updatedAt: nowIso,
        }).catch(() => {});
      }
    }

    await setDoc(doc(db, "cadet_profiles", input.userId), created);

    // Update /users/{uid} preserving permanent User ID and staff role if admin
    const userRef = doc(db, "users", input.userId);
    const uSnap = await getDoc(userRef).catch(() => null);
    const existingRole = uSnap?.exists() ? uSnap.data()?.role : undefined;
    const keepStaffRole =
      existingRole && ["super_admin", "admin", "moderator", "sub_admin"].includes(existingRole);
    await setDoc(
      userRef,
      {
        uid: input.userId,
        permanentUserId: permId,
        cadetStatus: created.cadetStatus,
        cadetProfileId: input.userId,
        cadetNumber: created.cadetNumber,
        officialCadetNumber: created.officialCadetNumber || created.cadetNumber,
        currentProfileCadetNumber: created.currentProfileCadetNumber || created.cadetNumber,
        profileUrl: `/profile/${input.userId}`,
        role: keepStaffRole ? existingRole : created.cadetStatus === "Active Cadet" ? "cadet" : "user",
        accountStatus: "Active",
        updatedAt: nowIso,
      },
      { merge: true }
    ).catch(() => {});

    const rankId = makeId("rnk");
    await setDoc(doc(db, "cadet_rank_history", rankId), {
      id: rankId,
      userId: input.userId,
      cadetProfileId: input.userId,
      rank: created.currentRank,
      appointmentTitle: created.currentAppointment || "General Cadet",
      promotionDate: created.joiningDate,
      appointmentStartDate: created.joiningDate,
      approvedByUid: actorUid,
      approvedByName: actorName,
      approvalNotes: "Initial official Cadet designation",
      createdAt: nowIso,
    }).catch(() => {});

    const srv1 = makeId("srv");
    const srv2 = makeId("srv");
    await Promise.all([
      setDoc(doc(db, "cadet_service_records", srv1), {
        id: srv1,
        userId: input.userId,
        cadetProfileId: input.userId,
        eventType: "ENROLLMENT",
        title: "BNCC Cadet Enrollment Recorded",
        description: `Enrolled at ${created.institution} (${created.platoon}).`,
        unitInfo: created.institution,
        effectiveDate: created.joiningDate,
        recordedByUid: actorUid,
        recordedByName: actorName,
        createdAt: nowIso,
      }).catch(() => {}),
      setDoc(doc(db, "cadet_service_records", srv2), {
        id: srv2,
        userId: input.userId,
        cadetProfileId: input.userId,
        eventType: "CADET_NUMBER_ASSIGNED",
        title: `Official Cadet Number Assigned: ${created.cadetNumber}`,
        description: `Designated under ${created.wing} Wing, ${created.regiment}, ${created.battalion}.`,
        unitInfo: `${created.wing} · ${created.regiment} · ${created.battalion}`,
        effectiveDate: created.joiningDate,
        recordedByUid: actorUid,
        recordedByName: actorName,
        createdAt: nowIso,
      }).catch(() => {}),
      syncPublicCadetProjectionToFirestore(created),
      recordFirestoreAuditLog({
        actorUid,
        actorName,
        actorRole: session?.role || "admin",
        action: forceAssign ? "CADET_DESIGNATED_OVERRIDE" : "CADET_DESIGNATED",
        targetUserId: input.userId,
        targetCadetNumber: created.cadetNumber,
        details: `Designated ${created.fullNameEnglish} as ${created.cadetStatus} [${created.cadetNumber}]${forceAssign ? " (Admin Override)" : ""}`,
      }),
    ]);
  }

  return created;
}

export async function updateCadetLifecycleStatus(
  userId: string,
  cadetStatus: CadetLifecycleStatus,
  reason?: string,
  endDate?: string
): Promise<CadetProfileRecord | null> {
  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const res = await apiFetch(
    `/api/cadet-system/admin/cadet/${encodeURIComponent(userId)}/status`,
    {
      method: "PATCH",
      headers,
      credentials: "include",
      body: JSON.stringify({ cadetStatus, reason, endDate }),
    }
  ).catch(() => null);

  let updated: CadetProfileRecord | null = null;
  if (res?.ok && isJsonResponse(res)) {
    const data = await res.json().catch(() => null);
    updated = data?.cadetProfile || null;
  }

  if (hasLiveFirebaseUser()) {
    const ref = doc(db, "cadet_profiles", userId);
    const snap = await getDoc(ref).catch(() => null);
    if (snap?.exists()) {
      const prev = snap.data() as CadetProfileRecord;
      const nowIso = new Date().toISOString();
      const session = getSession();
      const next: CadetProfileRecord = {
        ...prev,
        cadetStatus,
        verificationStatus:
          cadetStatus === "Suspended" || cadetStatus === "Inactive"
            ? "Revoked"
            : cadetStatus === "Pending Cadet Verification"
            ? "Pending"
            : "Verified",
        endDate:
          cadetStatus === "Ex-Cadet"
            ? endDate || prev.endDate || nowIso.slice(0, 10)
            : prev.endDate,
        revocationReason: reason || prev.revocationReason || "",
        statusUpdatedBy: session?.name || "Administrator",
        statusUpdatedAt: nowIso,
        updatedAt: nowIso,
      };
      await setDoc(ref, next, { merge: true });
      await syncPublicCadetProjectionToFirestore(next);

      const userSnap = await getDoc(doc(db, "users", userId)).catch(() => null);
      if (userSnap?.exists()) {
        const uRole = userSnap.data()?.role;
        const keepStaff = ["super_admin", "admin", "moderator", "sub_admin"].includes(uRole);
        await updateDoc(doc(db, "users", userId), {
          cadetStatus,
          role: keepStaff ? uRole : cadetStatus === "Active Cadet" ? "cadet" : "user",
          updatedAt: nowIso,
        }).catch(() => {});
      }

      const srvId = makeId("srv");
      await setDoc(doc(db, "cadet_service_records", srvId), {
        id: srvId,
        userId,
        cadetProfileId: userId,
        eventType: cadetStatus === "Ex-Cadet" ? "EX_CADET" : "STATUS_CHANGE",
        title: `Cadet Status Updated to ${cadetStatus}`,
        description: reason || `Status transitioned from ${prev.cadetStatus} to ${cadetStatus}.`,
        effectiveDate: endDate || nowIso.slice(0, 10),
        recordedByUid: session?.uid || session?.id || "admin",
        recordedByName: session?.name || "Administrator",
        createdAt: nowIso,
      }).catch(() => {});

      await recordFirestoreAuditLog({
        actorUid: session?.uid || session?.id || "admin",
        actorName: session?.name || "Administrator",
        actorRole: session?.role || "admin",
        action: "CADET_STATUS_UPDATED",
        targetUserId: userId,
        targetCadetNumber: next.cadetNumber,
        details: `Updated status ${prev.cadetStatus} -> ${cadetStatus}${reason ? ` (${reason})` : ""}`,
      });

      updated = next;
    }
  }

  return updated;
}

export async function adminUpdateCadetProfileNumber(payload: {
  userId: string;
  officialCadetNumber?: string;
  newCadetNumber?: string;
  currentProfileCadetNumber?: string;
  previousProfileCadetNumber?: string;
  changeReason: string;
}): Promise<{
  cadetProfile: CadetProfileRecord;
  numberEntry: CadetNumberHistoryEntry;
}> {
  const officialInput =
    payload.officialCadetNumber !== undefined
      ? String(payload.officialCadetNumber).trim()
      : undefined;
  const currentRaw =
    payload.currentProfileCadetNumber !== undefined
      ? payload.currentProfileCadetNumber
      : payload.newCadetNumber;
  const currentInput = currentRaw !== undefined ? String(currentRaw).trim() : undefined;
  const previousInput =
    payload.previousProfileCadetNumber !== undefined
      ? String(payload.previousProfileCadetNumber).trim()
      : undefined;
  const reason = String(payload.changeReason || "").trim();

  if (officialInput !== undefined && officialInput.length < 2) {
    throw new Error("Official Historical Cadet Number must be at least 2 characters.");
  }
  if (currentInput !== undefined && currentInput.length < 2) {
    throw new Error("Current Profile Cadet Number must be at least 2 characters.");
  }
  if (!reason || reason.length < 3) {
    throw new Error("Change Reason is required when updating Cadet Number.");
  }

  const requestBody: Record<string, string> = { changeReason: reason };
  if (officialInput !== undefined) requestBody.officialCadetNumber = officialInput;
  if (currentInput !== undefined) {
    requestBody.currentProfileCadetNumber = currentInput;
    requestBody.newCadetNumber = currentInput;
  }
  if (previousInput !== undefined) requestBody.previousProfileCadetNumber = previousInput;

  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const res = await apiFetch(
    `/api/cadet-system/admin/cadet/${encodeURIComponent(payload.userId)}/cadet-number`,
    {
      method: "PATCH",
      headers,
      credentials: "include",
      body: JSON.stringify(requestBody),
    }
  ).catch(() => null);

  let serverData: any = null;
  if (res && isJsonResponse(res)) {
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(body?.error || "Failed to update Cadet Number.");
    }
    serverData = body;
  }

  if (serverData?.cadetProfile && serverData?.numberEntry) {
    if (hasLiveFirebaseUser()) {
      const cp = serverData.cadetProfile as CadetProfileRecord;
      const ne = serverData.numberEntry as CadetNumberHistoryEntry;
      const nowIso = new Date().toISOString();
      await Promise.all([
        setDoc(doc(db, "cadet_profiles", payload.userId), cp, { merge: true }).catch(() => {}),
        updateDoc(doc(db, "users", payload.userId), {
          cadetNumber: cp.cadetNumber,
          officialCadetNumber: cp.officialCadetNumber || cp.cadetNumber,
          currentProfileCadetNumber: cp.currentProfileCadetNumber || cp.cadetNumber,
          updatedAt: nowIso,
        }).catch(() => {}),
        setDoc(doc(db, "cadet_profile_number_history", ne.id), ne, { merge: true }).catch(() => {}),
        cp.centralRecordId
          ? updateDoc(doc(db, "central_cadet_records", cp.centralRecordId), {
              cadetNumber: cp.officialCadetNumber || cp.cadetNumber,
              officialCadetNumber: cp.officialCadetNumber || cp.cadetNumber,
              linkedProfileCadetNumber: cp.currentProfileCadetNumber || cp.cadetNumber,
              previousProfileCadetNumber: cp.previousProfileCadetNumber || "",
              updatedAt: nowIso,
            }).catch(() => {})
          : Promise.resolve(),
        syncPublicCadetProjectionToFirestore(cp),
      ]);
    }
    return {
      cadetProfile: serverData.cadetProfile as CadetProfileRecord,
      numberEntry: serverData.numberEntry as CadetNumberHistoryEntry,
    };
  }

  // Firestore-only static hosting fallback
  if (!hasLiveFirebaseUser()) {
    throw new Error("Backend server unavailable and no active admin Firebase session.");
  }

  const profRef = doc(db, "cadet_profiles", payload.userId);
  const profSnap = await getDoc(profRef);
  if (!profSnap.exists()) {
    throw new Error("Cadet profile not found in database.");
  }
  const prev = profSnap.data() as CadetProfileRecord;
  const prevOfficialNo = String(prev.officialCadetNumber || prev.cadetNumber).trim();
  const prevCurrentNo = String(prev.currentProfileCadetNumber || prev.cadetNumber).trim();
  const prevPreviousNo = String(prev.previousProfileCadetNumber || "").trim();

  const nextOfficialNo = officialInput !== undefined ? officialInput : prevOfficialNo;
  const nextCurrentNo = currentInput !== undefined ? currentInput : prevCurrentNo;
  const officialChanged = nextOfficialNo.toUpperCase() !== prevOfficialNo.toUpperCase();
  const currentChanged = nextCurrentNo.toUpperCase() !== prevCurrentNo.toUpperCase();

  let nextPreviousNo = prevPreviousNo;
  if (previousInput !== undefined) {
    nextPreviousNo = previousInput;
  } else if (currentChanged) {
    nextPreviousNo = prevCurrentNo;
  }
  const previousChanged = nextPreviousNo !== prevPreviousNo;

  if (!officialChanged && !currentChanged && !previousChanged) {
    throw new Error("No changes detected across Cadet Number fields.");
  }

  if (officialChanged) {
    const officialAvailable = await isCadetNumberAvailable(nextOfficialNo, payload.userId);
    if (!officialAvailable) {
      throw new Error(`Official Historical Cadet Number "${nextOfficialNo}" is already assigned to another Cadet.`);
    }
  }
  if (currentChanged && (!officialChanged || nextCurrentNo.toUpperCase() !== nextOfficialNo.toUpperCase())) {
    const currentAvailable = await isCadetNumberAvailable(nextCurrentNo, payload.userId);
    if (!currentAvailable) {
      throw new Error(`Current Profile Cadet Number "${nextCurrentNo}" is already assigned to another Cadet.`);
    }
  }

  const nowIso = new Date().toISOString();
  const session = getSession();
  const actorName = session?.name || session?.email || "Administrator";
  const actorUid = session?.uid || session?.id || "admin";

  const updatedProfile: CadetProfileRecord = {
    ...prev,
    officialCadetNumber: nextOfficialNo,
    previousProfileCadetNumber: nextPreviousNo,
    currentProfileCadetNumber: nextCurrentNo,
    cadetNumber: nextCurrentNo,
    publicVerificationId: `BNCC-VRF-${sanitizeDocKey(nextCurrentNo)}`,
    cadetNumberChangeReason: reason,
    cadetNumberChangedBy: actorName,
    cadetNumberChangedAt: nowIso,
    updatedAt: nowIso,
  };

  const numberEntry: CadetNumberHistoryEntry = {
    id: makeId("cnh"),
    userId: payload.userId,
    permanentUserId: prev.permanentUserId || derivePermanentUserId(payload.userId),
    centralRecordId: prev.centralRecordId || "",
    officialCadetNumber: nextOfficialNo,
    previousProfileCadetNumber: nextPreviousNo || prevCurrentNo || "None",
    newProfileCadetNumber: nextCurrentNo,
    actionType:
      officialChanged && !currentChanged
        ? "HISTORICAL_NUMBER_CORRECTION"
        : "PROFILE_NUMBER_UPDATE",
    changeReason: reason,
    changedBy: actorName,
    changedByUid: actorUid,
    changedAt: nowIso,
  };

  const changeParts: string[] = [];
  if (officialChanged) changeParts.push(`Official: ${prevOfficialNo} -> ${nextOfficialNo}`);
  if (currentChanged) changeParts.push(`Current Profile: ${prevCurrentNo} -> ${nextCurrentNo}`);
  if (previousChanged) changeParts.push(`Previous Profile: ${prevPreviousNo || "None"} -> ${nextPreviousNo || "None"}`);

  await Promise.all([
    setDoc(profRef, updatedProfile, { merge: true }),
    updateDoc(doc(db, "users", payload.userId), {
      cadetNumber: nextCurrentNo,
      officialCadetNumber: nextOfficialNo,
      currentProfileCadetNumber: nextCurrentNo,
      updatedAt: nowIso,
    }).catch(() => {}),
    setDoc(doc(db, "cadet_profile_number_history", numberEntry.id), numberEntry),
    prev.centralRecordId
      ? updateDoc(doc(db, "central_cadet_records", prev.centralRecordId), {
          cadetNumber: nextOfficialNo,
          officialCadetNumber: nextOfficialNo,
          linkedProfileCadetNumber: nextCurrentNo,
          previousProfileCadetNumber: nextPreviousNo,
          updatedAt: nowIso,
        }).catch(() => {})
      : Promise.resolve(),
    syncPublicCadetProjectionToFirestore(updatedProfile),
    recordFirestoreAuditLog({
      actorUid,
      actorName,
      actorRole: session?.role || "admin",
      action: "CADET_NUMBER_UPDATED",
      targetUserId: payload.userId,
      targetCadetNumber: nextCurrentNo,
      details: `Updated Cadet Numbers (${changeParts.join(" | ")}). Reason: ${reason}`,
    }),
  ]);

  return { cadetProfile: updatedProfile, numberEntry };
}

export async function promoteOrAppointCadet(
  userId: string,
  payload: {
    rank: string;
    appointmentTitle?: string;
    promotionDate: string;
    approvalNotes?: string;
  }
): Promise<CadetProfileRecord | null> {
  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const res = await apiFetch(
    `/api/cadet-system/admin/cadet/${encodeURIComponent(userId)}/promote`,
    {
      method: "POST",
      headers,
      credentials: "include",
      body: JSON.stringify(payload),
    }
  ).catch(() => null);

  let updated: CadetProfileRecord | null = null;
  if (res?.ok && isJsonResponse(res)) {
    const data = await res.json().catch(() => null);
    updated = data?.cadetProfile || null;
  }

  if (hasLiveFirebaseUser()) {
    const ref = doc(db, "cadet_profiles", userId);
    const snap = await getDoc(ref).catch(() => null);
    if (snap?.exists()) {
      const prev = snap.data() as CadetProfileRecord;
      const nowIso = new Date().toISOString();
      const session = getSession();
      const actorUid = session?.uid || session?.id || "admin";
      const actorName = session?.name || "Administrator";

      const next: CadetProfileRecord = {
        ...prev,
        currentRank: payload.rank,
        currentAppointment: payload.appointmentTitle || prev.currentAppointment,
        updatedAt: nowIso,
      };
      await setDoc(ref, next, { merge: true });
      await syncPublicCadetProjectionToFirestore(next);

      const rankId = makeId("rnk");
      await setDoc(doc(db, "cadet_rank_history", rankId), {
        id: rankId,
        userId,
        cadetProfileId: userId,
        rank: payload.rank,
        previousRank: prev.currentRank,
        appointmentTitle: payload.appointmentTitle || prev.currentAppointment || "",
        promotionDate: payload.promotionDate,
        appointmentStartDate: payload.promotionDate,
        approvedByUid: actorUid,
        approvedByName: actorName,
        approvalNotes: payload.approvalNotes || "",
        createdAt: nowIso,
      }).catch(() => {});

      const srvId = makeId("srv");
      await setDoc(doc(db, "cadet_service_records", srvId), {
        id: srvId,
        userId,
        cadetProfileId: userId,
        eventType: "RANK_CHANGE",
        title: `Rank & Appointment Updated: ${payload.rank}`,
        description: `${prev.currentRank} -> ${payload.rank}${payload.appointmentTitle ? ` · ${payload.appointmentTitle}` : ""}`,
        effectiveDate: payload.promotionDate,
        recordedByUid: actorUid,
        recordedByName: actorName,
        createdAt: nowIso,
      }).catch(() => {});

      await recordFirestoreAuditLog({
        actorUid,
        actorName,
        actorRole: session?.role || "admin",
        action: "CADET_PROMOTED",
        targetUserId: userId,
        targetCadetNumber: next.cadetNumber,
        details: `Promoted ${prev.currentRank} -> ${payload.rank}${payload.appointmentTitle ? ` (${payload.appointmentTitle})` : ""}`,
      });

      updated = next;
    }
  }

  return updated;
}

export async function addCadetTraining(
  userId: string,
  payload: Omit<CadetTrainingRecord, "id" | "userId" | "cadetProfileId" | "createdAt">
): Promise<CadetTrainingRecord> {
  const session = getSession();
  const nowIso = new Date().toISOString();
  const record: CadetTrainingRecord = {
    id: makeId("trn"),
    userId,
    cadetProfileId: userId,
    ...payload,
    verifiedBy: session?.name || "Administrator",
    recordedByUid: session?.uid || session?.id || "admin",
    createdAt: nowIso,
  };

  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const res = await apiFetch(
    `/api/cadet-system/admin/cadet/${encodeURIComponent(userId)}/training`,
    {
      method: "POST",
      headers,
      credentials: "include",
      body: JSON.stringify(payload),
    }
  ).catch(() => null);

  if (res?.ok && isJsonResponse(res)) {
    const data = await res.json().catch(() => null);
    if (data?.record) Object.assign(record, data.record);
  }

  if (hasLiveFirebaseUser()) {
    await setDoc(doc(db, "cadet_training_records", record.id), record).catch(() => {});
    const srvId = makeId("srv");
    await setDoc(doc(db, "cadet_service_records", srvId), {
      id: srvId,
      userId,
      cadetProfileId: userId,
      eventType: "TRAINING",
      title: `${record.category}: ${record.title}`,
      description: record.remarks || record.location || "Training recorded",
      effectiveDate: record.startDate,
      recordedByUid: session?.uid || session?.id || "admin",
      recordedByName: session?.name || "Administrator",
      createdAt: nowIso,
    }).catch(() => {});
  }
  return record;
}

export async function recordCadetAttendance(
  userId: string,
  payload: {
    eventType: string;
    eventTitle: string;
    date: string;
    status: "Present" | "Absent" | "Excused" | "Late";
    remarks?: string;
  }
): Promise<CadetAttendanceRecord> {
  const session = getSession();
  const nowIso = new Date().toISOString();
  const record: CadetAttendanceRecord = {
    id: makeId("att"),
    userId,
    cadetProfileId: userId,
    ...payload,
    recordedByUid: session?.uid || session?.id || "admin",
    recordedByName: session?.name || "Administrator",
    createdAt: nowIso,
  };

  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const res = await apiFetch(
    `/api/cadet-system/admin/cadet/${encodeURIComponent(userId)}/attendance`,
    {
      method: "POST",
      headers,
      credentials: "include",
      body: JSON.stringify(payload),
    }
  ).catch(() => null);

  if (res?.ok && isJsonResponse(res)) {
    const data = await res.json().catch(() => null);
    if (data?.record) Object.assign(record, data.record);
  }

  if (hasLiveFirebaseUser()) {
    await setDoc(doc(db, "cadet_attendance", record.id), record).catch(() => {});
  }
  return record;
}

export async function addCadetCertificate(
  userId: string,
  payload: Omit<CadetCertificateRecord, "id" | "userId" | "cadetProfileId" | "createdAt">
): Promise<CadetCertificateRecord> {
  const session = getSession();
  const nowIso = new Date().toISOString();
  const record: CadetCertificateRecord = {
    id: makeId("crt"),
    userId,
    cadetProfileId: userId,
    ...payload,
    verifiedBy: payload.verificationStatus === "Verified" ? session?.name || "Administrator" : "",
    verifiedAt: payload.verificationStatus === "Verified" ? nowIso : "",
    createdAt: nowIso,
  };

  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const res = await apiFetch(
    `/api/cadet-system/admin/cadet/${encodeURIComponent(userId)}/certificate`,
    {
      method: "POST",
      headers,
      credentials: "include",
      body: JSON.stringify(payload),
    }
  ).catch(() => null);

  if (res?.ok && isJsonResponse(res)) {
    const data = await res.json().catch(() => null);
    if (data?.record) Object.assign(record, data.record);
  }

  if (hasLiveFirebaseUser()) {
    await setDoc(doc(db, "cadet_certificates", record.id), record).catch(() => {});
    if (record.verificationStatus === "Verified") {
      const srvId = makeId("srv");
      await setDoc(doc(db, "cadet_service_records", srvId), {
        id: srvId,
        userId,
        cadetProfileId: userId,
        eventType: "CERTIFICATE",
        title: `Verified Certificate: ${record.certificateName}`,
        description: `Issued by ${record.issuingAuthority}`,
        effectiveDate: record.issueDate,
        recordedByUid: session?.uid || session?.id || "admin",
        recordedByName: session?.name || "Administrator",
        createdAt: nowIso,
      }).catch(() => {});
    }
  }
  return record;
}

export async function verifyCadetCertificate(
  userId: string,
  certId: string,
  verificationStatus: "Verified" | "Pending" | "Rejected"
) {
  const session = getSession();
  const nowIso = new Date().toISOString();
  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  await apiFetch(
    `/api/cadet-system/admin/cadet/${encodeURIComponent(userId)}/certificate/${encodeURIComponent(certId)}/verify`,
    {
      method: "PATCH",
      headers,
      credentials: "include",
      body: JSON.stringify({ verificationStatus }),
    }
  ).catch(() => {});

  if (hasLiveFirebaseUser()) {
    await updateDoc(doc(db, "cadet_certificates", certId), {
      verificationStatus,
      verifiedBy: session?.name || "Administrator",
      verifiedAt: nowIso,
    }).catch(() => {});
  }
}

export async function addCadetAchievement(
  userId: string,
  payload: Omit<CadetAchievementRecord, "id" | "userId" | "cadetProfileId" | "recordedByUid" | "recordedByName" | "createdAt">
): Promise<CadetAchievementRecord> {
  const session = getSession();
  const nowIso = new Date().toISOString();
  const record: CadetAchievementRecord = {
    id: makeId("ach"),
    userId,
    cadetProfileId: userId,
    ...payload,
    recordedByUid: session?.uid || session?.id || "admin",
    recordedByName: session?.name || "Administrator",
    createdAt: nowIso,
  };

  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const res = await apiFetch(
    `/api/cadet-system/admin/cadet/${encodeURIComponent(userId)}/achievement`,
    {
      method: "POST",
      headers,
      credentials: "include",
      body: JSON.stringify(payload),
    }
  ).catch(() => null);

  if (res?.ok && isJsonResponse(res)) {
    const data = await res.json().catch(() => null);
    if (data?.record) Object.assign(record, data.record);
  }

  if (hasLiveFirebaseUser()) {
    await setDoc(doc(db, "cadet_achievements", record.id), record).catch(() => {});
    const srvId = makeId("srv");
    await setDoc(doc(db, "cadet_service_records", srvId), {
      id: srvId,
      userId,
      cadetProfileId: userId,
      eventType: "ACHIEVEMENT",
      title: `${record.category}: ${record.title}`,
      description: record.description || record.awardedBy || "Achievement recorded",
      effectiveDate: record.date,
      recordedByUid: session?.uid || session?.id || "admin",
      recordedByName: session?.name || "Administrator",
      createdAt: nowIso,
    }).catch(() => {});
  }
  return record;
}

export async function uploadCadetDocument(
  userId: string,
  payload: {
    documentType: string;
    title: string;
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    fileUrl: string;
    approvalStatus?: "Pending" | "Approved";
  }
): Promise<CadetDocumentRecord> {
  const allowedMimes = ["application/pdf", "image/jpeg", "image/png", "image/webp"];
  if (!allowedMimes.includes(payload.mimeType)) {
    throw new Error("Only PDF, JPG, PNG, and WEBP files are accepted.");
  }
  if (!payload.fileUrl || payload.fileUrl.length > 500000) {
    throw new Error("File exceeds the 350 KB secure storage limit.");
  }

  const session = getSession();
  const nowIso = new Date().toISOString();
  const record: CadetDocumentRecord = {
    id: makeId("doc"),
    userId,
    cadetProfileId: userId,
    documentType: payload.documentType,
    title: payload.title,
    fileName: payload.fileName,
    mimeType: payload.mimeType,
    sizeBytes: payload.sizeBytes,
    fileUrl: payload.fileUrl,
    approvalStatus: payload.approvalStatus === "Approved" ? "Approved" : "Pending",
    uploadedByUid: session?.uid || session?.id || userId,
    uploadedByName: session?.name || "Member",
    approvedBy: payload.approvalStatus === "Approved" ? session?.name || "Administrator" : "",
    approvedAt: payload.approvalStatus === "Approved" ? nowIso : "",
    createdAt: nowIso,
  };

  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const res = await apiFetch(
    `/api/cadet-system/cadet/${encodeURIComponent(userId)}/documents`,
    {
      method: "POST",
      headers,
      credentials: "include",
      body: JSON.stringify(payload),
    }
  ).catch(() => null);

  if (res?.ok && isJsonResponse(res)) {
    const data = await res.json().catch(() => null);
    if (data?.record) Object.assign(record, data.record);
  }

  if (hasLiveFirebaseUser()) {
    await setDoc(doc(db, "cadet_documents", record.id), record).catch(() => {});
  }
  return record;
}

export async function reviewCadetDocument(
  userId: string,
  docId: string,
  approvalStatus: "Approved" | "Rejected" | "Pending"
) {
  const session = getSession();
  const nowIso = new Date().toISOString();
  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  await apiFetch(
    `/api/cadet-system/admin/cadet/${encodeURIComponent(userId)}/documents/${encodeURIComponent(docId)}`,
    {
      method: "PATCH",
      headers,
      credentials: "include",
      body: JSON.stringify({ approvalStatus }),
    }
  ).catch(() => {});

  if (hasLiveFirebaseUser()) {
    await updateDoc(doc(db, "cadet_documents", docId), {
      approvalStatus,
      approvedBy: session?.name || "Administrator",
      approvedAt: nowIso,
    }).catch(() => {});
  }
}

export async function submitProfileUpdateRequest(
  userId: string,
  payload: {
    title: string;
    details: string;
    requestedChanges?: Record<string, { oldValue: string; newValue: string }>;
  }
): Promise<CadetActivityRecord> {
  const nowIso = new Date().toISOString();
  const record: CadetActivityRecord = {
    id: makeId("act"),
    userId,
    cadetProfileId: userId,
    activityType: "profile_update_request",
    title: payload.title,
    details: payload.details,
    requestedChanges: payload.requestedChanges,
    status: "pending",
    createdAt: nowIso,
  };

  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const res = await apiFetch(
    `/api/cadet-system/cadet/${encodeURIComponent(userId)}/update-request`,
    {
      method: "POST",
      headers,
      credentials: "include",
      body: JSON.stringify(payload),
    }
  ).catch(() => null);

  if (res?.ok && isJsonResponse(res)) {
    const data = await res.json().catch(() => null);
    if (data?.record) Object.assign(record, data.record);
  }

  if (hasLiveFirebaseUser()) {
    await setDoc(doc(db, "cadet_activities", record.id), record).catch(() => {});
  }
  return record;
}

export async function reviewProfileUpdateRequest(
  requestId: string,
  status: "approved" | "rejected",
  reviewNote?: string
) {
  const session = getSession();
  const nowIso = new Date().toISOString();
  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  await apiFetch(
    `/api/cadet-system/admin/update-request/${encodeURIComponent(requestId)}`,
    {
      method: "PATCH",
      headers,
      credentials: "include",
      body: JSON.stringify({ status, reviewNote }),
    }
  ).catch(() => {});

  if (hasLiveFirebaseUser()) {
    await updateDoc(doc(db, "cadet_activities", requestId), {
      status,
      reviewNote: reviewNote || "",
      reviewedBy: session?.name || "Administrator",
      reviewedAt: nowIso,
    }).catch(() => {});
  }
}

export async function getCadetAdminAuditLogs(): Promise<AdminAuditLogRecord[]> {
  const merged: AdminAuditLogRecord[] = [];
  try {
    const headers = await getServerAuthHeaders();
    const res = await apiFetch("/api/cadet-system/admin/audit-logs", {
      headers,
      credentials: "include",
    });
    if (res.ok && isJsonResponse(res)) {
      const data = await res.json();
      if (Array.isArray(data?.logs)) merged.push(...data.logs);
    }
  } catch {
    // Continue to sector logs & Firestore
  }
  try {
    const sectorLogs = await fetchSectorLogsFromBackend();
    sectorLogs.forEach((sl) =>
      merged.push({
        id: sl.id,
        actorUid: sl.actorUid,
        actorName: sl.actorName,
        actorRole: sl.actorRole,
        action: sl.type,
        targetUserId: sl.cadetId || sl.cadetNumber,
        details: sl.details,
        timestamp: sl.timestamp,
      })
    );
  } catch {
    // Ignore sector fallback errors
  }
  if (hasLiveFirebaseUser()) {
    try {
      const snap = await getDocs(collection(db, "admin_audit_logs"));
      snap.docs.forEach((d) => merged.push({ id: d.id, ...(d.data() as any) }));
    } catch {
      // Ignore
    }
  }
  return mergeArraysById(merged, []).sort((a, b) =>
    String(b.timestamp || "").localeCompare(String(a.timestamp || ""))
  );
}

export interface PublicVerifyResultWithMeta {
  cadet: PublicCadetVerificationRecord | null;
  source: "local_store" | "live_api" | "firestore";
  lastSyncedAt: string | null;
  isOutdated: boolean;
  outdatedReason: string | null;
}

async function queryLivePublicEndpoints(
  queryStr: string,
  clean: string
): Promise<{
  cadet: PublicCadetVerificationRecord | null;
  source: "live_api" | "firestore";
}> {
  // 1. Try Express /api/public/cadets/verify
  try {
    const res = await apiFetch(`/api/public/cadets/verify?q=${encodeURIComponent(queryStr.trim())}`, {
      cache: "no-store",
    });
    const contentType = String(res.headers.get("content-type") || "").toLowerCase();
    if (res.ok && contentType.includes("application/json")) {
      const data = await res.json();
      if (data?.found && data.cadet) {
        const c = data.cadet as PublicCadetVerificationRecord;
        return {
          cadet: {
            ...c,
            photoUrl: c.publicPhotoApproved ? c.photoUrl : "",
          },
          source: "live_api",
        };
      }
    }
  } catch {
    // Fallback to Firestore single-doc get
  }

  // 2. Try direct Firestore single-doc get (no list enumeration allowed for public)
  const candidateKeys = clean.startsWith("BNCC-VRF-")
    ? [clean, clean.replace(/^BNCC-VRF-/, "")]
    : [clean, `BNCC-VRF-${clean}`];
  for (const docKey of candidateKeys) {
    if (!docKey) continue;
    try {
      const snap = await getDoc(doc(db, "public_cadet_verifications", docKey));
      if (snap.exists()) {
        const c = snap.data() as PublicCadetVerificationRecord;
        return {
          cadet: {
            ...c,
            photoUrl: c.publicPhotoApproved ? c.photoUrl : "",
          },
          source: "firestore",
        };
      }
    } catch {
      // Continue
    }
  }

  return { cadet: null, source: "live_api" };
}

export async function verifyPublicCadetWithMeta(
  queryStr: string,
  options?: { preferLive?: boolean }
): Promise<PublicVerifyResultWithMeta> {
  const clean = sanitizeDocKey(queryStr);
  if (!clean) {
    const store = await loadLocalCadetStore(false);
    return {
      cadet: null,
      source: "local_store",
      lastSyncedAt: store.metadata.lastSyncedAt,
      isOutdated: store.isOutdated,
      outdatedReason: store.outdatedReason,
    };
  }

  if (options?.preferLive) {
    const refreshedLocal = await verifyLocalCadet(queryStr, { forceRefresh: true, recordAudit: false });
    const live = await queryLivePublicEndpoints(queryStr, clean);
    if (live.cadet) {
      return {
        cadet: live.cadet,
        source: live.source,
        lastSyncedAt: refreshedLocal.metadata.lastSyncedAt,
        isOutdated: refreshedLocal.isOutdated,
        outdatedReason: refreshedLocal.outdatedReason,
      };
    }
    if (refreshedLocal.cadet) {
      return {
        cadet: refreshedLocal.cadet,
        source: "local_store",
        lastSyncedAt: refreshedLocal.metadata.lastSyncedAt,
        isOutdated: refreshedLocal.isOutdated,
        outdatedReason: refreshedLocal.outdatedReason,
      };
    }
    return {
      cadet: lookupStaticPublicCadet(queryStr),
      source: "local_store",
      lastSyncedAt: refreshedLocal.metadata.lastSyncedAt,
      isOutdated: refreshedLocal.isOutdated,
      outdatedReason: refreshedLocal.outdatedReason,
    };
  }

  // Default: Read from synchronized local JSON data store first (reduces Firestore dependency)
  const localMatch = await verifyLocalCadet(queryStr);
  if (localMatch.cadet) {
    return {
      cadet: localMatch.cadet,
      source: "local_store",
      lastSyncedAt: localMatch.metadata.lastSyncedAt,
      isOutdated: localMatch.isOutdated,
      outdatedReason: localMatch.outdatedReason,
    };
  }

  // Live fallback only if absent from local store
  const live = await queryLivePublicEndpoints(queryStr, clean);
  if (live.cadet) {
    return {
      cadet: live.cadet,
      source: live.source,
      lastSyncedAt: localMatch.metadata.lastSyncedAt,
      isOutdated: localMatch.isOutdated,
      outdatedReason: localMatch.outdatedReason,
    };
  }

  const staticMatch = lookupStaticPublicCadet(queryStr);
  return {
    cadet: staticMatch,
    source: "local_store",
    lastSyncedAt: localMatch.metadata.lastSyncedAt,
    isOutdated: localMatch.isOutdated,
    outdatedReason: localMatch.outdatedReason,
  };
}

export async function verifyPublicCadet(
  queryStr: string
): Promise<PublicCadetVerificationRecord | null> {
  const res = await verifyPublicCadetWithMeta(queryStr);
  return res.cadet;
}
