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
import { apiFetch } from "../lib/api";
import { derivePermanentUserId, getServerAuthHeaders, getSession, setSession } from "../lib/auth";
import type { CadetPhotoHistoryEntry, CentralCadetRecord } from "../types/centralCadet";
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
    if (res.ok) {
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

  if (res?.ok) {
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
    if (res.ok) {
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
          cadetNumber: linkedCadet?.cadetNumber || raw.cadetNumber || prev?.cadetNumber || "",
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
    if (res.ok) {
      const data = await res.json();
      if (data?.bundle) serverBundle = data.bundle as DynamicProfileBundle;
    }
  } catch {
    // Continue to Firestore
  }

  let fsUser: UserAccountRecord | null = null;
  let fsPersonal: UserPersonalProfile | null = null;
  let fsCadet: CadetProfileRecord | null = null;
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

      if (cadetSnap?.exists()) {
        fsCadet = { id: cadetSnap.id, ...(cadetSnap.data() as any) };
      }
      if (userSnap?.exists()) {
        const u = userSnap.data() as any;
        fsUser = {
          uid: userId,
          permanentUserId: u.permanentUserId || derivePermanentUserId(userId),
          email: u.email || appData?.studentEmail || "",
          displayName: u.displayName || appData?.fullNameEnglish || "BNCC Member",
          photoURL: u.photoURL || appData?.photo || "",
          phone: u.phone || appData?.studentPhone || "",
          role: fsCadet?.cadetStatus === "Active Cadet" ? "cadet" : u.role || "user",
          accountStatus: u.accountStatus || "Active",
          isActive: u.isActive !== false,
          cadetStatus: fsCadet?.cadetStatus || u.cadetStatus || (appData ? "Applicant" : "Standard User"),
          cadetProfileId: fsCadet?.id || u.cadetProfileId || "",
          cadetNumber: fsCadet?.cadetNumber || u.cadetNumber || "",
          applicantId: u.applicantId || appData?.id || "",
          registrationNumber: u.registrationNumber || appData?.registrationNumber || "",
          profileUrl: u.profileUrl || `/profile/${userId}`,
          provider: u.provider,
          emailVerified: u.emailVerified,
          lastLoginAt: u.lastLoginAt,
        };
      }
      if (profSnap?.exists()) {
        fsPersonal = profSnap.data() as UserPersonalProfile;
      } else if (appData || fsUser) {
        fsPersonal = {
          uid: userId,
          permanentUserId: fsUser?.permanentUserId || derivePermanentUserId(userId),
          fullNameEnglish: fsUser?.displayName || appData?.fullNameEnglish || "BNCC Member",
          fullNameBangla: appData?.fullNameBangla || "",
          dob: appData?.dob || "",
          gender: appData?.gender || "",
          bloodGroup: appData?.bloodGroup || "",
          phone: fsUser?.phone || appData?.studentPhone || "",
          email: fsUser?.email || appData?.studentEmail || "",
          emergencyContactName: appData?.emergencyContactName || "",
          emergencyContactPhone: appData?.emergencyContactPhone || "",
          emergencyContactRelation: appData?.emergencyContactRelation || "",
          presentAddress: appData?.presentAddress || "",
          permanentAddress: appData?.permanentAddress || "",
          institution: appData?.collegeName || "Cox's Bazar City College",
          educationalQualification: appData?.studyStatus || "",
          department: appData?.subject || "",
          academicSession: appData?.session || "",
          classRoll: appData?.classRoll || "",
          photoURL: fsUser?.photoURL || appData?.photo || "",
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

  if (!serverBundle && !fsUser && !fsCadet && !fsPersonal) {
    return null;
  }

  const mergedCadet = fsCadet || serverBundle?.cadetProfile || null;
  const fallbackUser: UserAccountRecord = fsUser ||
    serverBundle?.user || {
      uid: userId,
      permanentUserId: derivePermanentUserId(userId),
      email: fsPersonal?.email || "",
      displayName: fsPersonal?.fullNameEnglish || mergedCadet?.fullNameEnglish || "BNCC Member",
      role: mergedCadet?.cadetStatus === "Active Cadet" ? "cadet" : "user",
      accountStatus: "Active",
      cadetStatus: mergedCadet?.cadetStatus || "Standard User",
      cadetProfileId: mergedCadet?.id || "",
      cadetNumber: mergedCadet?.cadetNumber || "",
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

  const resolvedCadetPhoto =
    mergedCadet?.currentPhotoUrl ||
    mergedCadet?.photoUrl ||
    serverBundle?.historicalRecord?.currentPhotoUrl ||
    serverBundle?.historicalRecord?.originalPhotoUrl ||
    serverBundle?.historicalRecord?.profilePhotoUrl ||
    mergedPersonal.photoURL ||
    fallbackUser.photoURL ||
    "";

  const hydratedCadet = mergedCadet
    ? {
        ...mergedCadet,
        photoUrl: resolvedCadetPhoto,
        currentPhotoUrl: mergedCadet.currentPhotoUrl || resolvedCadetPhoto,
        originalPhotoUrl:
          mergedCadet.originalPhotoUrl ||
          serverBundle?.historicalRecord?.originalPhotoUrl ||
          serverBundle?.historicalRecord?.profilePhotoUrl ||
          "",
      }
    : null;

  return {
    user: {
      ...fallbackUser,
      photoURL: resolvedCadetPhoto || fallbackUser.photoURL || "",
      cadetStatus: hydratedCadet?.cadetStatus || fallbackUser.cadetStatus,
      cadetProfileId: hydratedCadet?.id || fallbackUser.cadetProfileId,
      cadetNumber: hydratedCadet?.cadetNumber || fallbackUser.cadetNumber,
    },
    userProfile: {
      ...mergedPersonal,
      photoURL: resolvedCadetPhoto || mergedPersonal.photoURL || "",
    },
    cadetProfile: hydratedCadet,
    historicalRecord: serverBundle?.historicalRecord || null,
    profileLink: serverBundle?.profileLink || null,
    photoHistory: serverBundle?.photoHistory || [],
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
  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const res = await apiFetch(`/api/cadet-system/profile/${encodeURIComponent(userId)}/photo`, {
    method: "POST",
    headers,
    credentials: "include",
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.photoUrl) {
    throw new Error(data?.error || "Failed to update profile photograph.");
  }

  // Sync active session photo for immediate navigation & UI refresh
  const currentSess = getSession();
  if (currentSess && (currentSess.uid === userId || currentSess.id === userId)) {
    setSession({
      ...currentSess,
      photoURL: data.photoUrl,
    });
  }

  // Mirror updates into Firestore if client has live Firebase Auth
  if (hasLiveFirebaseUser()) {
    const nowIso = new Date().toISOString();
    await Promise.all([
      updateDoc(doc(db, "users", userId), {
        photoURL: data.photoUrl,
        updatedAt: nowIso,
      }).catch(() => {}),
      setDoc(
        doc(db, "user_profiles", userId),
        {
          uid: userId,
          photoURL: data.photoUrl,
          updatedAt: nowIso,
        },
        { merge: true }
      ).catch(() => {}),
      data.cadetProfile
        ? setDoc(doc(db, "cadet_profiles", userId), data.cadetProfile, { merge: true }).catch(() => {})
        : Promise.resolve(),
      data.historicalRecord?.internalRecordId
        ? setDoc(
            doc(db, "central_cadet_records", data.historicalRecord.internalRecordId),
            data.historicalRecord,
            { merge: true }
          ).catch(() => {})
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

  if (hasLiveFirebaseUser()) {
    await setDoc(doc(db, "user_profiles", userId), fullPayload, { merge: true }).catch(() => {});
  }

  if (res?.ok) {
    const data = await res.json().catch(() => null);
    if (data?.userProfile) return data.userProfile;
  }
  return fullPayload;
}

export async function isCadetNumberAvailable(cadetNumber: string, excludeUserId?: string): Promise<boolean> {
  const clean = sanitizeDocKey(cadetNumber);
  if (!clean) return false;
  const { cadetProfiles } = await listRegisteredUsersAndCadets();
  const conflict = cadetProfiles.some(
    (c) => sanitizeDocKey(c.cadetNumber) === clean && c.userId !== excludeUserId
  );
  if (conflict) return false;

  if (hasLiveFirebaseUser()) {
    try {
      const pubSnap = await getDoc(doc(db, "public_cadet_verifications", clean));
      if (pubSnap.exists() && pubSnap.data()?.cadetProfileId !== excludeUserId) {
        return false;
      }
    } catch {
      // Ignore if rules block or offline
    }
  }
  return true;
}

async function syncPublicCadetProjectionToFirestore(cadet: CadetProfileRecord) {
  if (!hasLiveFirebaseUser()) return;
  const projection: PublicCadetVerificationRecord = {
    id: cadet.publicVerificationId,
    cadetProfileId: cadet.id || cadet.userId,
    publicVerificationId: cadet.publicVerificationId,
    cadetNumber: cadet.cadetNumber,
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

  const keyByNumber = sanitizeDocKey(cadet.cadetNumber);
  const keyByVerifyId = sanitizeDocKey(cadet.publicVerificationId);
  await Promise.all([
    setDoc(doc(db, "public_cadet_verifications", keyByNumber), projection, { merge: true }).catch(() => {}),
    keyByVerifyId && keyByVerifyId !== keyByNumber
      ? setDoc(doc(db, "public_cadet_verifications", keyByVerifyId), projection, { merge: true }).catch(() => {})
      : Promise.resolve(),
  ]);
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
}): Promise<CadetProfileRecord> {
  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const cleanNumber = input.cadetNumber.trim().toUpperCase();
  const permId = input.permanentUserId || derivePermanentUserId(input.userId);
  const nowIso = new Date().toISOString();
  const session = getSession();
  const actorUid = session?.uid || session?.id || "admin";
  const actorName = session?.name || session?.email || "Administrator";

  let created: CadetProfileRecord = {
    id: input.userId,
    userId: input.userId,
    permanentUserId: permId,
    applicantId: input.applicantId || "",
    cadetNumber: cleanNumber,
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
    body: JSON.stringify({ ...input, cadetNumber: cleanNumber }),
  });

  if (!res.ok) {
    const errBody = await res.json().catch(() => null);
    if (res.status === 409 || res.status === 400 || res.status === 403) {
      throw new Error(errBody?.error || "Cadet designation failed.");
    }
  } else {
    const data = await res.json().catch(() => null);
    if (data?.cadetProfile) created = data.cadetProfile;
  }

  if (hasLiveFirebaseUser()) {
    const existingSnap = await getDoc(doc(db, "cadet_profiles", input.userId)).catch(() => null);
    if (existingSnap?.exists()) {
      throw new Error("এই ব্যবহারকারীর নামে ইতিমধ্যেই একটি Cadet Profile রয়েছে।");
    }
    const available = await isCadetNumberAvailable(cleanNumber, input.userId);
    if (!available) {
      throw new Error(`Cadet Number "${cleanNumber}" ইতিমধ্যেই ব্যবহৃত হয়েছে।`);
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
        action: "CADET_DESIGNATED",
        targetUserId: input.userId,
        targetCadetNumber: created.cadetNumber,
        details: `Designated ${created.fullNameEnglish} as ${created.cadetStatus} [${created.cadetNumber}]`,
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
  if (res?.ok) {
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
  if (res?.ok) {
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

  if (res?.ok) {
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

  if (res?.ok) {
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

  if (res?.ok) {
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

  if (res?.ok) {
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

  if (res?.ok) {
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

  if (res?.ok) {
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
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data?.logs)) merged.push(...data.logs);
    }
  } catch {
    // Continue to Firestore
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

export async function verifyPublicCadet(
  queryStr: string
): Promise<PublicCadetVerificationRecord | null> {
  const clean = sanitizeDocKey(queryStr);
  if (!clean) return null;

  // 1. Try public API endpoint (handles all environments without auth)
  try {
    const res = await apiFetch(`/api/public/cadets/verify?q=${encodeURIComponent(queryStr.trim())}`);
    if (res.ok) {
      const data = await res.json();
      if (data?.found && data.cadet) {
        const c = data.cadet as PublicCadetVerificationRecord;
        return {
          ...c,
          photoUrl: c.publicPhotoApproved ? c.photoUrl : "",
        };
      }
    }
  } catch {
    // Fallback to Firestore single-doc get on public projection
  }

  // 2. Try direct Firestore single-doc get (no list enumeration allowed for public)
  try {
    const snap = await getDoc(doc(db, "public_cadet_verifications", clean));
    if (snap.exists()) {
      const c = snap.data() as PublicCadetVerificationRecord;
      return {
        ...c,
        photoUrl: c.publicPhotoApproved ? c.photoUrl : "",
      };
    }
  } catch {
    // Not found or unreachable
  }

  return null;
}
