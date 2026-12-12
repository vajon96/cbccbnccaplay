import {
  auth,
  db,
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  limit,
  setDoc,
  updateDoc,
  writeBatch,
  Timestamp,
  OperationType,
  reportFirestoreListenerError,
} from "../firebase";
import { apiFetch, isJsonResponse } from "../lib/api";
import {
  derivePermanentUserId,
  getServerAuthHeaders,
  recoverServerAuthHeaders,
} from "../lib/auth";
import type { CentralCadetRecord } from "../types/centralCadet";
import type {
  AccountLinkingStatus,
  ProfileAuditLogEntry,
  ProfileCorrectionDocument,
  ProfileCorrectionRequest,
  ProfileCorrectionRequestStatus,
} from "../types/cadetProfile";

export interface EditableProfileFieldDef {
  key: string;
  label: string;
  isSensitive: boolean;
  inputType?: "text" | "date" | "select";
  options?: string[];
  placeholder?: string;
}

export const EDITABLE_PROFILE_FIELDS: EditableProfileFieldDef[] = [
  { key: "cadetNumber", label: "Cadet Number", isSensitive: true, placeholder: "Enter requested Cadet Number" },
  { key: "fullName", label: "Full Name (English)", isSensitive: true, placeholder: "Enter full legal name in English" },
  { key: "banglaName", label: "Full Name (Bangla)", isSensitive: true, placeholder: "বাংলায় পূর্ণ নাম লিখুন" },
  { key: "fatherName", label: "Father's Name", isSensitive: true, placeholder: "Enter Father's full name" },
  { key: "motherName", label: "Mother's Name", isSensitive: true, placeholder: "Enter Mother's full name" },
  { key: "dateOfBirth", label: "Date of Birth", isSensitive: true, inputType: "date" },
  {
    key: "gender",
    label: "Gender",
    isSensitive: false,
    inputType: "select",
    options: ["Male", "Female", "Other"],
  },
  {
    key: "bloodGroup",
    label: "Blood Group",
    isSensitive: false,
    inputType: "select",
    options: ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"],
  },
  { key: "mobileNumber", label: "Mobile Number", isSensitive: false, placeholder: "e.g., 01XXXXXXXXX" },
  { key: "emailAddress", label: "Email Address", isSensitive: false, placeholder: "Enter verified email address" },
  { key: "institution", label: "Educational Institution", isSensitive: false, placeholder: "e.g., Cox's Bazar City College" },
  { key: "departmentOrGroup", label: "Department / Group", isSensitive: false, placeholder: "e.g., Science / Humanities / BBA" },
  { key: "educationalQualification", label: "Educational Qualification", isSensitive: false, placeholder: "e.g., HSC / Honours" },
  { key: "presentAddress", label: "Present Address", isSensitive: false, placeholder: "Village / Road / Area, Upazila, District" },
  { key: "permanentAddress", label: "Permanent Address", isSensitive: false, placeholder: "Permanent home address" },
  { key: "batch", label: "BNCC Batch", isSensitive: true, placeholder: "e.g., 2024" },
  {
    key: "wing",
    label: "BNCC Wing",
    isSensitive: true,
    inputType: "select",
    options: ["Army", "Navy", "Air"],
  },
  { key: "rank", label: "BNCC Rank", isSensitive: true, placeholder: "e.g., Cadet / Lance Corporal / Corporal" },
  { key: "platoonResponsibility", label: "Platoon / Appointment", isSensitive: false, placeholder: "e.g., Section Commander / General Cadet" },
  { key: "servicePeriod", label: "Service Period", isSensitive: true, placeholder: "e.g., 2023 - 2025" },
  { key: "emergencyContactName", label: "Emergency Contact Name", isSensitive: false, placeholder: "Guardian full name" },
  { key: "emergencyContactPhone", label: "Emergency Contact Phone", isSensitive: false, placeholder: "01XXXXXXXXX" },
];

export interface CadetLinkingAccountSummary {
  uid: string;
  permanentUserId: string;
  displayName: string;
  email: string;
  phone: string;
  fatherName: string;
  motherName: string;
  dob: string;
  institution: string;
  photoURL: string;
  centralPhotoUrl?: string;
  userProfilePhotoUrl?: string;
  requestedCadetNumber?: string | null;
  registrationDate: string;
  accountStatus: string;
  verificationStatus?: string;
  accountType: "Cadet";
  linkingStatus: AccountLinkingStatus;
  linkingRemarks: string;
  additionalInfoResponse: string;
  linkedHistoricalCadetId: string | null;
  linkedCadetNumber: string | null;
  linkedBy: string | null;
  linkedByName: string | null;
  linkedAt: string | null;
  cadetStatus: string;
  cadetProfileSummary: {
    cadetNumber: string;
    wing: string;
    rank: string;
    batch: string;
    cadetStatus: string;
  } | null;
  historicalRecordSummary: {
    internalRecordId: string;
    cadetNumber: string;
    fullName: string;
    banglaName?: string;
    batch?: string;
    wing: string;
    regiment?: string;
    battalion?: string;
    company?: string;
    institution?: string;
    documentsCount?: number;
    rank?: string;
    isFormerCadet: boolean;
    profilePhotoUrl?: string;
  } | null;
}

export interface CadetLinkingCounts {
  total: number;
  unlinked: number;
  underReview: number;
  additionalInfo: number;
  linked: number;
  rejected: number;
}

export interface CadetLinkingHistoryEntry {
  id: string;
  action: string;
  userId?: string;
  cadetRecordId?: string;
  cadetNumber?: string;
  actorName: string;
  details: string;
  notes?: string;
  status?: string;
  timestamp: string;
}

export interface CadetLinkingCompareResult {
  account: {
    uid: string;
    permanentUserId: string;
    displayName: string;
    email: string;
    phone: string;
    fatherName: string;
    motherName: string;
    dob: string;
    institution: string;
    registrationDate: string;
    requestedCadetNumber?: string | null;
    userProfilePhotoUrl?: string;
    linkingStatus: AccountLinkingStatus;
    additionalInfoResponse: string;
    linkingRemarks: string;
  };
  historicalRecord: CentralCadetRecord;
  conflicts: {
    recordLinkedToOtherUser: boolean;
    existingOwnerUserId: string | null;
    existingOwnerName: string | null;
    userLinkedToOtherRecord: boolean;
    userExistingCadetNumber: string | null;
  };
}

export interface CorrectionRequestCounts {
  total: number;
  pending: number;
  additionalInfo: number;
  approved: number;
  rejected: number;
}

function hasLiveFirebaseUser(): boolean {
  return Boolean(auth.currentUser && !auth.currentUser.isAnonymous);
}

function cleanFirestoreData<T extends Record<string, any>>(input: T): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(input || {})) {
    if (v === undefined) continue;
    if (Array.isArray(v)) {
      out[k] = v.map((item) =>
        item && typeof item === "object" && !(item instanceof Date) ? cleanFirestoreData(item) : item
      );
    } else if (v !== null && typeof v === "object" && !(v instanceof Date) && typeof (v as any).toMillis !== "function") {
      out[k] = cleanFirestoreData(v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

function sanitizeDocKey(input: string): string {
  return String(input || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_.:-]/g, "-");
}

function makeId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

async function parseApiJson<T>(res: Response, fallbackError: string): Promise<T> {
  if (isJsonResponse(res)) {
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(data?.error || fallbackError);
    }
    return data as T;
  }
  if (!res.ok) {
    throw new Error(fallbackError);
  }
  throw new Error("Unexpected non-JSON server response.");
}

async function linkingApiFetch(
  path: string,
  init: RequestInit = {},
  extraHeaders?: Record<string, string>
): Promise<Response> {
  const initialHeaders = await getServerAuthHeaders(extraHeaders);
  let res = await apiFetch(path, {
    ...init,
    headers: initialHeaders,
    credentials: "include",
  });

  if (res.status === 401 || res.status === 403) {
    const recoveredHeaders = await recoverServerAuthHeaders(extraHeaders);
    if (recoveredHeaders.Authorization) {
      res = await apiFetch(path, {
        ...init,
        headers: recoveredHeaders,
        credentials: "include",
      });
    }
  }
  return res;
}

async function safeListFirestoreDocs(
  collectionName: string,
  maxItems: number = 500
): Promise<any[] | null> {
  if (!hasLiveFirebaseUser()) return null;
  try {
    const snap = await getDocs(query(collection(db, collectionName), limit(maxItems)));
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as any) }));
  } catch (err: any) {
    const code = String(err?.code || "");
    if (code !== "cancelled") {
      reportFirestoreListenerError(err, OperationType.LIST, collectionName);
    }
    return null;
  }
}

function getCentralPhotoFromRecord(rec: any): string {
  if (!rec) return "";
  return String(
    rec.originalPhotoUrl ||
      rec.profilePhotoUrl ||
      rec.rawImportedFields?.["Photo File"] ||
      ""
  ).trim();
}

const LINKING_STATUS_SORT_ORDER: Record<string, number> = {
  "Additional Information Required": 0,
  "Under Review": 1,
  Unlinked: 2,
  Rejected: 3,
  Linked: 4,
};

function computeLinkingCounts(accounts: CadetLinkingAccountSummary[]): CadetLinkingCounts {
  return {
    total: accounts.length,
    unlinked: accounts.filter((a) => a.linkingStatus === "Unlinked").length,
    underReview: accounts.filter((a) => a.linkingStatus === "Under Review").length,
    additionalInfo: accounts.filter((a) => a.linkingStatus === "Additional Information Required").length,
    linked: accounts.filter((a) => a.linkingStatus === "Linked").length,
    rejected: accounts.filter((a) => a.linkingStatus === "Rejected").length,
  };
}

function filterAndSortLinkingAccounts(
  accounts: CadetLinkingAccountSummary[],
  statusFilter: string,
  q: string
): CadetLinkingAccountSummary[] {
  const normQ = q.trim().toLowerCase();
  const filtered = accounts.filter((a) => {
    if (statusFilter !== "ALL" && a.linkingStatus !== statusFilter) return false;
    if (normQ) {
      const hay = [
        a.uid,
        a.permanentUserId,
        a.displayName,
        a.email,
        a.phone,
        a.fatherName,
        a.motherName,
        a.requestedCadetNumber,
        a.linkedCadetNumber,
        a.linkedHistoricalCadetId,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      if (!hay.includes(normQ)) return false;
    }
    return true;
  });

  filtered.sort((a, b) => {
    const diff =
      (LINKING_STATUS_SORT_ORDER[a.linkingStatus] ?? 9) -
      (LINKING_STATUS_SORT_ORDER[b.linkingStatus] ?? 9);
    if (diff !== 0) return diff;
    return String(b.registrationDate || "").localeCompare(String(a.registrationDate || ""));
  });
  return filtered;
}

async function loadFirestoreLinkingBundle(): Promise<{
  accounts: CadetLinkingAccountSummary[];
  users: any[];
  userProfiles: any[];
  cadetProfiles: any[];
  centralRecords: any[];
} | null> {
  if (!hasLiveFirebaseUser()) return null;
  const [users, userProfiles, cadetProfiles, centralRecords, cadetDocuments] = await Promise.all([
    safeListFirestoreDocs("users", 500),
    safeListFirestoreDocs("user_profiles", 500),
    safeListFirestoreDocs("cadet_profiles", 500),
    safeListFirestoreDocs("central_cadet_records", 500),
    safeListFirestoreDocs("cadet_documents", 500),
  ]);

  if (!users && !cadetProfiles) {
    return null;
  }

  const usersList = users || [];
  const upList = userProfiles || [];
  const cpList = cadetProfiles || [];
  const crList = centralRecords || [];
  const docsList = cadetDocuments || [];

  const seenUids = new Set<string>();
  const combinedUsers: any[] = [];
  for (const u of usersList) {
    const uid = String(u?.uid || u?.id || "").trim();
    if (!uid || seenUids.has(uid)) continue;
    seenUids.add(uid);
    combinedUsers.push({ ...u, uid });
  }
  for (const cp of cpList) {
    const uid = String(cp?.userId || cp?.id || "").trim();
    if (!uid || seenUids.has(uid)) continue;
    seenUids.add(uid);
    combinedUsers.push({
      uid,
      permanentUserId: cp.permanentUserId || derivePermanentUserId(uid),
      displayName: cp.fullNameEnglish || cp.fullNameBangla || "Cadet User",
      email: cp.emailAddress || "",
      phone: cp.mobileNumber || "",
      fatherName: cp.fatherName || "",
      motherName: cp.motherName || "",
      dob: cp.dob || "",
      institution: cp.institution || "Cox's Bazar City College",
      photoURL: cp.photoUrl || "",
      personalPhotoUrl: cp.personalPhotoUrl || "",
      accountType: "Cadet",
      role: cp.cadetStatus === "Active Cadet" || cp.cadetStatus === "Ex-Cadet" ? "cadet" : "user",
      cadetStatus: cp.cadetStatus || "Standard User",
      cadetProfileId: cp.id || uid,
      cadetNumber: cp.cadetNumber || "",
      linkedHistoricalCadetId: cp.centralRecordId || null,
      linkedCadetNumber: cp.currentProfileCadetNumber || cp.cadetNumber || null,
      linkingStatus: cp.linkingStatus || "Linked",
      registrationDate: cp.createdAt || "",
    });
  }

  const accounts = combinedUsers
    .map((u: any): CadetLinkingAccountSummary | null => {
      const cp = cpList.find((c: any) => (c?.userId || c?.id) === u.uid) || null;
      const up = upList.find((p: any) => (p?.uid || p?.id) === u.uid) || null;
      const centralRec =
        crList.find(
          (r: any) =>
            (u.linkedHistoricalCadetId && r.internalRecordId === u.linkedHistoricalCadetId) ||
            (cp?.centralRecordId && r.internalRecordId === cp.centralRecordId) ||
            (r.claimStatus === "CLAIMED" && r.claimedByUserId === u.uid)
        ) || null;

      const isStaffOnly =
        [
          "super_admin",
          "admin",
          "moderator",
          "sub_admin",
          "exam_admin",
          "qr_admin",
          "attendance_officer",
        ].includes(String(u.role || "")) &&
        u.accountType !== "Cadet" &&
        !cp &&
        !centralRec;
      if (isStaffOnly) return null;

      const isPureApplicant =
        u.accountType === "Applicant" ||
        (Boolean(u.applicantId) && !cp && !centralRec && u.accountType !== "Cadet");
      if (isPureApplicant) return null;

      const normalizedStatus = (u.linkingStatus ||
        (centralRec || cp?.cadetStatus === "Active Cadet" || cp?.cadetStatus === "Ex-Cadet"
          ? "Linked"
          : "Unlinked")) as AccountLinkingStatus;

      const centralPhotoUrl = centralRec
        ? getCentralPhotoFromRecord(centralRec)
        : cp?.originalPhotoUrl || "";
      const userProfilePhotoUrl =
        up?.personalPhotoUrl || cp?.personalPhotoUrl || u.personalPhotoUrl || "";
      const resolvedDisplayPhoto =
        userProfilePhotoUrl || centralPhotoUrl || cp?.photoUrl || u.photoURL || up?.photoURL || "";
      const verificationStatus =
        cp?.verificationStatus ||
        (normalizedStatus === "Linked"
          ? "Verified"
          : normalizedStatus === "Rejected"
          ? "Rejected"
          : "Pending");
      const documentsCount = docsList.filter((d: any) => d?.userId === u.uid).length;

      return {
        uid: u.uid,
        permanentUserId: u.permanentUserId || derivePermanentUserId(u.uid),
        displayName: u.displayName || up?.fullNameEnglish || "Cadet User",
        email: u.email || up?.email || "",
        phone: u.phone || up?.phone || "",
        fatherName: u.fatherName || up?.fatherName || cp?.fatherName || "",
        motherName: u.motherName || up?.motherName || cp?.motherName || "",
        dob: u.dob || up?.dob || cp?.dob || "",
        institution: u.institution || up?.institution || cp?.institution || "Cox's Bazar City College",
        photoURL: resolvedDisplayPhoto,
        centralPhotoUrl,
        userProfilePhotoUrl,
        requestedCadetNumber: u.requestedCadetNumber || null,
        registrationDate: u.registrationDate || u.createdAt || "",
        accountStatus: u.accountStatus || (u.isActive === false ? "Suspended" : "Active"),
        verificationStatus,
        accountType: "Cadet",
        linkingStatus: normalizedStatus,
        linkingRemarks: u.linkingRemarks || "",
        additionalInfoResponse: u.additionalInfoResponse || "",
        linkedHistoricalCadetId:
          u.linkedHistoricalCadetId || centralRec?.internalRecordId || cp?.centralRecordId || null,
        linkedCadetNumber:
          u.linkedCadetNumber ||
          centralRec?.cadetNumber ||
          cp?.currentProfileCadetNumber ||
          cp?.cadetNumber ||
          null,
        linkedBy: u.linkedBy || centralRec?.claimApprovedBy || null,
        linkedByName: u.linkedByName || centralRec?.claimApprovedByName || null,
        linkedAt: u.linkedAt || centralRec?.claimedAt || null,
        cadetStatus:
          cp?.cadetStatus || (centralRec?.isFormerCadet ? "Ex-Cadet" : u.cadetStatus || "Standard User"),
        cadetProfileSummary: cp
          ? {
              cadetNumber: cp.cadetNumber,
              wing: cp.wing,
              rank: cp.currentRank,
              batch: cp.batch || cp.joiningDate,
              cadetStatus: cp.cadetStatus,
            }
          : null,
        historicalRecordSummary: centralRec
          ? {
              internalRecordId: centralRec.internalRecordId,
              cadetNumber: centralRec.cadetNumber,
              fullName: centralRec.fullName,
              banglaName: centralRec.banglaName,
              batch: centralRec.batch,
              wing: centralRec.wing,
              regiment: centralRec.regiment || cp?.regiment || "Karnaphuli Regiment",
              battalion: centralRec.battalion || cp?.battalion || "15 BNCC Battalion",
              company: centralRec.company || cp?.company || "E Company",
              institution: centralRec.institution || "Cox's Bazar City College",
              documentsCount,
              rank: centralRec.rank,
              isFormerCadet: centralRec.isFormerCadet,
              profilePhotoUrl: getCentralPhotoFromRecord(centralRec),
            }
          : null,
      };
    })
    .filter((item): item is CadetLinkingAccountSummary => item !== null);

  return {
    accounts,
    users: combinedUsers,
    userProfiles: upList,
    cadetProfiles: cpList,
    centralRecords: crList,
  };
}

async function hydrateServerSnapshot(payload: {
  users?: any[];
  userProfiles?: any[];
  cadetProfiles?: any[];
  centralRecords?: any[];
}): Promise<void> {
  try {
    await linkingApiFetch(
      "/api/admin/cadet-linking/hydrate-users",
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
      { "Content-Type": "application/json" }
    );
  } catch {
    // Non-blocking hydration
  }
}

async function hydrateSingleUserAndRecordFromFirestore(
  userId: string,
  recordId?: string
): Promise<boolean> {
  if (!hasLiveFirebaseUser() || !userId) return false;
  try {
    const [uSnap, upSnap, cpSnap, recSnap] = await Promise.all([
      getDoc(doc(db, "users", userId)).catch(() => null),
      getDoc(doc(db, "user_profiles", userId)).catch(() => null),
      getDoc(doc(db, "cadet_profiles", userId)).catch(() => null),
      recordId ? getDoc(doc(db, "central_cadet_records", recordId)).catch(() => null) : Promise.resolve(null),
    ]);
    const users = uSnap?.exists() ? [{ ...(uSnap.data() as any), uid: userId }] : [];
    const userProfiles = upSnap?.exists() ? [{ ...(upSnap.data() as any), uid: userId }] : [];
    const cadetProfiles = cpSnap?.exists() ? [{ ...(cpSnap.data() as any), userId }] : [];
    const centralRecords = recSnap?.exists()
      ? [{ ...(recSnap.data() as any), internalRecordId: recordId }]
      : [];
    if (users.length === 0 && cadetProfiles.length === 0 && centralRecords.length === 0) {
      return false;
    }
    const res = await linkingApiFetch(
      "/api/admin/cadet-linking/hydrate-users",
      {
        method: "POST",
        body: JSON.stringify({ users, userProfiles, cadetProfiles, centralRecords }),
      },
      { "Content-Type": "application/json" }
    );
    return res.ok;
  } catch {
    return false;
  }
}

// =========================================================================
// ADMIN CADET ACCOUNT LINKING API + FIRESTORE MIRROR
// =========================================================================

export async function fetchCadetLinkingAccounts(
  statusFilter: string = "ALL",
  q: string = ""
): Promise<{ accounts: CadetLinkingAccountSummary[]; counts: CadetLinkingCounts }> {
  const params = new URLSearchParams();
  if (statusFilter) params.set("status", statusFilter);
  if (q.trim()) params.set("q", q.trim());

  let serverResult: { accounts: CadetLinkingAccountSummary[]; counts: CadetLinkingCounts } | null = null;
  let serverError: Error | null = null;

  try {
    const res = await linkingApiFetch(`/api/admin/cadet-linking/accounts?${params.toString()}`);
    serverResult = await parseApiJson<{
      accounts: CadetLinkingAccountSummary[];
      counts: CadetLinkingCounts;
    }>(res, "Failed to fetch Cadet accounts for linking.");
  } catch (err: any) {
    serverError = err instanceof Error ? err : new Error("Failed to fetch Cadet accounts for linking.");
  }

  if (hasLiveFirebaseUser()) {
    const fsBundle = await loadFirestoreLinkingBundle().catch(() => null);
    if (fsBundle) {
      const mergedMap = new Map<string, CadetLinkingAccountSummary>();
      for (const acc of fsBundle.accounts) {
        mergedMap.set(acc.uid, acc);
      }
      if (serverResult) {
        for (const acc of serverResult.accounts) {
          const prev = mergedMap.get(acc.uid);
          mergedMap.set(acc.uid, prev ? { ...prev, ...acc } : acc);
        }
      }

      const allMergedAccounts = Array.from(mergedMap.values());
      const missingUserSnapshots = fsBundle.users.filter(
        (u) => !serverResult?.accounts.some((sa) => sa.uid === u.uid)
      );
      if (serverResult && (missingUserSnapshots.length > 0 || fsBundle.centralRecords.length > 0)) {
        await hydrateServerSnapshot({
          users: missingUserSnapshots.length > 0 ? fsBundle.users : [],
          userProfiles: missingUserSnapshots.length > 0 ? fsBundle.userProfiles : [],
          cadetProfiles: missingUserSnapshots.length > 0 ? fsBundle.cadetProfiles : [],
          centralRecords: fsBundle.centralRecords,
        });
      }

      const filteredAccounts = filterAndSortLinkingAccounts(allMergedAccounts, statusFilter, q);
      const baseCounts = computeLinkingCounts(allMergedAccounts);
      const counts: CadetLinkingCounts =
        serverResult && statusFilter === "ALL" && !q.trim()
          ? baseCounts
          : serverResult
          ? {
              total: Math.max(serverResult.counts.total, baseCounts.total),
              unlinked: Math.max(serverResult.counts.unlinked, baseCounts.unlinked),
              underReview: Math.max(serverResult.counts.underReview, baseCounts.underReview),
              additionalInfo: Math.max(
                serverResult.counts.additionalInfo,
                baseCounts.additionalInfo
              ),
              linked: Math.max(serverResult.counts.linked, baseCounts.linked),
              rejected: Math.max(serverResult.counts.rejected, baseCounts.rejected),
            }
          : baseCounts;

      return { accounts: filteredAccounts, counts };
    }
  }

  if (serverResult) {
    return serverResult;
  }

  throw serverError || new Error("Failed to fetch Cadet accounts for linking.");
}

export async function searchHistoricalCadetsForLinking(
  q: string,
  claimStatus: string = "ALL"
): Promise<{ records: CentralCadetRecord[]; totalMatched: number }> {
  const params = new URLSearchParams();
  if (q.trim()) params.set("q", q.trim());
  if (claimStatus) params.set("claimStatus", claimStatus);

  let serverData: { records: CentralCadetRecord[]; totalMatched: number } | null = null;
  let serverError: Error | null = null;

  try {
    const res = await linkingApiFetch(`/api/admin/cadet-linking/search-historical?${params.toString()}`);
    serverData = await parseApiJson<{ records: CentralCadetRecord[]; totalMatched: number }>(
      res,
      "Failed to search historical cadet database."
    );
  } catch (err: any) {
    serverError = err instanceof Error ? err : new Error("Failed to search historical cadet database.");
  }

  if (hasLiveFirebaseUser() && (!serverData || serverData.records.length === 0)) {
    const fsRecords = await safeListFirestoreDocs("central_cadet_records", 500);
    if (fsRecords) {
      const upperQ = q.trim().toUpperCase();
      const lowerQ = q.trim().toLowerCase();
      const matched = (fsRecords as CentralCadetRecord[]).filter((r) => {
        if (claimStatus !== "ALL" && r.claimStatus !== claimStatus) return false;
        if (!upperQ) return true;
        const fields = [
          r.cadetNumber,
          r.exCadetNumber,
          r.officialCadetNumber,
          r.internalRecordId,
          r.fullName,
          r.banglaName,
          r.fatherName,
          r.motherName,
          r.batch,
          r.wing,
          r.mobileNumber,
          r.emailAddress,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        return fields.includes(lowerQ) || fields.toUpperCase().includes(upperQ);
      });

      const mergedMap = new Map<string, CentralCadetRecord>();
      for (const r of serverData?.records || []) mergedMap.set(r.internalRecordId, r);
      for (const r of matched.slice(0, 100)) {
        if (!mergedMap.has(r.internalRecordId)) {
          mergedMap.set(r.internalRecordId, {
            ...r,
            regiment: r.regiment || "Karnaphuli Regiment",
            battalion: r.battalion || "15 BNCC Battalion",
            company: r.company || "E Company",
            centralPhotoUrl: getCentralPhotoFromRecord(r),
          } as CentralCadetRecord);
        }
      }
      const records = Array.from(mergedMap.values());
      return {
        records,
        totalMatched: Math.max(serverData?.totalMatched || 0, matched.length),
      };
    }
  }

  if (serverData) return serverData;
  throw serverError || new Error("Failed to search historical cadet database.");
}

export async function compareCadetAccountWithHistorical(
  userId: string,
  recordId: string
): Promise<CadetLinkingCompareResult> {
  const path = `/api/admin/cadet-linking/compare/${encodeURIComponent(userId)}/${encodeURIComponent(recordId)}`;
  let res = await linkingApiFetch(path);

  if (res.status === 404 && hasLiveFirebaseUser()) {
    const hydrated = await hydrateSingleUserAndRecordFromFirestore(userId, recordId);
    if (hydrated) {
      res = await linkingApiFetch(path);
    }
  }

  if (res.ok) {
    return parseApiJson<CadetLinkingCompareResult>(
      res,
      "Failed to compare Cadet account and historical record."
    );
  }

  if (hasLiveFirebaseUser()) {
    try {
      const [uSnap, upSnap, cpSnap, recSnap] = await Promise.all([
        getDoc(doc(db, "users", userId)).catch(() => null),
        getDoc(doc(db, "user_profiles", userId)).catch(() => null),
        getDoc(doc(db, "cadet_profiles", userId)).catch(() => null),
        getDoc(doc(db, "central_cadet_records", recordId)).catch(() => null),
      ]);
      const u = uSnap?.exists() ? (uSnap.data() as any) : null;
      const up = upSnap?.exists() ? (upSnap.data() as any) : null;
      const cp = cpSnap?.exists() ? (cpSnap.data() as any) : null;
      const rec = recSnap?.exists() ? (recSnap.data() as any) : null;
      if (u && rec) {
        return {
          account: {
            uid: userId,
            permanentUserId: u.permanentUserId || derivePermanentUserId(userId),
            displayName: u.displayName || up?.fullNameEnglish || "",
            email: u.email || up?.email || "",
            phone: u.phone || up?.phone || "",
            fatherName: u.fatherName || up?.fatherName || "",
            motherName: u.motherName || up?.motherName || "",
            dob: u.dob || up?.dob || "",
            institution: u.institution || up?.institution || "",
            registrationDate: u.registrationDate || u.createdAt || "",
            requestedCadetNumber: u.requestedCadetNumber || null,
            userProfilePhotoUrl:
              up?.personalPhotoUrl || cp?.personalPhotoUrl || u.personalPhotoUrl || "",
            linkingStatus: u.linkingStatus || "Unlinked",
            additionalInfoResponse: u.additionalInfoResponse || "",
            linkingRemarks: u.linkingRemarks || "",
          },
          historicalRecord: {
            ...rec,
            regiment: rec.regiment || "Karnaphuli Regiment",
            battalion: rec.battalion || "15 BNCC Battalion",
            company: rec.company || "E Company",
            centralPhotoUrl: getCentralPhotoFromRecord(rec),
          },
          conflicts: {
            recordLinkedToOtherUser: Boolean(
              rec.claimStatus === "CLAIMED" && rec.claimedByUserId && rec.claimedByUserId !== userId
            ),
            existingOwnerUserId:
              rec.claimStatus === "CLAIMED" && rec.claimedByUserId !== userId
                ? rec.claimedByUserId
                : null,
            existingOwnerName: rec.claimedByPermanentUserId || null,
            userLinkedToOtherRecord: Boolean(
              u.linkedHistoricalCadetId && u.linkedHistoricalCadetId !== recordId
            ),
            userExistingCadetNumber: u.linkedCadetNumber || null,
          },
        };
      }
    } catch {
      // Fall through to parseApiJson error
    }
  }

  return parseApiJson<CadetLinkingCompareResult>(
    res,
    "Failed to compare Cadet account and historical record."
  );
}

export async function linkCadetAccountToHistoricalRecord(params: {
  userId: string;
  recordId: string;
  adminRemarks?: string;
  allowReassign?: boolean;
}) {
  let res = await linkingApiFetch(
    "/api/admin/cadet-linking/link",
    {
      method: "POST",
      body: JSON.stringify(params),
    },
    { "Content-Type": "application/json" }
  );
  if (res.status === 404 && hasLiveFirebaseUser()) {
    const hydrated = await hydrateSingleUserAndRecordFromFirestore(params.userId, params.recordId);
    if (hydrated) {
      res = await linkingApiFetch(
        "/api/admin/cadet-linking/link",
        {
          method: "POST",
          body: JSON.stringify(params),
        },
        { "Content-Type": "application/json" }
      );
    }
  }
  const data = await parseApiJson<{
    success: boolean;
    user: any;
    userProfile: any;
    cadetProfile: any;
    historicalRecord: CentralCadetRecord;
    publicVerification: any;
    profileLink: any;
  }>(res, "Failed to link historical cadet record.");

  if (hasLiveFirebaseUser()) {
    try {
      const batch = writeBatch(db);
      if (data.user?.uid) {
        batch.set(doc(db, "users", data.user.uid), cleanFirestoreData(data.user), { merge: true });
      }
      if (data.userProfile?.uid) {
        batch.set(doc(db, "user_profiles", data.userProfile.uid), cleanFirestoreData(data.userProfile), { merge: true });
      }
      if (data.cadetProfile?.userId) {
        batch.set(doc(db, "cadet_profiles", data.cadetProfile.userId), cleanFirestoreData(data.cadetProfile), { merge: true });
      }
      if (data.historicalRecord?.internalRecordId) {
        batch.set(
          doc(db, "central_cadet_records", data.historicalRecord.internalRecordId),
          cleanFirestoreData(data.historicalRecord),
          { merge: true }
        );
      }
      if (data.profileLink?.id) {
        batch.set(
          doc(db, "cadet_profile_links", data.profileLink.id),
          cleanFirestoreData(data.profileLink),
          { merge: true }
        );
      }
      if (data.publicVerification?.cadetNumber) {
        batch.set(
          doc(db, "public_cadet_verifications", sanitizeDocKey(data.publicVerification.cadetNumber)),
          cleanFirestoreData(data.publicVerification),
          { merge: true }
        );
      }
      const notifId = makeId("ntf");
      batch.set(doc(db, "notifications", notifId), {
        id: notifId,
        ownerUid: params.userId,
        targetId: params.userId,
        title: "Cadet Account Linked & Verified",
        message: `Your account has been officially verified and linked to Cadet Number ${data.historicalRecord.cadetNumber}.`,
        type: "Announcement",
        timestamp: Timestamp.now(),
      });
      await batch.commit();
    } catch {
      // Server store already persisted cleanly; Firestore mirror can be non-blocking if permissions differ
    }
  }

  return data;
}

export async function syncCadetProfileWithCentralDatabase(params: {
  userId: string;
  recordId: string;
  confirmSync: boolean;
  allowReassign?: boolean;
  adminRemarks?: string;
}) {
  let res = await linkingApiFetch(
    "/api/admin/cadet-linking/sync",
    {
      method: "POST",
      body: JSON.stringify(params),
    },
    { "Content-Type": "application/json" }
  );
  if (res.status === 404 && hasLiveFirebaseUser()) {
    const hydrated = await hydrateSingleUserAndRecordFromFirestore(params.userId, params.recordId);
    if (hydrated) {
      res = await linkingApiFetch(
        "/api/admin/cadet-linking/sync",
        {
          method: "POST",
          body: JSON.stringify(params),
        },
        { "Content-Type": "application/json" }
      );
    }
  }
  const data = await parseApiJson<{
    success: boolean;
    user: any;
    userProfile: any;
    cadetProfile: any;
    historicalRecord: CentralCadetRecord;
    publicVerification: any;
    profileLink: any;
  }>(res, "Failed to synchronize cadet profile with Central Cadet Database.");

  if (hasLiveFirebaseUser()) {
    try {
      const batch = writeBatch(db);
      if (data.user?.uid) {
        batch.set(doc(db, "users", data.user.uid), cleanFirestoreData(data.user), { merge: true });
      }
      if (data.userProfile?.uid) {
        batch.set(doc(db, "user_profiles", data.userProfile.uid), cleanFirestoreData(data.userProfile), { merge: true });
      }
      if (data.cadetProfile?.userId) {
        batch.set(doc(db, "cadet_profiles", data.cadetProfile.userId), cleanFirestoreData(data.cadetProfile), { merge: true });
      }
      if (data.historicalRecord?.internalRecordId) {
        batch.set(
          doc(db, "central_cadet_records", data.historicalRecord.internalRecordId),
          cleanFirestoreData(data.historicalRecord),
          { merge: true }
        );
      }
      if (data.profileLink?.id) {
        batch.set(
          doc(db, "cadet_profile_links", data.profileLink.id),
          cleanFirestoreData(data.profileLink),
          { merge: true }
        );
      }
      if (data.publicVerification?.cadetNumber) {
        batch.set(
          doc(db, "public_cadet_verifications", sanitizeDocKey(data.publicVerification.cadetNumber)),
          cleanFirestoreData(data.publicVerification),
          { merge: true }
        );
      }
      const notifId = makeId("ntf");
      batch.set(doc(db, "notifications", notifId), {
        id: notifId,
        ownerUid: params.userId,
        targetId: params.userId,
        title: "Cadet Profile Synchronized",
        message: `Your profile has been synchronized with Central BNCC Cadet Record ${data.historicalRecord.cadetNumber}.`,
        type: "Announcement",
        timestamp: Timestamp.now(),
      });
      await batch.commit();
    } catch {
      // Non-blocking Firestore mirror
    }
  }

  return data;
}

export async function unlinkCadetAccount(params: {
  userId: string;
  recordId?: string;
  reason: string;
}) {
  let res = await linkingApiFetch(
    "/api/admin/cadet-linking/unlink",
    {
      method: "POST",
      body: JSON.stringify(params),
    },
    { "Content-Type": "application/json" }
  );
  if (res.status === 404 && hasLiveFirebaseUser()) {
    const hydrated = await hydrateSingleUserAndRecordFromFirestore(params.userId, params.recordId);
    if (hydrated) {
      res = await linkingApiFetch(
        "/api/admin/cadet-linking/unlink",
        {
          method: "POST",
          body: JSON.stringify(params),
        },
        { "Content-Type": "application/json" }
      );
    }
  }
  const data = await parseApiJson<{
    success: boolean;
    user: any;
    centralRecord: CentralCadetRecord | null;
    revokedLinksCount: number;
    removedCadetNumber: string | null;
  }>(res, "Failed to unlink Cadet record.");

  if (hasLiveFirebaseUser()) {
    try {
      const batch = writeBatch(db);
      if (data.user?.uid) {
        batch.set(doc(db, "users", data.user.uid), cleanFirestoreData(data.user), { merge: true });
      }
      if (data.centralRecord?.internalRecordId) {
        batch.set(
          doc(db, "central_cadet_records", data.centralRecord.internalRecordId),
          cleanFirestoreData(data.centralRecord),
          { merge: true }
        );
      }
      const notifId = makeId("ntf");
      batch.set(doc(db, "notifications", notifId), {
        id: notifId,
        ownerUid: params.userId,
        targetId: params.userId,
        title: "Cadet Record Link Removed",
        message: `Your account has been unlinked from Cadet Number ${data.removedCadetNumber || "record"}. Reason: ${params.reason}`,
        type: "Alert",
        timestamp: Timestamp.now(),
      });
      await batch.commit();
    } catch {
      // Non-blocking Firestore mirror
    }
  }

  return data;
}

export async function fetchCadetLinkingHistory(
  q: string = ""
): Promise<{ history: CadetLinkingHistoryEntry[] }> {
  const params = new URLSearchParams();
  if (q.trim()) params.set("q", q.trim());

  try {
    const res = await linkingApiFetch(`/api/admin/cadet-linking/history?${params.toString()}`);
    const parsed = await parseApiJson<{ history: CadetLinkingHistoryEntry[] }>(
      res,
      "Failed to load Cadet linking history."
    );
    if (parsed.history.length > 0 || !hasLiveFirebaseUser()) {
      return parsed;
    }
  } catch (err) {
    if (!hasLiveFirebaseUser()) throw err;
  }

  if (hasLiveFirebaseUser()) {
    const fsLogs = await safeListFirestoreDocs("profile_audit_logs", 200);
    if (fsLogs) {
      const lowerQ = q.trim().toLowerCase();
      const mapped: CadetLinkingHistoryEntry[] = fsLogs
        .filter((log: any) =>
          [
            "ACCOUNT_LINKED",
            "ACCOUNT_UNLINKED",
            "ACCOUNT_REASSIGNED",
            "CADET_PROFILE_SYNCHRONIZED",
            "LINKING_STATUS_UPDATED",
          ].includes(String(log?.action || ""))
        )
        .map((log: any) => ({
          id: log.id,
          action: log.action,
          userId: log.userId,
          cadetRecordId: log.historicalCadetId,
          cadetNumber: log.cadetNumber,
          actorName: log.changedByName || log.changedBy || "Administrator",
          details: `${log.fieldName || "linkingStatus"}: ${log.previousValue || "—"} → ${log.updatedValue || "—"}`,
          notes: log.notes || "",
          timestamp: log.changedAt || log.timestamp || "",
        }))
        .filter((item) =>
          !lowerQ
            ? true
            : [item.action, item.userId, item.cadetRecordId, item.cadetNumber, item.actorName, item.details, item.notes]
                .filter(Boolean)
                .join(" ")
                .toLowerCase()
                .includes(lowerQ)
        )
        .sort((a, b) => String(b.timestamp || "").localeCompare(String(a.timestamp || "")));
      return { history: mapped };
    }
  }

  return { history: [] };
}

export async function updateCadetLinkingStatus(params: {
  userId: string;
  linkingStatus: "Unlinked" | "Under Review" | "Rejected" | "Additional Information Required";
  adminRemarks?: string;
}) {
  const body = JSON.stringify({
    linkingStatus: params.linkingStatus,
    adminRemarks: params.adminRemarks || "",
  });
  let res = await linkingApiFetch(
    `/api/admin/cadet-linking/status/${encodeURIComponent(params.userId)}`,
    {
      method: "PATCH",
      body,
    },
    { "Content-Type": "application/json" }
  );
  if (res.status === 404 && hasLiveFirebaseUser()) {
    const hydrated = await hydrateSingleUserAndRecordFromFirestore(params.userId);
    if (hydrated) {
      res = await linkingApiFetch(
        `/api/admin/cadet-linking/status/${encodeURIComponent(params.userId)}`,
        {
          method: "PATCH",
          body,
        },
        { "Content-Type": "application/json" }
      );
    }
  }
  const data = await parseApiJson<{ success: boolean; user: any }>(
    res,
    "Failed to update Cadet linking status."
  );

  if (hasLiveFirebaseUser()) {
    try {
      const batch = writeBatch(db);
      batch.set(
        doc(db, "users", params.userId),
        cleanFirestoreData({
          linkingStatus: params.linkingStatus,
          linkingRemarks: params.adminRemarks || "",
          updatedAt: new Date().toISOString(),
        }),
        { merge: true }
      );
      const notifId = makeId("ntf");
      batch.set(doc(db, "notifications", notifId), {
        id: notifId,
        ownerUid: params.userId,
        targetId: params.userId,
        title: `Verification Status: ${params.linkingStatus}`,
        message: params.adminRemarks
          ? `Cadet linking status updated to ${params.linkingStatus}. Remarks: ${params.adminRemarks}`
          : `Cadet linking status updated to ${params.linkingStatus}.`,
        type: "Alert",
        timestamp: Timestamp.now(),
      });
      await batch.commit();
    } catch {
      // Non-blocking Firestore mirror
    }
  }

  return data;
}

export async function submitCadetLinkingClarification(payload: {
  additionalInfoResponse: string;
  fatherName?: string;
  motherName?: string;
  dob?: string;
  phone?: string;
  institution?: string;
}) {
  const res = await linkingApiFetch(
    "/api/cadet-system/my-linking/respond",
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
    { "Content-Type": "application/json" }
  );
  const data = await parseApiJson<{ success: boolean; user: any }>(
    res,
    "Failed to send verification response."
  );

  if (hasLiveFirebaseUser() && data.user?.uid) {
    try {
      await updateDoc(
        doc(db, "users", data.user.uid),
        cleanFirestoreData({
          additionalInfoResponse: data.user.additionalInfoResponse,
          fatherName: data.user.fatherName || "",
          motherName: data.user.motherName || "",
          dob: data.user.dob || "",
          phone: data.user.phone || "",
          institution: data.user.institution || "",
          linkingStatus: data.user.linkingStatus,
          updatedAt: data.user.updatedAt || new Date().toISOString(),
        })
      );
    } catch {
      // Non-blocking
    }
  }

  return data;
}

// =========================================================================
// CADET PROFILE CORRECTION REQUESTS + ADMIN REVIEW
// =========================================================================

export async function fetchMyProfileCorrectionRequests(): Promise<{
  requests: ProfileCorrectionRequest[];
  currentFields: Record<string, string>;
}> {
  const res = await linkingApiFetch("/api/cadet-system/correction-requests/my");
  return parseApiJson<{ requests: ProfileCorrectionRequest[]; currentFields: Record<string, string> }>(
    res,
    "Failed to load profile correction requests."
  );
}

export async function uploadCorrectionSupportingDoc(file: File): Promise<ProfileCorrectionDocument> {
  const allowed = ["application/pdf", "image/jpeg", "image/png", "image/webp"];
  if (!allowed.includes(file.type)) {
    throw new Error("Only PDF, JPG, PNG, and WEBP files are supported.");
  }
  if (file.size > 350 * 1024) {
    throw new Error("Supporting file must be 350 KB or smaller.");
  }

  const dataBase64 = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("Could not read file."));
    };
    reader.onerror = () => reject(new Error("Could not read file."));
    reader.readAsDataURL(file);
  });

  const res = await linkingApiFetch(
    "/api/cadet-system/correction-requests/upload-doc",
    {
      method: "POST",
      body: JSON.stringify({
        fileName: file.name,
        mimeType: file.type,
        dataBase64,
      }),
    },
    { "Content-Type": "application/json" }
  );
  const data = await parseApiJson<{ success: boolean; document: ProfileCorrectionDocument }>(
    res,
    "Supporting document upload failed."
  );
  return data.document;
}

export async function submitProfileCorrectionRequest(payload: {
  fieldName: string;
  requestedValue: string;
  reason: string;
  supportingDocuments?: ProfileCorrectionDocument[];
}): Promise<ProfileCorrectionRequest> {
  const res = await linkingApiFetch(
    "/api/cadet-system/correction-requests",
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
    { "Content-Type": "application/json" }
  );
  const data = await parseApiJson<{ success: boolean; request: ProfileCorrectionRequest }>(
    res,
    "Failed to submit profile correction request."
  );

  if (hasLiveFirebaseUser() && data.request?.id) {
    try {
      await setDoc(
        doc(db, "profile_update_requests", data.request.id),
        cleanFirestoreData(data.request),
        { merge: true }
      );
    } catch {
      // Non-blocking mirror
    }
  }

  return data.request;
}

export async function respondToProfileCorrectionInfoRequest(
  requestId: string,
  cadetResponseNote: string,
  supportingDocuments?: ProfileCorrectionDocument[]
): Promise<ProfileCorrectionRequest> {
  const res = await linkingApiFetch(
    `/api/cadet-system/correction-requests/respond/${encodeURIComponent(requestId)}`,
    {
      method: "POST",
      body: JSON.stringify({ cadetResponseNote, supportingDocuments }),
    },
    { "Content-Type": "application/json" }
  );
  const data = await parseApiJson<{ success: boolean; request: ProfileCorrectionRequest }>(
    res,
    "Failed to submit additional information response."
  );

  if (hasLiveFirebaseUser() && data.request?.id) {
    try {
      await setDoc(
        doc(db, "profile_update_requests", data.request.id),
        cleanFirestoreData(data.request),
        { merge: true }
      );
    } catch {
      // Non-blocking mirror
    }
  }

  return data.request;
}

export async function fetchAdminProfileCorrectionRequests(
  statusFilter: string = "ALL",
  q: string = ""
): Promise<{
  requests: ProfileCorrectionRequest[];
  counts: CorrectionRequestCounts;
  auditLogs: ProfileAuditLogEntry[];
}> {
  const params = new URLSearchParams();
  if (statusFilter) params.set("status", statusFilter);
  if (q.trim()) params.set("q", q.trim());

  const res = await linkingApiFetch(`/api/admin/correction-requests?${params.toString()}`);
  return parseApiJson<{
    requests: ProfileCorrectionRequest[];
    counts: CorrectionRequestCounts;
    auditLogs: ProfileAuditLogEntry[];
  }>(res, "Failed to load profile update requests.");
}

export async function reviewProfileCorrectionRequest(params: {
  requestId: string;
  action: "approve" | "edit_and_approve" | "reject" | "request_info";
  editedValue?: string;
  adminRemarks?: string;
  additionalInfoMessage?: string;
  confirmSensitiveChange?: boolean;
}) {
  const res = await linkingApiFetch(
    `/api/admin/correction-requests/${encodeURIComponent(params.requestId)}`,
    {
      method: "PATCH",
      body: JSON.stringify({
        action: params.action,
        editedValue: params.editedValue || "",
        adminRemarks: params.adminRemarks || "",
        additionalInfoMessage: params.additionalInfoMessage || "",
        confirmSensitiveChange: Boolean(params.confirmSensitiveChange),
      }),
    },
    { "Content-Type": "application/json" }
  );
  const data = await parseApiJson<{
    success: boolean;
    request: ProfileCorrectionRequest;
    auditEntry?: ProfileAuditLogEntry;
    synced?: {
      updatedRecord?: any;
      updatedCadetProfile?: any;
      updatedUserProfile?: any;
      updatedUser?: any;
    };
  }>(res, "Failed to process profile correction request.");

  if (hasLiveFirebaseUser()) {
    try {
      const batch = writeBatch(db);
      if (data.request?.id) {
        batch.set(
          doc(db, "profile_update_requests", data.request.id),
          cleanFirestoreData(data.request),
          { merge: true }
        );
      }
      if (data.auditEntry?.id) {
        batch.set(
          doc(db, "profile_audit_logs", data.auditEntry.id),
          cleanFirestoreData(data.auditEntry),
          { merge: true }
        );
      }
      if (data.synced?.updatedRecord?.internalRecordId) {
        batch.set(
          doc(db, "central_cadet_records", data.synced.updatedRecord.internalRecordId),
          cleanFirestoreData(data.synced.updatedRecord),
          { merge: true }
        );
      }
      if (data.synced?.updatedCadetProfile?.userId) {
        batch.set(
          doc(db, "cadet_profiles", data.synced.updatedCadetProfile.userId),
          cleanFirestoreData(data.synced.updatedCadetProfile),
          { merge: true }
        );
      }
      if (data.synced?.updatedUserProfile?.uid) {
        batch.set(
          doc(db, "user_profiles", data.synced.updatedUserProfile.uid),
          cleanFirestoreData(data.synced.updatedUserProfile),
          { merge: true }
        );
      }
      if (data.synced?.updatedUser?.uid) {
        batch.set(
          doc(db, "users", data.synced.updatedUser.uid),
          cleanFirestoreData(data.synced.updatedUser),
          { merge: true }
        );
      }
      const notifId = makeId("ntf");
      const statusLabel: ProfileCorrectionRequestStatus = data.request.status;
      batch.set(doc(db, "notifications", notifId), {
        id: notifId,
        ownerUid: data.request.userId,
        targetId: data.request.userId,
        title: `Profile Correction: ${statusLabel} (${data.request.requestId})`,
        message:
          statusLabel === "Approved"
            ? `Your correction for "${data.request.fieldLabel}" was approved and updated to "${data.request.approvedValue || data.request.requestedValue}".`
            : `Your correction request (${data.request.requestId}) for "${data.request.fieldLabel}" is now ${statusLabel}. ${data.request.adminRemarks || ""}`.trim(),
        type: statusLabel === "Approved" ? "Announcement" : "Alert",
        timestamp: Timestamp.now(),
      });
      await batch.commit();
    } catch {
      // Non-blocking Firestore mirror
    }
  }

  return data;
}
