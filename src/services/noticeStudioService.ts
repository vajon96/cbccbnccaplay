import {
  auth,
  collection,
  db,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  getDownloadURL,
  handleFirestoreError,
  limit,
  OperationType,
  orderBy,
  query,
  setDoc,
  storage,
  storageRef,
  uploadBytesResumable,
  where,
} from "../firebase";
import { apiFetch, isJsonResponse } from "../lib/api";
import { getServerAuthHeaders, getSession } from "../lib/auth";
import {
  BUILT_IN_NOTICE_TEMPLATES,
  DEFAULT_NOTICE_DOC_SETTINGS,
  DEFAULT_NOTICE_SETTINGS,
  buildStarterSections,
  getDocumentTypeCode,
  getDocumentTypeDefaultCategory,
} from "../lib/noticeDefaults";
import { formatPadDate } from "../lib/bengaliNumbers";
import { extractPlainTextFromHtml, sanitizeNoticeHtml } from "../lib/noticeHtmlSanitizer";
import type {
  NoticeAttachment,
  NoticeDocumentType,
  NoticeSettingsConfig,
  NoticeStatus,
  NoticeStudioStats,
  NoticeTemplateRecord,
  NoticeVersionRecord,
  StudioNoticeRecord,
} from "../types/noticeStudio";

const AUTOSAVE_STORAGE_KEY = "cbcc_notice_studio_autosave_v1";

function hasLiveFirebaseUser(): boolean {
  return Boolean(auth.currentUser && !auth.currentUser.isAnonymous);
}

function stripUndefined<T>(input: T): T {
  if (Array.isArray(input)) return input.map((v) => stripUndefined(v)) as unknown as T;
  if (input && typeof input === "object") {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(input as Record<string, any>)) {
      if (v !== undefined) out[k] = stripUndefined(v);
    }
    return out as T;
  }
  return input;
}

function mergeById<T extends { id: string }>(primary: T[], secondary: T[]): T[] {
  const map = new Map<string, T>();
  for (const s of secondary) if (s?.id) map.set(s.id, s);
  for (const p of primary) {
    if (p?.id) map.set(p.id, { ...(map.get(p.id) || {}), ...p });
  }
  return Array.from(map.values());
}

export function isNoticeVisiblePublicly(notice: StudioNoticeRecord): boolean {
  if (!notice || !notice.publicVisibility) return false;
  if (notice.status === "Archived") return true;
  if (notice.status !== "Published") return false;
  if (notice.scheduledPublishAt) {
    const ms = Date.parse(notice.scheduledPublishAt);
    if (!Number.isNaN(ms) && ms > Date.now()) return false;
  }
  return true;
}

export function saveStudioAutosaveDraft(draft: Partial<StudioNoticeRecord>): void {
  try {
    localStorage.setItem(
      AUTOSAVE_STORAGE_KEY,
      JSON.stringify({ savedAt: new Date().toISOString(), draft })
    );
  } catch {
    // Ignore storage quota issues
  }
}

export function loadStudioAutosaveDraft(): { savedAt: string; draft: Partial<StudioNoticeRecord> } | null {
  try {
    const raw = localStorage.getItem(AUTOSAVE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed?.draft ? parsed : null;
  } catch {
    return null;
  }
}

export function clearStudioAutosaveDraft(): void {
  try {
    localStorage.removeItem(AUTOSAVE_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export function createBlankStudioNoticeDraft(params: {
  documentType?: NoticeDocumentType;
  noticeId?: string;
  memoNumber?: string;
  padDefaults?: Partial<NoticeSettingsConfig>;
}): StudioNoticeRecord {
  const docType = params.documentType || "BNCC Official Pad";
  const nowIso = new Date().toISOString();
  const session = getSession();
  const code = getDocumentTypeCode(docType);
  const year = new Date().getFullYear();
  const suffix = String(Math.floor(1000 + Math.random() * 8999));
  const noticeId = params.noticeId || `${code}-${year}-${suffix}`;
  const memoNumber = params.memoNumber || `CBCC/BNCC/${code}/${year}/${suffix}`;
  const pad = { ...DEFAULT_NOTICE_SETTINGS, ...(params.padDefaults || {}) };

  return {
    id: noticeId.replace(/[^a-zA-Z0-9_-]/g, "_"),
    noticeId,
    memoNumber,
    documentType: docType,
    category: getDocumentTypeDefaultCategory(docType),
    title: "",
    shortDescription: "",
    noticeDate: formatPadDate(new Date(), true),
    publishDate: nowIso.slice(0, 10),
    issuingAuthority: pad.defaultAuthority,
    isImportant: false,
    status: "Draft",
    publicVisibility: false,
    currentVersion: 1,
    sections: buildStarterSections(docType),
    docSettings: { ...DEFAULT_NOTICE_DOC_SETTINGS },
    padSnapshot: {
      organizationLine1: pad.organizationLine1,
      organizationLine2: pad.organizationLine2,
      organizationLine3: pad.organizationLine3,
      organizationLine4: pad.organizationLine4,
      contactEmailLine: pad.contactEmailLine,
      footerMotto: pad.footerMotto,
      collegeLogoUrl: pad.collegeLogoUrl,
      bnccLogoUrl: pad.bnccLogoUrl,
      watermarkUrl: pad.watermarkUrl,
      watermarkOpacity: pad.watermarkOpacity,
      signatureUrl: pad.signatureUrl,
      signatoryPrefix: pad.signatoryPrefix,
      signatoryName: pad.signatoryName,
      signatoryDesignation: pad.signatoryDesignation,
      signatoryUnit: pad.signatoryUnit,
      signatoryCollege: pad.signatoryCollege,
    },
    attachments: [],
    createdByUid: auth.currentUser?.uid || session?.uid || session?.id || "admin",
    createdByName: session?.name || session?.email || "Administrator",
    createdByRole: session?.role || "admin",
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

function isOfflineOrTransientFirestoreError(err: unknown): boolean {
  const code = String((err as any)?.code || "").toLowerCase();
  const msg = String((err as any)?.message || err || "").toLowerCase();
  return (
    code === "unavailable" ||
    code === "deadline-exceeded" ||
    code === "aborted" ||
    msg.includes("offline") ||
    msg.includes("could not reach cloud firestore") ||
    msg.includes("network") ||
    msg.includes("timeout") ||
    msg.includes("failed to fetch")
  );
}

async function withFirestoreTimeout<T>(promise: Promise<T>, fallback: T, timeoutMs = 4500): Promise<T> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return fallback;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((resolve) => {
        timer = setTimeout(() => resolve(fallback), timeoutMs);
      }),
    ]);
  } catch {
    return fallback;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function runFirestoreMirrorWrite(
  action: () => Promise<unknown>,
  operationType: OperationType,
  path: string,
  timeoutMs = 4500
): Promise<void> {
  if (!hasLiveFirebaseUser()) return;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return;

  const TIMEOUT_TOKEN = Symbol("FIRESTORE_MIRROR_TIMEOUT");
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([
      action(),
      new Promise<typeof TIMEOUT_TOKEN>((resolve) => {
        timer = setTimeout(() => resolve(TIMEOUT_TOKEN), timeoutMs);
      }),
    ]);
    if (result === TIMEOUT_TOKEN) {
      console.warn(`[NoticeStudio] Firestore mirror write timed out for ${path}; server copy persisted.`);
    }
  } catch (err) {
    if (isOfflineOrTransientFirestoreError(err)) {
      console.warn(`[NoticeStudio] Firestore unavailable during write to ${path}; server copy persisted.`);
      return;
    }
    handleFirestoreError(err, operationType, path);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function syncNoticeToFirestore(notice: StudioNoticeRecord): Promise<void> {
  await runFirestoreMirrorWrite(
    () => setDoc(doc(db, "notices", notice.id), stripUndefined(notice), { merge: true }),
    OperationType.WRITE,
    `notices/${notice.id}`
  );
}

async function syncVersionToFirestore(version: NoticeVersionRecord): Promise<void> {
  await runFirestoreMirrorWrite(
    () => setDoc(doc(db, "noticeVersions", version.id), stripUndefined(version), { merge: true }),
    OperationType.WRITE,
    `noticeVersions/${version.id}`
  );
}

export async function fetchPublicStudioNotices(): Promise<{
  notices: StudioNoticeRecord[];
  padBranding: Partial<NoticeSettingsConfig>;
}> {
  const [serverRes, fsNotices] = await Promise.all([
    apiFetch("/api/notices/public")
      .then(async (r) => (r.ok && isJsonResponse(r) ? await r.json() : null))
      .catch(() => null),
    withFirestoreTimeout(
      getDocs(
        query(
          collection(db, "notices"),
          where("publicVisibility", "==", true),
          limit(200)
        )
      )
        .then((snap) =>
          snap.docs
            .map((d) => d.data() as StudioNoticeRecord)
            .filter((n) => isNoticeVisiblePublicly(n))
        )
        .catch(() => [] as StudioNoticeRecord[]),
      [] as StudioNoticeRecord[]
    ),
  ]);

  const srvNotices: StudioNoticeRecord[] = Array.isArray(serverRes?.notices)
    ? serverRes.notices
    : [];
  const merged = mergeById(srvNotices, fsNotices)
    .filter((n) => isNoticeVisiblePublicly(n))
    .sort((a, b) =>
      (b.publishDate || b.publishedAt || b.updatedAt).localeCompare(
        a.publishDate || a.publishedAt || a.updatedAt
      )
    );

  return {
    notices: merged,
    padBranding: serverRes?.padBranding || DEFAULT_NOTICE_SETTINGS,
  };
}

export async function fetchPublicNoticeDetail(noticeIdOrSlug: string): Promise<{
  notice: StudioNoticeRecord | null;
  padBranding: Partial<NoticeSettingsConfig>;
}> {
  const key = noticeIdOrSlug.trim();
  const [serverRes, fsMatch] = await Promise.all([
    apiFetch(`/api/notices/public/${encodeURIComponent(key)}`)
      .then(async (r) => (r.ok && isJsonResponse(r) ? await r.json() : null))
      .catch(() => null),
    withFirestoreTimeout(
      (async () => {
        try {
          const directSnap = await getDoc(doc(db, "notices", key));
          if (directSnap.exists()) {
            const data = directSnap.data() as StudioNoticeRecord;
            if (isNoticeVisiblePublicly(data)) return data;
          }
          const qSnap = await getDocs(
            query(
              collection(db, "notices"),
              where("noticeId", "==", key),
              where("publicVisibility", "==", true),
              limit(1)
            )
          );
          if (!qSnap.empty) {
            const data = qSnap.docs[0].data() as StudioNoticeRecord;
            if (isNoticeVisiblePublicly(data)) return data;
          }
        } catch {
          // ignore if offline
        }
        return null;
      })(),
      null as StudioNoticeRecord | null
    ),
  ]);

  const notice: StudioNoticeRecord | null = serverRes?.notice || fsMatch || null;
  const padBranding: Partial<NoticeSettingsConfig> =
    notice?.padSnapshot || serverRes?.padBranding || DEFAULT_NOTICE_SETTINGS;

  return { notice, padBranding };
}

export async function fetchAdminNoticeStudioOverview(): Promise<{
  notices: StudioNoticeRecord[];
  versions: NoticeVersionRecord[];
  templates: NoticeTemplateRecord[];
  stats: NoticeStudioStats;
  settings: NoticeSettingsConfig;
}> {
  const headers = await getServerAuthHeaders();
  const [serverData, fsData] = await Promise.all([
    apiFetch("/api/admin/notices/overview", { headers, credentials: "include" })
      .then(async (r) => (r.ok && isJsonResponse(r) ? await r.json() : null))
      .catch(() => null),
    withFirestoreTimeout(
      (async () => {
        const emptyFs = {
          notices: [] as StudioNoticeRecord[],
          versions: [] as NoticeVersionRecord[],
          templates: [] as NoticeTemplateRecord[],
          settings: null as NoticeSettingsConfig | null,
        };
        if (!hasLiveFirebaseUser()) {
          return emptyFs;
        }
        const session = getSession();
        const role = String(session?.role || "").toLowerCase();
        const uid = auth.currentUser?.uid || session?.uid || "";
        const isAdminRole = role === "admin" || role === "super_admin";
        const isStaffRole = isAdminRole || role === "moderator" || role === "sub_admin";
        if (!isStaffRole) {
          return emptyFs;
        }
        try {
          const noticesQuery = isAdminRole
            ? query(collection(db, "notices"), orderBy("updatedAt", "desc"), limit(200))
            : query(collection(db, "notices"), where("createdByUid", "==", uid), limit(200));
          const versionsQuery = isAdminRole
            ? query(collection(db, "noticeVersions"), orderBy("savedAt", "desc"), limit(200))
            : query(collection(db, "noticeVersions"), where("savedByUid", "==", uid), limit(200));

          const [nSnap, vSnap, tSnap, sSnap] = await Promise.all([
            getDocs(noticesQuery),
            getDocs(versionsQuery),
            getDocs(query(collection(db, "noticeTemplates"), limit(100))),
            isAdminRole ? getDoc(doc(db, "noticeSettings", "default")).catch(() => null) : Promise.resolve(null),
          ]);
          return {
            notices: nSnap.docs.map((d) => d.data() as StudioNoticeRecord),
            versions: vSnap.docs.map((d) => d.data() as NoticeVersionRecord),
            templates: tSnap.docs.map((d) => d.data() as NoticeTemplateRecord),
            settings: sSnap?.exists() ? (sSnap.data() as NoticeSettingsConfig) : null,
          };
        } catch {
          return emptyFs;
        }
      })(),
      {
        notices: [] as StudioNoticeRecord[],
        versions: [] as NoticeVersionRecord[],
        templates: [] as NoticeTemplateRecord[],
        settings: null as NoticeSettingsConfig | null,
      }
    ),
  ]);

  const srvNotices: StudioNoticeRecord[] = Array.isArray(serverData?.notices)
    ? serverData.notices
    : [];
  const mergedNotices = mergeById(srvNotices, fsData.notices).sort((a, b) =>
    (b.updatedAt || b.createdAt).localeCompare(a.updatedAt || a.createdAt)
  );
  const mergedVersions = mergeById(
    Array.isArray(serverData?.versions) ? serverData.versions : [],
    fsData.versions
  ).sort((a, b) => (b.savedAt || "").localeCompare(a.savedAt || ""));

  const customTemplates = mergeById(
    (Array.isArray(serverData?.templates) ? serverData.templates : []).filter(
      (t: NoticeTemplateRecord) => !t.isBuiltIn
    ),
    fsData.templates.filter((t) => !t.isBuiltIn)
  );

  const settings: NoticeSettingsConfig = {
    ...DEFAULT_NOTICE_SETTINGS,
    ...(serverData?.padHeaderDefaults || {}),
    ...(fsData.settings || {}),
    ...(serverData?.settings || {}),
  };

  const stats: NoticeStudioStats = {
    totalNotices: mergedNotices.length,
    draftCount: mergedNotices.filter((n) => n.status === "Draft").length,
    pendingApprovalCount: mergedNotices.filter((n) => n.status === "Pending Approval").length,
    publishedCount: mergedNotices.filter((n) => n.status === "Published").length,
    archivedCount: mergedNotices.filter((n) => n.status === "Archived").length,
    totalPdfsStored: mergedNotices.filter((n) => Boolean(n.pdfUrl)).length,
    totalDownloads: mergedNotices.reduce((acc, n) => acc + (Number(n.downloadCount) || 0), 0),
  };

  return {
    notices: mergedNotices,
    versions: mergedVersions,
    templates: [...BUILT_IN_NOTICE_TEMPLATES, ...customTemplates],
    stats,
    settings,
  };
}

export async function reserveNextUniqueNoticeIds(documentType: NoticeDocumentType): Promise<{
  noticeId: string;
  memoNumber: string;
}> {
  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const res = await apiFetch("/api/admin/notices/reserve-id", {
    method: "POST",
    headers,
    credentials: "include",
    body: JSON.stringify({ documentType }),
  }).catch(() => null);
  if (res?.ok && isJsonResponse(res)) {
    const data = await res.json();
    if (data?.noticeId && data?.memoNumber) {
      return { noticeId: data.noticeId, memoNumber: data.memoNumber };
    }
  }
  const code = getDocumentTypeCode(documentType);
  const year = new Date().getFullYear();
  const suffix = String(Math.floor(1000 + Math.random() * 8999));
  return {
    noticeId: `${code}-${year}-${suffix}`,
    memoNumber: `CBCC/BNCC/${code}/${year}/${suffix}`,
  };
}

export async function saveStudioNotice(
  notice: StudioNoticeRecord,
  options?: { isNew?: boolean; changeSummary?: string }
): Promise<{ notice: StudioNoticeRecord; archivedVersion?: NoticeVersionRecord }> {
  const cleanedSections = notice.sections.map((s) => ({
    ...s,
    bodyHtml: sanitizeNoticeHtml(s.bodyHtml),
  }));
  const summary =
    notice.shortDescription?.trim() ||
    extractPlainTextFromHtml(cleanedSections[0]?.bodyHtml || "").slice(0, 320);

  const payload = {
    ...notice,
    sections: cleanedSections,
    shortDescription: summary,
    changeSummary: options?.changeSummary,
  };

  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const url = options?.isNew
    ? "/api/admin/notices"
    : `/api/admin/notices/${encodeURIComponent(notice.id)}`;

  const res = await apiFetch(url, {
    method: options?.isNew ? "POST" : "PATCH",
    headers,
    credentials: "include",
    body: JSON.stringify(payload),
  }).catch(() => null);

  if (res && !res.ok && isJsonResponse(res)) {
    const err = await res.json().catch(() => null);
    if (res.status !== 401 && res.status !== 404) {
      throw new Error(err?.error || "Failed to save notice");
    }
  }

  let savedNotice: StudioNoticeRecord | null = null;
  let archivedVersion: NoticeVersionRecord | undefined;
  if (res?.ok && isJsonResponse(res)) {
    const data = await res.json();
    savedNotice = data?.notice || null;
    archivedVersion = data?.archivedVersion;
  }

  if (!savedNotice && hasLiveFirebaseUser()) {
    const nowIso = new Date().toISOString();
    savedNotice = {
      ...notice,
      sections: cleanedSections,
      shortDescription: summary,
      publicVisibility: notice.status === "Published" || notice.status === "Archived",
      updatedAt: nowIso,
    };
  }

  if (!savedNotice) {
    throw new Error("Could not save notice. Please verify your session.");
  }

  await syncNoticeToFirestore(savedNotice);
  if (archivedVersion) await syncVersionToFirestore(archivedVersion);
  return { notice: savedNotice, archivedVersion };
}

async function uploadNoticeBinaryToFirebaseStorage(
  storagePath: string,
  blob: Blob,
  contentType: string
): Promise<string | undefined> {
  if (!hasLiveFirebaseUser() || !storage) return undefined;
  try {
    const refObj = storageRef(storage, storagePath);
    await new Promise<void>((resolve, reject) => {
      const task = uploadBytesResumable(refObj, blob, {
        contentType,
        cacheControl: "public, max-age=31536000",
      });
      const timer = setTimeout(() => {
        try {
          task.cancel();
        } catch {
          // ignore
        }
        reject(new Error("FIREBASE_STORAGE_TIMEOUT"));
      }, 7500);
      task.on(
        "state_changed",
        undefined,
        (err) => {
          clearTimeout(timer);
          reject(err);
        },
        () => {
          clearTimeout(timer);
          resolve();
        }
      );
    });
    return await getDownloadURL(refObj);
  } catch {
    return undefined;
  }
}

export async function publishStudioNoticeWithPdf(params: {
  notice: StudioNoticeRecord;
  pdfBlob: Blob;
  pdfDataUri: string;
  publishDate?: string;
  scheduledPublishAt?: string;
  changeSummary?: string;
}): Promise<{ notice: StudioNoticeRecord; version: NoticeVersionRecord }> {
  const { notice, pdfBlob, pdfDataUri } = params;
  const ver = Math.max(1, Number(notice.currentVersion) || 1);
  const storagePath = `notices/${notice.id}/${notice.noticeId}_v${ver}.pdf`;

  const firebaseUrl = await uploadNoticeBinaryToFirebaseStorage(
    storagePath,
    pdfBlob,
    "application/pdf"
  );

  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const res = await apiFetch(
    `/api/admin/notices/${encodeURIComponent(notice.id)}/publish`,
    {
      method: "POST",
      headers,
      credentials: "include",
      body: JSON.stringify({
        pdfDataUri,
        firebaseUrl,
        firebaseStoragePath: storagePath,
        publishDate: params.publishDate || notice.publishDate,
        scheduledPublishAt: params.scheduledPublishAt,
        changeSummary: params.changeSummary,
      }),
    }
  ).catch(() => null);

  if (res && !res.ok && isJsonResponse(res)) {
    const err = await res.json().catch(() => null);
    throw new Error(err?.error || "Failed to publish notice");
  }

  if (res?.ok && isJsonResponse(res)) {
    const data = await res.json();
    const published: StudioNoticeRecord = data.notice;
    const version: NoticeVersionRecord = data.version;
    await Promise.all([syncNoticeToFirestore(published), syncVersionToFirestore(version)]);
    clearStudioAutosaveDraft();
    return { notice: published, version };
  }

  throw new Error("Server unreachable while publishing notice PDF.");
}

export async function uploadStudioNoticeAttachment(params: {
  noticeId: string;
  file: File;
}): Promise<{ attachment: NoticeAttachment; notice: StudioNoticeRecord }> {
  const dataUri = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Failed to read file"));
    reader.readAsDataURL(params.file);
  });

  const safeName = params.file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
  const firebasePath = `notices/${params.noticeId}/attachments/${Date.now()}_${safeName}`;
  const firebaseUrl = await uploadNoticeBinaryToFirebaseStorage(
    firebasePath,
    params.file,
    params.file.type || "application/octet-stream"
  );

  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const res = await apiFetch(
    `/api/admin/notices/${encodeURIComponent(params.noticeId)}/upload-attachment`,
    {
      method: "POST",
      headers,
      credentials: "include",
      body: JSON.stringify({
        fileName: params.file.name,
        mimeType: params.file.type || "application/octet-stream",
        dataUri,
        firebaseUrl,
      }),
    }
  );
  const data = isJsonResponse(res) ? await res.json().catch(() => ({})) : {};
  if (!res.ok) {
    throw new Error(data?.error || "Attachment upload failed");
  }
  if (data.notice) await syncNoticeToFirestore(data.notice);
  return { attachment: data.attachment, notice: data.notice };
}

export async function archiveStudioNotice(noticeId: string): Promise<StudioNoticeRecord> {
  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const res = await apiFetch(`/api/admin/notices/${encodeURIComponent(noticeId)}/archive`, {
    method: "POST",
    headers,
    credentials: "include",
    body: JSON.stringify({ publicVisibility: true }),
  });
  const data = isJsonResponse(res) ? await res.json().catch(() => ({})) : {};
  if (!res.ok) throw new Error(data?.error || "Failed to archive notice");
  await syncNoticeToFirestore(data.notice);
  return data.notice;
}

export async function restoreStudioNotice(
  noticeId: string,
  targetStatus: NoticeStatus = "Published"
): Promise<StudioNoticeRecord> {
  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const res = await apiFetch(`/api/admin/notices/${encodeURIComponent(noticeId)}/restore`, {
    method: "POST",
    headers,
    credentials: "include",
    body: JSON.stringify({ targetStatus }),
  });
  const data = isJsonResponse(res) ? await res.json().catch(() => ({})) : {};
  if (!res.ok) throw new Error(data?.error || "Failed to restore notice");
  await syncNoticeToFirestore(data.notice);
  return data.notice;
}

export async function deleteStudioNotice(noticeId: string): Promise<void> {
  const headers = await getServerAuthHeaders();
  const res = await apiFetch(`/api/admin/notices/${encodeURIComponent(noticeId)}`, {
    method: "DELETE",
    headers,
    credentials: "include",
  });
  const data = isJsonResponse(res) ? await res.json().catch(() => ({})) : {};
  if (!res.ok) throw new Error(data?.error || "Failed to delete notice");
  await runFirestoreMirrorWrite(
    () => deleteDoc(doc(db, "notices", noticeId)),
    OperationType.DELETE,
    `notices/${noticeId}`
  );
}

export async function saveCustomNoticeTemplate(
  template: Partial<NoticeTemplateRecord>
): Promise<NoticeTemplateRecord> {
  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const res = await apiFetch("/api/admin/notices/templates", {
    method: "POST",
    headers,
    credentials: "include",
    body: JSON.stringify(template),
  });
  const data = isJsonResponse(res) ? await res.json().catch(() => ({})) : {};
  if (!res.ok) throw new Error(data?.error || "Failed to save template");
  const saved: NoticeTemplateRecord = data.template;
  await runFirestoreMirrorWrite(
    () => setDoc(doc(db, "noticeTemplates", saved.id), stripUndefined(saved), { merge: true }),
    OperationType.WRITE,
    `noticeTemplates/${saved.id}`
  );
  return saved;
}

export async function deleteCustomNoticeTemplate(templateId: string): Promise<void> {
  const headers = await getServerAuthHeaders();
  const res = await apiFetch(`/api/admin/notices/templates/${encodeURIComponent(templateId)}`, {
    method: "DELETE",
    headers,
    credentials: "include",
  });
  const data = isJsonResponse(res) ? await res.json().catch(() => ({})) : {};
  if (!res.ok) throw new Error(data?.error || "Failed to delete template");
  await runFirestoreMirrorWrite(
    () => deleteDoc(doc(db, "noticeTemplates", templateId)),
    OperationType.DELETE,
    `noticeTemplates/${templateId}`
  );
}

export async function saveNoticePadSettings(
  settings: NoticeSettingsConfig
): Promise<NoticeSettingsConfig> {
  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const res = await apiFetch("/api/admin/notices/settings", {
    method: "PUT",
    headers,
    credentials: "include",
    body: JSON.stringify(settings),
  });
  const data = isJsonResponse(res) ? await res.json().catch(() => ({})) : {};
  if (!res.ok) throw new Error(data?.error || "Failed to update notice pad settings");
  const saved: NoticeSettingsConfig = data.settings;
  await runFirestoreMirrorWrite(
    () => setDoc(doc(db, "noticeSettings", "default"), stripUndefined(saved), { merge: true }),
    OperationType.WRITE,
    "noticeSettings/default"
  );
  return saved;
}
