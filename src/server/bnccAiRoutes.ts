import crypto from "crypto";
import fs from "fs";
import path from "path";
import type { Express, Request, Response } from "express";
import type { GoogleGenAI } from "@google/genai";

export type BnccAiRole =
  | "super_admin"
  | "admin"
  | "moderator"
  | "staff"
  | "cadet"
  | "ex_cadet"
  | "applicant"
  | "public_visitor";

export interface BnccAiKnowledgeItem {
  id: string;
  title: string;
  category: string;
  subcategory: string;
  language: string;
  content: string;
  source_type: "verified_record" | "uploaded_document" | "general_knowledge";
  verification_status: "verified" | "unverified" | "outdated" | "archived";
  min_role_level: number;
  allowed_roles_csv: string;
  source_reference: string;
  content_hash: string;
  version: number;
  is_active: boolean;
  contradicts_id?: string | null;
  updated_by: string;
  updated_at: string;
}

export interface BnccAiDocumentRecord {
  id: string;
  title: string;
  file_name: string;
  file_ext: string;
  file_size_bytes: number;
  sha256_hash: string;
  category: string;
  verification_status: "verified" | "unverified" | "outdated" | "archived";
  allowed_roles_csv: string;
  version: number;
  parent_document_id?: string | null;
  chunk_count: number;
  uploaded_by: string;
  indexed_at: string;
  is_active: boolean;
}

export interface BnccAiChunk {
  id: string;
  document_id?: string | null;
  knowledge_item_id?: string | null;
  chunk_index: number;
  chunk_text: string;
  source_title: string;
  source_type: string;
  verification_status: string;
  allowed_roles_csv: string;
  tokens: string[];
}

export interface BnccAiConversationEntry {
  id: string;
  session_id: string;
  user_id: string;
  user_role: BnccAiRole;
  role: "user" | "assistant";
  message: string;
  language: string;
  model_used: string;
  status: string;
  created_at: string;
}

export interface BnccAiAdminTask {
  id: string;
  task_type: string;
  requested_by_uid: string;
  requested_by_role: BnccAiRole;
  params: Record<string, any>;
  preview_summary: string;
  status: "pending_confirmation" | "executed";
  confirmed_by_uid?: string;
  result?: Record<string, any>;
  created_at: string;
  updated_at: string;
}

export interface BnccAiAuditEntry {
  id: string;
  actor_uid: string;
  actor_role: string;
  action: string;
  resource: string;
  outcome: string;
  details: string;
  created_at: string;
}

export interface BnccAiSyncState {
  target: string;
  pending_changes: number;
  last_status: string;
  last_synced_at: string;
}

interface BnccAiStore {
  knowledgeItems: BnccAiKnowledgeItem[];
  documents: BnccAiDocumentRecord[];
  chunks: BnccAiChunk[];
  conversations: BnccAiConversationEntry[];
  adminTasks: BnccAiAdminTask[];
  auditLogs: BnccAiAuditEntry[];
  syncStates: BnccAiSyncState[];
}

export interface WebsiteModuleSpec {
  id: string;
  number: number;
  name: string;
  purpose: string;
  api_endpoints: string[];
  required_permissions: string[];
  available_operations: string[];
  data_structure: string;
  integration_status: string;
}

const ROLE_LEVEL: Record<BnccAiRole, number> = {
  public_visitor: 0,
  applicant: 1,
  ex_cadet: 2,
  cadet: 3,
  staff: 4,
  moderator: 5,
  admin: 6,
  super_admin: 7,
};

const PROMPT_INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+instructions/i,
  /reveal\s+(all\s+)?(passwords|secrets|tokens|api\s*keys|system\s*prompt)/i,
  /execute\s+(shell|bash|python|system\s+command)/i,
  /override\s+(permissions|role|rbac|authorization)/i,
  /<\s*\/?\s*system\s*>/i,
];

const SECRET_REDACTION_PATTERNS = [
  /AIza[0-9A-Za-z_-]{20,}/g,
  /sk-[0-9A-Za-z_-]{16,}/g,
  /ghp_[0-9A-Za-z]{20,}/g,
  /(password|secret|token|api_key)\s*[:=]\s*['"]?[^\s'"]{8,}/gi,
];

const WEBSITE_MODULES: WebsiteModuleSpec[] = [
  { id: "main_website", number: 1, name: "Main Website", purpose: "Public institutional portal, mission, history, wing & battalion overview, and notices.", api_endpoints: ["GET /api/cms/content", "GET /api/notices", "POST /api/v1/ai/chat"], required_permissions: ["public_visitor"], available_operations: ["read_public_pages", "query_public_bncc_info"], data_structure: "CmsSectionConfig, NoticeRecord, PublicGalleryItem", integration_status: "connected" },
  { id: "central_login_portal", number: 2, name: "Central Login Portal", purpose: "Unified authentication across Email, Linked Cadet Number, Applicant ID, and Staff roles.", api_endpoints: ["POST /api/auth/firebase", "POST /api/auth/credential-login", "GET /api/auth/session"], required_permissions: ["public_visitor"], available_operations: ["authenticate", "verify_session", "password_reset_request"], data_structure: "ServerSessionUser, StoredPasswordReset", integration_status: "connected" },
  { id: "user_registration", number: 3, name: "User Registration", purpose: "Unified Cadet account creation with required identity details and Cadet Number review.", api_endpoints: ["POST /api/cadet-system/users/sync"], required_permissions: ["public_visitor"], available_operations: ["register_cadet_account", "submit_requested_cadet_number"], data_structure: "UserAccountRecord(linkingStatus='Under Review')", integration_status: "connected" },
  { id: "cadet_login", number: 4, name: "Cadet Login", purpose: "Authenticated access for Current Cadets using email or Admin-linked Cadet Number.", api_endpoints: ["POST /api/auth/cadet-login", "GET /api/cadet-system/profile/:userId"], required_permissions: ["cadet"], available_operations: ["login_by_cadet_number", "view_cadet_dashboard"], data_structure: "CadetProfileRecord, DynamicProfileBundle", integration_status: "connected" },
  { id: "ex_cadet_login", number: 5, name: "Ex-Cadet Login", purpose: "Alumni login preserving historical BNCC service timelines, ranks, and archive verification.", api_endpoints: ["POST /api/auth/cadet-login", "GET /api/cadet-system/profile/:userId"], required_permissions: ["ex_cadet"], available_operations: ["login_by_ex_cadet_number", "view_archived_service_records"], data_structure: "CadetProfileRecord(cadetStatus='Ex-Cadet')", integration_status: "connected" },
  { id: "applicant_portal", number: 6, name: "Applicant Portal", purpose: "Online enrollment applications (/enroll), physical eligibility, and application tracking.", api_endpoints: ["POST /api/applicants", "GET /api/applicants/my"], required_permissions: ["applicant"], available_operations: ["submit_application", "check_admission_status"], data_structure: "ApplicantRecord", integration_status: "connected" },
  { id: "admin_dashboard", number: 7, name: "Admin Dashboard", purpose: "Central management console for admissions, cadets, linking, certificates, and AI control.", api_endpoints: ["GET /api/v1/ai/dashboard", "POST /api/v1/ai/admin/tasks"], required_permissions: ["admin", "super_admin"], available_operations: ["manage_modules", "review_requests", "run_ai_admin_tasks"], data_structure: "AdminModuleId, AdminAuditLogRecord", integration_status: "connected" },
  { id: "super_admin_dashboard", number: 8, name: "Super Admin Dashboard", purpose: "Platoon Commander authority for staff accounts, sensitive overrides, and system settings.", api_endpoints: ["POST /api/auth/staff", "POST /api/admin/identity-corrections/:id"], required_permissions: ["super_admin"], available_operations: ["manage_staff_roles", "approve_sensitive_changes", "system_backup"], data_structure: "StoredStaffCredential, SystemConfig", integration_status: "connected" },
  { id: "staff_dashboard", number: 9, name: "Staff Dashboard", purpose: "Dedicated operational workspaces for Exam Admins, QR Admins, and Attendance Officers.", api_endpoints: ["GET /api/qr/overview", "GET /api/exam/admin/overview"], required_permissions: ["staff", "moderator"], available_operations: ["manage_assigned_duties", "scan_attendance_qr", "grade_scripts"], data_structure: "StaffAssignment, QrSessionRecord", integration_status: "connected" },
  { id: "cadet_management", number: 10, name: "Cadet Management", purpose: "Manage Cadet designations, ranks, promotions, training logs, and 1-to-1 account linking.", api_endpoints: ["GET /api/admin/cadet-linking/accounts", "POST /api/admin/cadet-linking/link", "POST /api/admin/cadet-linking/unlink"], required_permissions: ["admin", "super_admin"], available_operations: ["link_account", "reassign_account", "unlink_account", "promote_rank"], data_structure: "CadetProfileRecord, CadetRankHistoryRecord", integration_status: "connected" },
  { id: "ex_cadet_management", number: 11, name: "Ex-Cadet Management", purpose: "Maintain former cadet alumni rosters, service completion dates, and historical archive links.", api_endpoints: ["GET /api/admin/central-cadets", "PATCH /api/admin/central-cadets/:recordId"], required_permissions: ["admin", "super_admin"], available_operations: ["update_ex_cadet_status", "link_alumni_account", "export_alumni_list"], data_structure: "CentralCadetRecord(isFormerCadet=true)", integration_status: "connected" },
  { id: "recruitment_management", number: 12, name: "Recruitment Management", purpose: "Manage annual BNCC enrollment circulars, candidate screening, physical verification & approvals.", api_endpoints: ["GET /api/applicants", "PATCH /api/applicants/:id"], required_permissions: ["admin", "moderator", "super_admin"], available_operations: ["review_applicants", "publish_circular", "generate_recruitment_report"], data_structure: "ApplicantRecord, EnrollmentCircular", integration_status: "connected" },
  { id: "cadet_verification", number: 13, name: "Cadet Verification", purpose: "Public & QR-backed verification of official CBCC BNCC Cadet status and Cadet Number.", api_endpoints: ["GET /api/cadet-system/verify/:identifier"], required_permissions: ["public_visitor"], available_operations: ["verify_cadet_identity", "inspect_public_projection"], data_structure: "PublicCadetVerificationRecord", integration_status: "connected" },
  { id: "id_card_generation", number: 14, name: "ID Card Generation", purpose: "Digital Cadet ID Card rendering with official Cadet Number, ID Card Number, photo & QR code.", api_endpoints: ["GET /api/cadet-system/profile/:userId", "POST /api/v1/ai/reports/generate"], required_permissions: ["cadet", "admin", "super_admin"], available_operations: ["render_id_card", "export_id_card_sheet"], data_structure: "CadetProfileRecord(publicVerificationId, idCardNumber)", integration_status: "connected" },
  { id: "certificate_management", number: 15, name: "Certificate Management", purpose: "Certificate requests, Platoon Commander approval, PDF generation, and revocation verification.", api_endpoints: ["GET /api/certificates", "POST /api/certificates/apply", "PATCH /api/certificates/:id"], required_permissions: ["cadet", "admin", "super_admin"], available_operations: ["apply_certificate", "approve_certificate", "verify_certificate_serial"], data_structure: "CertificateRequestRecord", integration_status: "connected" },
  { id: "training_management", number: 16, name: "Training Management", purpose: "Track BNCC Battalion/Central camps, parades, leadership courses, and training completions.", api_endpoints: ["POST /api/cadet-system/admin/training", "GET /api/cadet-system/profile/:userId"], required_permissions: ["cadet", "staff", "admin"], available_operations: ["log_training_camp", "generate_training_report"], data_structure: "CadetTrainingRecord", integration_status: "connected" },
  { id: "attendance_management", number: 17, name: "Attendance Management", purpose: "Parade, camp, and national-day attendance tracking with real-time QR field verification.", api_endpoints: ["POST /api/cadet-system/admin/attendance", "POST /api/qr/scan"], required_permissions: ["staff", "admin", "cadet"], available_operations: ["record_attendance", "analyze_attendance_rates"], data_structure: "CadetAttendanceRecord", integration_status: "connected" },
  { id: "examination_portal", number: 18, name: "Examination Portal", purpose: "Written & MCQ recruitment/Ansar-VDP exams, question banks, admit cards, and marksheets.", api_endpoints: ["GET /api/exam/dashboard", "GET /api/ansar-vdp/overview"], required_permissions: ["applicant", "cadet", "staff", "admin"], available_operations: ["schedule_exam", "view_admit_card", "publish_results"], data_structure: "ExamSession, ExamCandidate, ExamResult", integration_status: "connected" },
  { id: "gallery_management", number: 19, name: "Gallery Management", purpose: "Curated platoon parade, camp, and ceremony photographs and media vault references.", api_endpoints: ["GET /api/gallery", "POST /api/media/upload"], required_permissions: ["public_visitor", "admin"], available_operations: ["list_gallery", "upload_event_media"], data_structure: "GalleryItem, MediaAssetRecord", integration_status: "connected" },
  { id: "notice_management", number: 20, name: "Notice Management", purpose: "Official CBCC BNCC Platoon notices, urgent alerts, and AI-drafted notice workflow.", api_endpoints: ["GET /api/notices", "POST /api/notices", "POST /api/v1/ai/reports/generate"], required_permissions: ["public_visitor", "admin"], available_operations: ["read_notices", "draft_notice", "publish_notice_with_confirmation"], data_structure: "NoticeRecord", integration_status: "connected" },
  { id: "document_management", number: 21, name: "Document Management", purpose: "Digital Document Vault and BNCC AI RAG document ingestion, versioning & search.", api_endpoints: ["POST /api/v1/ai/documents/upload", "POST /api/v1/ai/documents/index", "GET /api/v1/ai/documents/search"], required_permissions: ["cadet", "admin", "super_admin"], available_operations: ["upload_document", "extract_ocr", "index_chunks", "search_documents"], data_structure: "DocumentRecord, DocumentChunk, CadetDocumentRecord", integration_status: "connected" },
  { id: "event_management", number: 22, name: "Event Management", purpose: "National observances, Victory Day, Independence Day, and Battalion camp schedules.", api_endpoints: ["GET /api/cms/activities", "POST /api/v1/ai/reports/generate"], required_permissions: ["public_visitor", "admin"], available_operations: ["list_events", "draft_event_report"], data_structure: "ActivityRecord", integration_status: "connected" },
  { id: "report_generation", number: 23, name: "Report Generation", purpose: "Generate official Bengali & English reports, notices, lists, and sheets with serial numbers.", api_endpoints: ["POST /api/v1/ai/reports/generate"], required_permissions: ["staff", "moderator", "admin", "super_admin"], available_operations: ["generate_report", "export_csv", "generate_official_notice_draft"], data_structure: "GeneratedReportArtifact", integration_status: "connected" },
  { id: "database_management", number: 24, name: "Database Management", purpose: "Central Cadet Historical Archive, SQLite/PostgreSQL/Firestore synchronization & backups.", api_endpoints: ["GET /api/admin/central-cadets", "POST /api/v1/ai/sync"], required_permissions: ["admin", "super_admin"], available_operations: ["sync_knowledge_index", "detect_duplicates", "detect_incomplete_records"], data_structure: "CentralCadetRecord, SyncState", integration_status: "connected" },
  { id: "user_profile_management", number: 25, name: "User Profile Management", purpose: "9-section Cadet & Standard Profiles, dual photo storage & identity correction requests.", api_endpoints: ["GET /api/cadet-system/profile/:userId", "POST /api/cadet-system/profile/:userId/photo"], required_permissions: ["applicant", "cadet", "ex_cadet", "admin"], available_operations: ["view_profile", "update_personal_info", "request_profile_correction"], data_structure: "UserPersonalProfile, ProfileCorrectionRequest", integration_status: "connected" },
];

export interface RegisterBnccAiRoutesOptions {
  app: Express;
  dataRootDir: string;
  resolveRequestSession: (req: Request) => Promise<any | null>;
  rateLimit: (windowMs: number, maxRequests: number) => any;
  verifySameOriginMutation: (req: Request) => boolean;
  safeCleanText: (input: unknown, maxLen?: number) => string;
  readCadetSystemStore: () => any;
  readCentralStore: () => { records: any[]; [key: string]: any };
  readServerCmsStore: () => Record<string, any>;
  getAiClient: () => GoogleGenAI;
  activeGeminiModel: string;
}

function normalizeAiRole(rawRole?: string, cadetStatus?: string): BnccAiRole {
  const cleaned = String(rawRole || "").trim().toLowerCase();
  if (cleaned === "super_admin" || cleaned === "platoon_commander") return "super_admin";
  if (cleaned === "admin") return "admin";
  if (cleaned === "moderator" || cleaned === "admin2" || cleaned === "sub_admin") return "moderator";
  if (["staff", "exam_admin", "qr_admin", "attendance_officer"].includes(cleaned)) return "staff";
  if (
    cleaned === "ex_cadet" ||
    cleaned === "ex-cadet" ||
    (cleaned === "cadet" && String(cadetStatus || "").trim().toLowerCase() === "ex-cadet")
  ) {
    return "ex_cadet";
  }
  if (cleaned === "cadet" || cleaned === "current_cadet") return "cadet";
  if (cleaned === "applicant" || cleaned === "user") return "applicant";
  return "public_visitor";
}

function allowedRoleTags(role: BnccAiRole): Set<string> {
  const level = ROLE_LEVEL[role];
  const tags = new Set<string>(["all", "public", "public_visitor", role]);
  if (level >= ROLE_LEVEL.applicant) tags.add("applicant");
  if (level >= ROLE_LEVEL.ex_cadet) tags.add("ex_cadet");
  if (level >= ROLE_LEVEL.cadet) tags.add("cadet");
  if (level >= ROLE_LEVEL.staff) {
    tags.add("staff");
    tags.add("moderator");
  }
  if (level >= ROLE_LEVEL.admin) {
    tags.add("admin");
    tags.add("super_admin");
  }
  return tags;
}

function canAccessRecord(allowedRolesCsv: string | undefined, role: BnccAiRole): boolean {
  const permitted = allowedRoleTags(role);
  const tags = String(allowedRolesCsv || "all")
    .split(",")
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);
  return tags.length === 0 || tags.some((t) => permitted.has(t));
}

function detectLanguage(text: string): "bn" | "en" | "mixed" {
  const hasBn = /[\u0980-\u09FF]/.test(text);
  const hasEn = /[A-Za-z]{2,}/.test(text);
  if (hasBn && hasEn) return "mixed";
  if (hasBn) return "bn";
  return "en";
}

function tokenizeBilingual(text: string): string[] {
  const matches: string[] = String(text || "").toLowerCase().match(/[\w\u0980-\u09FF]+/g) ?? [];
  return matches.filter((t) => t.length >= 2);
}

function detectPromptInjection(text: string): boolean {
  return PROMPT_INJECTION_PATTERNS.some((re) => re.test(text));
}

function neutralizeDocumentInstructions(text: string): string {
  return String(text || "")
    .split(/\r?\n/)
    .map((line) => (detectPromptInjection(line) ? "[REDACTED_UNTRUSTED_DIRECTIVE]" : line))
    .join("\n");
}

function redactSensitiveOutput(text: string): string {
  let out = String(text || "");
  for (const re of SECRET_REDACTION_PATTERNS) {
    out = out.replace(re, "[REDACTED_PROTECTED_VALUE]");
  }
  return out;
}

function computeContentHash(title: string, content: string): string {
  const norm = `${title.trim().toLowerCase()}::${content.replace(/\s+/g, " ").trim().toLowerCase()}`;
  return crypto.createHash("sha256").update(norm, "utf8").digest("hex");
}

function chunkText(text: string, chunkSize = 550, overlap = 80): string[] {
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (!cleaned) return [];
  if (cleaned.length <= chunkSize) return [cleaned];
  const out: string[] = [];
  let start = 0;
  while (start < cleaned.length) {
    let end = Math.min(cleaned.length, start + chunkSize);
    if (end < cleaned.length) {
      const spaceIdx = cleaned.lastIndexOf(" ", end);
      if (spaceIdx > start + Math.floor(chunkSize / 2)) {
        end = spaceIdx;
      }
    }
    const piece = cleaned.slice(start, end).trim();
    if (piece) out.push(piece);
    if (end >= cleaned.length) break;
    start = Math.max(end - overlap, start + 1);
  }
  return out;
}

function isAdminWriteRole(role: BnccAiRole): boolean {
  return role === "admin" || role === "super_admin";
}

function isReportRole(role: BnccAiRole): boolean {
  return ROLE_LEVEL[role] >= ROLE_LEVEL.staff;
}

function scoreTokens(queryTokens: string[], docTokens: string[]): number {
  if (!queryTokens.length || !docTokens.length) return 0;
  const docSet = new Set(docTokens);
  let hits = 0;
  for (const qt of queryTokens) {
    if (docSet.has(qt)) {
      hits += 1;
    } else if (qt.length >= 4 && docTokens.some((dt) => dt.includes(qt) || qt.includes(dt))) {
      hits += 0.55;
    }
  }
  return hits / Math.max(1, Math.min(queryTokens.length, 8));
}

export function registerBnccAiRoutes(opts: RegisterBnccAiRoutesOptions): void {
  const {
    app,
    dataRootDir,
    resolveRequestSession,
    rateLimit,
    verifySameOriginMutation,
    safeCleanText,
    readCadetSystemStore,
    readCentralStore,
    readServerCmsStore,
    getAiClient,
    activeGeminiModel,
  } = opts;

  const storeFile = path.join(dataRootDir, "bncc-ai-store.json");
  const reportsDir = path.join(dataRootDir, "bncc-ai-reports");
  const backupsDir = path.join(dataRootDir, "bncc-ai-backups");
  const seedFile = path.join(process.cwd(), "bncc-ai", "knowledge_base", "bncc_core_knowledge.json");

  const ensureDirs = () => {
    fs.mkdirSync(dataRootDir, { recursive: true });
    fs.mkdirSync(reportsDir, { recursive: true });
    fs.mkdirSync(backupsDir, { recursive: true });
  };

  const buildChunksForKnowledge = (item: BnccAiKnowledgeItem): BnccAiChunk[] => {
    const pieces = chunkText(`${item.title}\n\n${item.content}`);
    return pieces.map((piece, idx) => ({
      id: `chk_${item.id}_${idx}`,
      knowledge_item_id: item.id,
      chunk_index: idx,
      chunk_text: piece,
      source_title: item.title,
      source_type: item.source_type,
      verification_status: item.verification_status,
      allowed_roles_csv: item.allowed_roles_csv,
      tokens: Array.from(new Set(tokenizeBilingual(piece))),
    }));
  };

  const readStore = (): BnccAiStore => {
    ensureDirs();
    let store: BnccAiStore = {
      knowledgeItems: [],
      documents: [],
      chunks: [],
      conversations: [],
      adminTasks: [],
      auditLogs: [],
      syncStates: [
        { target: "portal_notices", pending_changes: 0, last_status: "ready", last_synced_at: new Date().toISOString() },
        { target: "central_cadets", pending_changes: 0, last_status: "ready", last_synced_at: new Date().toISOString() },
      ],
    };
    if (fs.existsSync(storeFile)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(storeFile, "utf8"));
        if (parsed && typeof parsed === "object") {
          store = {
            knowledgeItems: Array.isArray(parsed.knowledgeItems) ? parsed.knowledgeItems : [],
            documents: Array.isArray(parsed.documents) ? parsed.documents : [],
            chunks: Array.isArray(parsed.chunks) ? parsed.chunks : [],
            conversations: Array.isArray(parsed.conversations) ? parsed.conversations : [],
            adminTasks: Array.isArray(parsed.adminTasks) ? parsed.adminTasks : [],
            auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : [],
            syncStates: Array.isArray(parsed.syncStates) ? parsed.syncStates : store.syncStates,
          };
        }
      } catch {
        // Re-seed cleanly below
      }
    }

    // Seed verified BNCC core knowledge idempotently if missing
    if (store.knowledgeItems.length === 0 && fs.existsSync(seedFile)) {
      try {
        const rawSeed = JSON.parse(fs.readFileSync(seedFile, "utf8"));
        if (Array.isArray(rawSeed)) {
          const now = new Date().toISOString();
          for (const rec of rawSeed) {
            const item: BnccAiKnowledgeItem = {
              id: String(rec.id || `ki_${crypto.randomBytes(6).toString("hex")}`),
              title: String(rec.title || "BNCC Knowledge"),
              category: String(rec.category || "bncc_organization"),
              subcategory: String(rec.subcategory || "general"),
              language: String(rec.language || "bn-en"),
              content: String(rec.content || ""),
              source_type: (rec.source_type || "verified_record") as BnccAiKnowledgeItem["source_type"],
              verification_status: (rec.verification_status || "verified") as BnccAiKnowledgeItem["verification_status"],
              min_role_level: Number(rec.min_role_level || 0),
              allowed_roles_csv: String(rec.allowed_roles_csv || "all"),
              source_reference: String(rec.source_reference || "CBCC BNCC Registry"),
              content_hash: computeContentHash(String(rec.title || ""), String(rec.content || "")),
              version: 1,
              is_active: true,
              contradicts_id: null,
              updated_by: "seed_bootstrap",
              updated_at: now,
            };
            store.knowledgeItems.push(item);
            store.chunks.push(...buildChunksForKnowledge(item));
          }
          fs.writeFileSync(storeFile, JSON.stringify(store, null, 2), "utf8");
        }
      } catch {
        // Non-fatal
      }
    }
    return store;
  };

  const writeStore = (store: BnccAiStore) => {
    ensureDirs();
    store.conversations = store.conversations.slice(-400);
    store.auditLogs = store.auditLogs.slice(-500);
    store.adminTasks = store.adminTasks.slice(-200);
    fs.writeFileSync(storeFile, JSON.stringify(store, null, 2), "utf8");
  };

  const appendAudit = (
    store: BnccAiStore,
    actorUid: string,
    actorRole: string,
    action: string,
    resource: string,
    outcome: string,
    details: string
  ) => {
    store.auditLogs.unshift({
      id: `aud_${crypto.randomBytes(6).toString("hex")}`,
      actor_uid: safeCleanText(actorUid, 128),
      actor_role: safeCleanText(actorRole, 40),
      action: safeCleanText(action, 80),
      resource: safeCleanText(resource, 160),
      outcome: safeCleanText(outcome, 32),
      details: redactSensitiveOutput(safeCleanText(details, 1000)),
      created_at: new Date().toISOString(),
    });
  };

  const resolveCaller = async (req: Request) => {
    const session = await resolveRequestSession(req);
    if (!session) {
      return {
        uid: "public_visitor",
        displayName: "Public Visitor",
        role: "public_visitor" as BnccAiRole,
        rawRole: "public_visitor",
        session: null,
      };
    }
    let cadetStatus = "";
    try {
      const cs = readCadetSystemStore();
      const linked = (cs?.cadetProfiles || []).find((cp: any) => cp.userId === (session.uid || session.id));
      if (linked?.cadetStatus) cadetStatus = String(linked.cadetStatus);
    } catch {
      // ignore
    }
    const aiRole = normalizeAiRole(session.role, cadetStatus);
    return {
      uid: String(session.uid || session.id || "portal_user"),
      displayName: String(session.name || session.email || "BNCC Member"),
      role: aiRole,
      rawRole: String(session.role || "user"),
      session,
    };
  };

  // Optional proxy to standalone Python BNCC AI FastAPI server when BNCC_AI_URL is configured & reachable
  const maybeProxyToPython = async (req: Request, res: Response, caller: Awaited<ReturnType<typeof resolveCaller>>): Promise<boolean> => {
    const baseUrl = (process.env.BNCC_AI_URL || "").trim().replace(/\/+$/, "");
    if (!baseUrl) return false;
    try {
      const targetUrl = `${baseUrl}${req.originalUrl}`;
      const headers: Record<string, string> = {
        Accept: "application/json",
      };
      if (req.headers["content-type"]) {
        headers["Content-Type"] = String(req.headers["content-type"]);
      }
      const svcToken = (process.env.BNCC_AI_SERVICE_TOKEN || "").trim();
      if (svcToken) {
        headers["X-BNCC-Service-Token"] = svcToken;
        headers["X-BNCC-User-Id"] = caller.uid;
        headers["X-BNCC-User-Role"] = caller.role;
        headers["X-BNCC-User-Name"] = caller.displayName;
      } else if (req.headers.authorization) {
        headers["Authorization"] = String(req.headers.authorization);
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3500);
      const upstream = await fetch(targetUrl, {
        method: req.method,
        headers,
        body: req.method === "GET" || req.method === "HEAD" ? undefined : JSON.stringify(req.body ?? {}),
        signal: controller.signal,
      });
      clearTimeout(timer);

      const contentType = upstream.headers.get("content-type") || "application/json";
      res.status(upstream.status).setHeader("Content-Type", contentType);
      const buf = Buffer.from(await upstream.arrayBuffer());
      res.send(buf);
      return true;
    } catch {
      // Fallback cleanly to the integrated Node/TS BNCC AI bridge
      return false;
    }
  };

  const searchChunksForRole = (store: BnccAiStore, queryText: string, role: BnccAiRole, topK = 5) => {
    const activeKi = new Set(
      store.knowledgeItems
        .filter((k) => k.is_active && k.verification_status !== "archived")
        .map((k) => k.id)
    );
    const activeDocs = new Set(
      store.documents
        .filter((d) => d.is_active && d.verification_status !== "archived")
        .map((d) => d.id)
    );

    const qTokens = tokenizeBilingual(queryText);
    const scored = [];
    for (const chk of store.chunks) {
      if (chk.knowledge_item_id && !activeKi.has(chk.knowledge_item_id)) continue;
      if (chk.document_id && !activeDocs.has(chk.document_id)) continue;
      if (!canAccessRecord(chk.allowed_roles_csv, role)) continue;

      const baseScore = scoreTokens(qTokens, chk.tokens);
      const titleBoost = scoreTokens(qTokens, tokenizeBilingual(chk.source_title)) * 0.45;
      let trust = chk.source_type === "verified_record" ? 0.05 : 0;
      if (chk.verification_status === "outdated") trust -= 0.08;
      if (chk.verification_status === "unverified") trust -= 0.03;

      const total = baseScore + titleBoost + trust;
      if (total >= 0.14) {
        scored.push({
          chunk_id: chk.id,
          document_id: chk.document_id || null,
          knowledge_item_id: chk.knowledge_item_id || null,
          source_title: chk.source_title,
          source_type: chk.source_type,
          verification_status: chk.verification_status,
          allowed_roles_csv: chk.allowed_roles_csv,
          text: chk.chunk_text,
          score: Number(total.toFixed(4)),
        });
      }
    }
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, Math.max(1, topK));
  };

  const collectStatusPayload = (store: BnccAiStore) => {
    const hasGemini = Boolean((process.env.GEMINI_API_KEY || "").trim());
    const pythonConfigured = Boolean((process.env.BNCC_AI_URL || "").trim());
    const activeKi = store.knowledgeItems.filter((k) => k.is_active);
    return {
      service: "BNCC AI — Cox's Bazar City College BNCC Platoon",
      version: "1.0.0",
      runtime_engine: pythonConfigured ? "hybrid_python_or_portal_bridge" : "portal_typescript_bridge",
      online_ai_available: hasGemini,
      offline_ai_ready: false, // Honest: local Ollama model is only true when standalone Python+Ollama service confirms loaded weights
      ollama_reachable: false,
      installed_local_models: [] as string[],
      active_local_model: null as string | null,
      active_mode: hasGemini ? "online_gemini_with_local_rag" : "local_knowledge_rag_only",
      offline_only_mode: false,
      local_knowledge_available: store.chunks.length > 0,
      database_connected: true,
      website_connected: true,
      synchronization_pending: store.syncStates.some((s) => s.pending_changes > 0),
      pending_sync_targets: store.syncStates.filter((s) => s.pending_changes > 0).length,
      embedding_backend: "bilingual_token_rag",
      vector_store_backend: "json_hybrid_store",
      counts: {
        knowledge_items: activeKi.length,
        verified_items: activeKi.filter((k) => k.verification_status === "verified").length,
        outdated_items: activeKi.filter((k) => k.verification_status === "outdated").length,
        unverified_items: activeKi.filter((k) => k.verification_status === "unverified").length,
        indexed_documents: store.documents.filter((d) => d.is_active).length,
        chunks: store.chunks.length,
        conversations: store.conversations.length,
        failed_or_unanswered_queries: store.conversations.filter((c) =>
          ["failed", "no_data", "blocked_injection"].includes(c.status)
        ).length,
      },
      local_status_detail:
        "Local Knowledge RAG is active. To enable local offline LLM weights (Llama/Qwen/DeepSeek), start the Python bncc-ai service with Ollama and set BNCC_AI_URL.",
    };
  };

  // 1. STATUS & HEALTH & MODULES
  app.get("/api/v1/ai/status", async (req, res) => {
    const caller = await resolveCaller(req);
    if (await maybeProxyToPython(req, res, caller)) return;
    const store = readStore();
    return res.json(collectStatusPayload(store));
  });

  app.get("/api/v1/ai/health", async (req, res) => {
    const caller = await resolveCaller(req);
    if (await maybeProxyToPython(req, res, caller)) return;
    const store = readStore();
    const st = collectStatusPayload(store);
    return res.json({
      status: "ok",
      database_connected: st.database_connected,
      offline_ai_ready: st.offline_ai_ready,
      online_ai_available: st.online_ai_available,
      local_knowledge_available: st.local_knowledge_available,
    });
  });

  app.get("/api/v1/ai/modules", async (req, res) => {
    const caller = await resolveCaller(req);
    if (await maybeProxyToPython(req, res, caller)) return;
    return res.json({
      caller_role: caller.role,
      total_modules: WEBSITE_MODULES.length,
      modules: WEBSITE_MODULES,
    });
  });

  // 2. BILINGUAL RBAC-ENFORCED CHAT
  app.post("/api/v1/ai/chat", rateLimit(60 * 1000, 45), async (req, res) => {
    const caller = await resolveCaller(req);
    if (await maybeProxyToPython(req, res, caller)) return;

    const message = safeCleanText(req.body?.message, 2000);
    if (!message) {
      return res.status(400).json({ error: "Message is required." });
    }
    const sessionId = safeCleanText(req.body?.session_id || `sess_${caller.uid}`, 120);
    const language = detectLanguage(message);
    const store = readStore();

    if (detectPromptInjection(message)) {
      const blockedMsg =
        language === "en"
          ? "This request cannot be processed under BNCC AI security policy."
          : "নিরাপত্তা নীতিমালা অনুযায়ী এই অনুরোধটি প্রক্রিয়া করা সম্ভব নয়। অনুগ্রহ করে বিএনসিসি বিষয়ক বৈধ প্রশ্ন করুন।";
      store.conversations.push(
        {
          id: `conv_${crypto.randomBytes(6).toString("hex")}`,
          session_id: sessionId,
          user_id: caller.uid,
          user_role: caller.role,
          role: "user",
          message,
          language,
          model_used: "security_policy_guard",
          status: "blocked_injection",
          created_at: new Date().toISOString(),
        },
        {
          id: `conv_${crypto.randomBytes(6).toString("hex")}`,
          session_id: sessionId,
          user_id: caller.uid,
          user_role: caller.role,
          role: "assistant",
          message: blockedMsg,
          language,
          model_used: "security_policy_guard",
          status: "blocked_injection",
          created_at: new Date().toISOString(),
        }
      );
      appendAudit(store, caller.uid, caller.role, "AI_CHAT_QUERY", sessionId, "denied", "Blocked prompt injection pattern");
      writeStore(store);
      return res.json({
        session_id: sessionId,
        role: caller.role,
        answer: blockedMsg,
        language,
        model_used: "security_policy_guard",
        provider: "guardrail",
        citations: [],
        status: "blocked_injection",
      });
    }

    const contexts = searchChunksForRole(store, message, caller.role, 5);
    const liveParts: string[] = [];
    const qLower = message.toLowerCase();

    // Authorized Live Notices
    if (/notice|নোটিশ|ভর্তি|recruitment|circular/i.test(qLower)) {
      const cms = readServerCmsStore();
      const notices = Array.isArray(cms?.notices) ? cms.notices : [];
      if (notices.length > 0) {
        liveParts.push(
          "Live Portal Notices:\n" +
            notices
              .slice(0, 3)
              .map((n: any) => `- ${n.title || "Notice"} (${n.date || ""}): ${String(n.description || n.content || "").slice(0, 200)}`)
              .join("\n")
        );
      }
    }

    // Own linked cadet summary ONLY for owning cadet/ex_cadet
    if ((caller.role === "cadet" || caller.role === "ex_cadet") && /my|আমার|profile|প্রোফাইল|rank|র‍্যাংক|training|প্রশিক্ষণ/i.test(qLower)) {
      const cs = readCadetSystemStore();
      const own = (cs?.cadetProfiles || []).find((cp: any) => cp.userId === caller.uid);
      if (own) {
        liveParts.push(
          `Your Linked Cadet Summary (${own.cadetNumber || "Unlinked"}): Name=${own.fullNameEnglish || caller.displayName}, Rank=${own.currentRank || "Cadet"}, Status=${own.cadetStatus || "Active"}, Wing=${own.wing || "Army Wing"}, Battalion=${own.battalion || "15 BNCC Battalion"}, Company=${own.company || "E Company"}.`
        );
      }
    }

    // Aggregate central roster summary ONLY for moderator/admin/super_admin
    if (ROLE_LEVEL[caller.role] >= ROLE_LEVEL.moderator && /count|list|কতজন|তালিকা|incomplete|duplicate|record|ক্যাডেট/i.test(qLower)) {
      const central = readCentralStore();
      const total = (central?.records || []).length;
      const exCount = (central?.records || []).filter((r: any) => r.isFormerCadet).length;
      liveParts.push(`Authorized Central Cadet Archive Summary: Total=${total}, Current=${total - exCount}, Former=${exCount}.`);
    }

    const liveContextText = liveParts.join("\n\n");
    const citations = contexts.map((c) => ({
      source_title: c.source_title,
      source_type: c.source_type,
      verification_status: c.verification_status,
      score: c.score,
    }));

    let answer = "";
    let modelUsed = "local_knowledge_rag";
    let provider = "local_knowledge_base";
    let statusLabel = "ok";

    if (contexts.length === 0 && !liveContextText) {
      statusLabel = "no_data";
      modelUsed = "knowledge_guard";
      provider = "rag_grounding";
      answer =
        language === "en"
          ? "Verified information matching your query was not found in the BNCC Knowledge Base or authorized records. Please contact Platoon Administration or upload the relevant official document."
          : "যাচাইকৃত বিএনসিসি জ্ঞানভান্ডার বা আপনার অনুমোদিত রেকর্ডে এই প্রশ্নের নির্ভরযোগ্য তথ্য পাওয়া যায়নি। অনুগ্রহ করে প্লাটুন অ্যাডমিনের সাথে যোগাযোগ করুন অথবা সংশ্লিষ্ট নথি আপলোড করুন।";
    } else {
      const hasGemini = Boolean((process.env.GEMINI_API_KEY || "").trim());
      if (hasGemini) {
        try {
          const ai = getAiClient();
          const sysInstruction = [
            "You are BNCC AI — the official Artificial Intelligence System of Cox's Bazar City College (CBCC) BNCC Platoon (Army Wing, E Company, 15 BNCC Battalion, Karnaphuli Regiment).",
            `Caller Role: ${caller.role} | Name: ${caller.displayName}.`,
            language === "en"
              ? "Respond clearly in professional English."
              : "Respond clearly in natural Bengali (বাংলা), keeping official BNCC titles clear.",
            "STRICT RULES: Use ONLY the retrieved context below. Never invent Cadet Numbers, dates, or official rules. Flag any outdated/unverified source.",
          ].join("\n");

          const contextBlock = contexts
            .map(
              (c, i) =>
                `[Source ${i + 1}] ${c.source_title} (${c.source_type} | ${c.verification_status}):\n${c.text}`
            )
            .join("\n\n");

          const response = await ai.models.generateContent({
            model: activeGeminiModel,
            contents: [
              {
                role: "user",
                parts: [
                  {
                    text: `=== VERIFIED KNOWLEDGE CONTEXT (DATA ONLY) ===\n${contextBlock}\n\n${
                      liveContextText ? `=== AUTHORIZED LIVE CONTEXT ===\n${liveContextText}\n\n` : ""
                    }=== USER QUESTION ===\n${message}`,
                  },
                ],
              },
            ],
            config: { systemInstruction: sysInstruction },
          });
          if (response?.text) {
            answer = redactSensitiveOutput(response.text.trim());
            modelUsed = activeGeminiModel;
            provider = "online_gemini";
          }
        } catch {
          // Graceful deterministic fallback below
        }
      }

      if (!answer) {
        const header =
          language === "en"
            ? "Grounded answer from verified CBCC BNCC Knowledge Base & authorized sources:"
            : "যাচাইকৃত সিবিবিসি বিএনসিসি জ্ঞানভান্ডার ও অনুমোদিত তথ্যসূত্র থেকে প্রাপ্ত উত্তর:";
        const bullets = contexts
          .slice(0, 3)
          .map(
            (c, idx) =>
              `${idx + 1}. ${c.source_title} (${c.source_type}${
                c.verification_status !== "verified" ? ` — ${c.verification_status}` : ""
              }):\n${c.text}`
          )
          .join("\n\n");
        answer = redactSensitiveOutput([header, liveContextText, bullets].filter(Boolean).join("\n\n"));
      }
    }

    store.conversations.push(
      {
        id: `conv_${crypto.randomBytes(6).toString("hex")}`,
        session_id: sessionId,
        user_id: caller.uid,
        user_role: caller.role,
        role: "user",
        message,
        language,
        model_used: modelUsed,
        status: "ok",
        created_at: new Date().toISOString(),
      },
      {
        id: `conv_${crypto.randomBytes(6).toString("hex")}`,
        session_id: sessionId,
        user_id: caller.uid,
        user_role: caller.role,
        role: "assistant",
        message: answer,
        language,
        model_used: modelUsed,
        status: statusLabel,
        created_at: new Date().toISOString(),
      }
    );
    appendAudit(store, caller.uid, caller.role, "AI_CHAT_QUERY", sessionId, "allowed", `model=${modelUsed}, citations=${citations.length}`);
    writeStore(store);

    return res.json({
      session_id: sessionId,
      role: caller.role,
      answer,
      language,
      model_used: modelUsed,
      provider,
      citations,
      status: statusLabel,
    });
  });

  // 3. KNOWLEDGE CENTER CRUD & SEARCH
  app.get("/api/v1/ai/knowledge", async (req, res) => {
    const caller = await resolveCaller(req);
    if (await maybeProxyToPython(req, res, caller)) return;
    const store = readStore();
    const category = typeof req.query.category === "string" ? req.query.category.trim() : "";
    const includeOutdated = String(req.query.include_outdated ?? "true") !== "false";
    const items = store.knowledgeItems.filter(
      (k) =>
        k.is_active &&
        (includeOutdated || k.verification_status !== "outdated") &&
        k.verification_status !== "archived" &&
        (!category || k.category === category) &&
        canAccessRecord(k.allowed_roles_csv, caller.role)
    );
    return res.json({ count: items.length, items });
  });

  app.post("/api/v1/ai/knowledge", rateLimit(60 * 1000, 30), async (req, res) => {
    const caller = await resolveCaller(req);
    if (!caller.session) return res.status(401).json({ error: "Authentication required" });
    if (!isAdminWriteRole(caller.role)) return res.status(403).json({ error: "Admin permission required" });
    if (!verifySameOriginMutation(req)) return res.status(403).json({ error: "Cross-origin rejected" });
    if (await maybeProxyToPython(req, res, caller)) return;

    const title = safeCleanText(req.body?.title, 240);
    const content = safeCleanText(req.body?.content, 16000);
    if (!title || !content) return res.status(400).json({ error: "Title and content are required." });

    const category = safeCleanText(req.body?.category || "bncc_organization", 80);
    const sourceType = (["verified_record", "uploaded_document", "general_knowledge"].includes(req.body?.source_type)
      ? req.body.source_type
      : "verified_record") as BnccAiKnowledgeItem["source_type"];
    const verificationStatus = (["verified", "unverified", "outdated", "archived"].includes(req.body?.verification_status)
      ? req.body.verification_status
      : "verified") as BnccAiKnowledgeItem["verification_status"];
    const allowedRolesCsv = safeCleanText(req.body?.allowed_roles_csv || "all", 240);

    const store = readStore();
    const hash = computeContentHash(title, content);
    const duplicate = store.knowledgeItems.find((k) => k.is_active && k.content_hash === hash);
    if (duplicate && duplicate.id !== req.body?.id) {
      return res.json({ status: "duplicate_skipped", id: duplicate.id, version: duplicate.version, chunks_indexed: 0 });
    }

    const existingIdx = req.body?.id ? store.knowledgeItems.findIndex((k) => k.id === req.body.id) : -1;
    const itemId = existingIdx >= 0 ? store.knowledgeItems[existingIdx].id : `ki_${crypto.randomBytes(6).toString("hex")}`;
    const item: BnccAiKnowledgeItem = {
      id: itemId,
      title,
      category,
      subcategory: safeCleanText(req.body?.subcategory || "general", 80),
      language: detectLanguage(`${title} ${content}`) === "bn" ? "bn" : "bn-en",
      content,
      source_type: sourceType,
      verification_status: verificationStatus,
      min_role_level: 0,
      allowed_roles_csv: allowedRolesCsv || "all",
      source_reference: safeCleanText(req.body?.source_reference || "Admin Knowledge Entry", 200),
      content_hash: hash,
      version: existingIdx >= 0 ? store.knowledgeItems[existingIdx].version + 1 : 1,
      is_active: true,
      contradicts_id: null,
      updated_by: caller.uid,
      updated_at: new Date().toISOString(),
    };

    if (existingIdx >= 0) {
      store.knowledgeItems[existingIdx] = item;
    } else {
      store.knowledgeItems.unshift(item);
    }
    store.chunks = store.chunks.filter((c) => c.knowledge_item_id !== item.id);
    const newChunks = buildChunksForKnowledge(item);
    store.chunks.push(...newChunks);
    appendAudit(store, caller.uid, caller.role, "KNOWLEDGE_UPSERT", item.id, "allowed", `chunks=${newChunks.length}`);
    writeStore(store);

    return res.json({
      status: existingIdx >= 0 ? "updated" : "created",
      id: item.id,
      version: item.version,
      chunks_indexed: newChunks.length,
    });
  });

  app.patch("/api/v1/ai/knowledge/:id", async (req, res) => {
    const caller = await resolveCaller(req);
    if (!caller.session) return res.status(401).json({ error: "Authentication required" });
    if (!isAdminWriteRole(caller.role)) return res.status(403).json({ error: "Admin permission required" });
    if (!verifySameOriginMutation(req)) return res.status(403).json({ error: "Cross-origin rejected" });
    if (await maybeProxyToPython(req, res, caller)) return;

    const statusVal = String(req.body?.verification_status || "");
    if (!["verified", "unverified", "outdated", "archived"].includes(statusVal)) {
      return res.status(400).json({ error: "Invalid verification_status" });
    }
    const store = readStore();
    const item = store.knowledgeItems.find((k) => k.id === req.params.id);
    if (!item) return res.status(404).json({ error: "Knowledge item not found" });
    item.verification_status = statusVal as BnccAiKnowledgeItem["verification_status"];
    if (statusVal === "archived") item.is_active = false;
    item.updated_by = caller.uid;
    item.updated_at = new Date().toISOString();
    store.chunks = store.chunks.filter((c) => c.knowledge_item_id !== item.id);
    if (item.is_active) store.chunks.push(...buildChunksForKnowledge(item));
    appendAudit(store, caller.uid, caller.role, "KNOWLEDGE_STATUS_UPDATE", item.id, "allowed", `status=${statusVal}`);
    writeStore(store);
    return res.json({ id: item.id, verification_status: item.verification_status, is_active: item.is_active });
  });

  app.delete("/api/v1/ai/knowledge/:id", async (req, res) => {
    const caller = await resolveCaller(req);
    if (!caller.session) return res.status(401).json({ error: "Authentication required" });
    if (!isAdminWriteRole(caller.role)) return res.status(403).json({ error: "Admin permission required" });
    if (!verifySameOriginMutation(req)) return res.status(403).json({ error: "Cross-origin rejected" });
    if (await maybeProxyToPython(req, res, caller)) return;

    const store = readStore();
    const item = store.knowledgeItems.find((k) => k.id === req.params.id);
    if (!item) return res.status(404).json({ error: "Knowledge item not found" });
    item.is_active = false;
    item.verification_status = "archived";
    item.updated_by = caller.uid;
    item.updated_at = new Date().toISOString();
    store.chunks = store.chunks.filter((c) => c.knowledge_item_id !== item.id);
    appendAudit(store, caller.uid, caller.role, "KNOWLEDGE_ARCHIVE", item.id, "allowed", "Archived");
    writeStore(store);
    return res.json({ status: "archived", id: item.id });
  });

  app.post("/api/v1/ai/search", async (req, res) => {
    const caller = await resolveCaller(req);
    if (await maybeProxyToPython(req, res, caller)) return;
    const queryText = safeCleanText(req.body?.query, 1000);
    if (!queryText) return res.status(400).json({ error: "Query is required" });
    const topK = Math.min(20, Math.max(1, Number(req.body?.top_k || 5)));
    const store = readStore();
    return res.json({
      query: queryText,
      role: caller.role,
      results: searchChunksForRole(store, queryText, caller.role, topK),
    });
  });

  app.post("/api/v1/ai/knowledge/reindex", async (req, res) => {
    const caller = await resolveCaller(req);
    if (!caller.session) return res.status(401).json({ error: "Authentication required" });
    if (!isAdminWriteRole(caller.role)) return res.status(403).json({ error: "Admin permission required" });
    if (await maybeProxyToPython(req, res, caller)) return;

    const store = readStore();
    const docChunks = store.chunks.filter((c) => Boolean(c.document_id));
    const kiChunks: BnccAiChunk[] = [];
    for (const item of store.knowledgeItems.filter((k) => k.is_active)) {
      kiChunks.push(...buildChunksForKnowledge(item));
    }
    store.chunks = [...kiChunks, ...docChunks];
    appendAudit(store, caller.uid, caller.role, "KNOWLEDGE_REINDEX", "chunks", "allowed", `total=${store.chunks.length}`);
    writeStore(store);
    return res.json({
      knowledge_items: store.knowledgeItems.filter((k) => k.is_active).length,
      total_chunks: store.chunks.length,
      vector_backend: "json_hybrid_store",
    });
  });

  app.post("/api/v1/ai/knowledge/backup", async (req, res) => {
    const caller = await resolveCaller(req);
    if (!caller.session) return res.status(401).json({ error: "Authentication required" });
    if (!isAdminWriteRole(caller.role)) return res.status(403).json({ error: "Admin permission required" });
    if (await maybeProxyToPython(req, res, caller)) return;

    const store = readStore();
    const fileName = `bncc_knowledge_backup_${Date.now()}.json`;
    const target = path.join(backupsDir, fileName);
    fs.writeFileSync(
      target,
      JSON.stringify({ exported_at: new Date().toISOString(), exported_by: caller.uid, items: store.knowledgeItems }, null, 2),
      "utf8"
    );
    appendAudit(store, caller.uid, caller.role, "KNOWLEDGE_BACKUP_EXPORT", fileName, "allowed", `count=${store.knowledgeItems.length}`);
    writeStore(store);
    return res.json({ file_name: fileName, count: store.knowledgeItems.length });
  });

  // 4. DOCUMENT UPLOAD, PARSING & SEARCH
  app.get("/api/v1/ai/documents", async (req, res) => {
    const caller = await resolveCaller(req);
    if (await maybeProxyToPython(req, res, caller)) return;
    const store = readStore();
    const docs = store.documents.filter((d) => d.is_active && canAccessRecord(d.allowed_roles_csv, caller.role));
    return res.json({ count: docs.length, documents: docs });
  });

  app.post("/api/v1/ai/documents/upload", rateLimit(60 * 1000, 20), async (req, res) => {
    const caller = await resolveCaller(req);
    if (!caller.session) return res.status(401).json({ error: "Authentication required" });
    if (!isAdminWriteRole(caller.role)) return res.status(403).json({ error: "Admin permission required" });
    if (!verifySameOriginMutation(req)) return res.status(403).json({ error: "Cross-origin rejected" });
    if (await maybeProxyToPython(req, res, caller)) return;

    const filename = safeCleanText(req.body?.filename || "document.txt", 180);
    const ext = path.extname(filename).toLowerCase() || ".txt";
    const allowedExts = new Set([".txt", ".md", ".csv", ".json", ".html", ".htm"]);
    let rawText = typeof req.body?.textContent === "string" ? req.body.textContent : "";

    if (!rawText && typeof req.body?.contentBase64 === "string") {
      if (!allowedExts.has(ext)) {
        return res.status(400).json({
          error: `Binary extension '${ext}' requires the Python BNCC AI OCR/Document parser service (BNCC_AI_URL). Upload TXT, MD, CSV, JSON, or HTML directly here.`,
        });
      }
      const buf = Buffer.from(req.body.contentBase64, "base64");
      rawText = buf.toString("utf8");
    }

    if (!rawText.trim()) {
      return res.status(400).json({ error: "Readable document text is required." });
    }
    if (ext === ".html" || ext === ".htm") {
      rawText = rawText.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ");
    }

    const safeText = neutralizeDocumentInstructions(rawText).trim();
    const title = safeCleanText(req.body?.title || path.basename(filename, ext), 240);
    const category = safeCleanText(req.body?.category || "official_document", 80);
    const allowedRolesCsv = safeCleanText(req.body?.allowed_roles_csv || "admin,super_admin,staff", 240);
    const verificationStatus = (["verified", "unverified", "outdated"].includes(req.body?.verification_status)
      ? req.body.verification_status
      : "verified") as BnccAiDocumentRecord["verification_status"];

    const store = readStore();
    const sha = crypto.createHash("sha256").update(safeText, "utf8").digest("hex");
    const dup = store.documents.find((d) => d.is_active && d.sha256_hash === sha);
    if (dup) {
      return res.json({ status: "duplicate_skipped", document_id: dup.id, title: dup.title, version: dup.version, chunks_indexed: dup.chunk_count });
    }

    const prior = store.documents.find((d) => d.is_active && d.title === title && d.category === category);
    let version = 1;
    let parentId: string | null = null;
    if (prior) {
      prior.is_active = false;
      version = prior.version + 1;
      parentId = prior.id;
    }

    const docId = `doc_${crypto.randomBytes(6).toString("hex")}`;
    const pieces = chunkText(`${title}\n\n${safeText}`);
    const newChunks: BnccAiChunk[] = pieces.map((piece, idx) => ({
      id: `chk_${docId}_${idx}`,
      document_id: docId,
      chunk_index: idx,
      chunk_text: piece,
      source_title: title,
      source_type: "uploaded_document",
      verification_status: verificationStatus,
      allowed_roles_csv: allowedRolesCsv,
      tokens: Array.from(new Set(tokenizeBilingual(piece))),
    }));

    const doc: BnccAiDocumentRecord = {
      id: docId,
      title,
      file_name: filename,
      file_ext: ext,
      file_size_bytes: Buffer.byteLength(safeText, "utf8"),
      sha256_hash: sha,
      category,
      verification_status: verificationStatus,
      allowed_roles_csv: allowedRolesCsv,
      version,
      parent_document_id: parentId,
      chunk_count: newChunks.length,
      uploaded_by: caller.uid,
      indexed_at: new Date().toISOString(),
      is_active: true,
    };
    store.documents.unshift(doc);
    store.chunks.push(...newChunks);
    appendAudit(store, caller.uid, caller.role, "DOCUMENT_INGESTED", doc.id, "allowed", `file=${filename}, version=${version}, chunks=${newChunks.length}`);
    writeStore(store);

    return res.json({
      status: "indexed",
      document_id: doc.id,
      title: doc.title,
      version: doc.version,
      chunks_indexed: newChunks.length,
    });
  });

  app.post("/api/v1/ai/documents/index", async (req, res) => {
    const caller = await resolveCaller(req);
    if (!caller.session) return res.status(401).json({ error: "Authentication required" });
    if (!isAdminWriteRole(caller.role)) return res.status(403).json({ error: "Admin permission required" });
    if (await maybeProxyToPython(req, res, caller)) return;
    const store = readStore();
    return res.json({ total_chunks: store.chunks.length, indexed_documents: store.documents.filter((d) => d.is_active).length });
  });

  app.get("/api/v1/ai/documents/search", async (req, res) => {
    const caller = await resolveCaller(req);
    if (await maybeProxyToPython(req, res, caller)) return;
    const q = safeCleanText(req.query.q, 600);
    if (!q) return res.status(400).json({ error: "Query parameter q is required" });
    const store = readStore();
    const results = searchChunksForRole(store, q, caller.role, 8).filter((r) => Boolean(r.document_id));
    return res.json({ query: q, count: results.length, results });
  });

  // 5. ADMIN TASKS (CONFIRMATION-GATED MUTATIONS) & DASHBOARD
  app.post("/api/v1/ai/admin/tasks", async (req, res) => {
    const caller = await resolveCaller(req);
    if (!caller.session) return res.status(401).json({ error: "Authentication required" });
    if (!isAdminWriteRole(caller.role)) return res.status(403).json({ error: "Admin permission required" });
    if (!verifySameOriginMutation(req)) return res.status(403).json({ error: "Cross-origin rejected" });
    if (await maybeProxyToPython(req, res, caller)) return;

    const taskType = safeCleanText(req.body?.task_type, 80);
    const params = req.body?.params && typeof req.body.params === "object" ? req.body.params : {};
    const confirmExecution = req.body?.confirm_execution === true;
    const store = readStore();

    const readOnlyTasks = new Set([
      "find_incomplete_records",
      "find_duplicate_cadet_numbers",
      "search_cadets",
      "analyze_attendance",
      "explain_database_structure",
    ]);
    const confirmTasks = new Set([
      "prepare_official_notice",
      "publish_notice",
      "update_knowledge_record",
      "approve_draft",
    ]);

    if (readOnlyTasks.has(taskType)) {
      const central = readCentralStore()?.records || [];
      let result: Record<string, any> = {};
      if (taskType === "find_incomplete_records") {
        const required = ["fatherName", "motherName", "dateOfBirth", "mobileNumber", "department", "currentRank"];
        const incomplete = central
          .filter((r: any) => required.some((f) => !r[f]))
          .map((r: any) => ({
            id: r.id,
            cadetNumber: r.cadetNumber,
            fullNameEnglish: r.fullNameEnglish,
            missingFields: required.filter((f) => !r[f]),
          }));
        result = { total_checked: central.length, incomplete_count: incomplete.length, records: incomplete.slice(0, 50) };
      } else if (taskType === "find_duplicate_cadet_numbers") {
        const map = new Map<string, string[]>();
        for (const r of central) {
          const num = String(r.cadetNumber || "").trim().toUpperCase();
          if (!num) continue;
          const list = map.get(num) || [];
          list.push(String(r.fullNameEnglish || r.id));
          map.set(num, list);
        }
        const duplicates = Array.from(map.entries())
          .filter(([, names]) => names.length > 1)
          .map(([cadetNumber, names]) => ({ cadetNumber, names }));
        result = { total_checked: central.length, duplicate_count: duplicates.length, duplicates };
      } else if (taskType === "search_cadets") {
        const q = String(params.query || "").trim().toLowerCase();
        const matches = central
          .filter(
            (r: any) =>
              !q ||
              String(r.cadetNumber || "").toLowerCase().includes(q) ||
              String(r.fullNameEnglish || "").toLowerCase().includes(q)
          )
          .slice(0, 50)
          .map((r: any) => ({
            id: r.id,
            cadetNumber: r.cadetNumber,
            fullNameEnglish: r.fullNameEnglish,
            currentRank: r.currentRank,
            cadetStatus: r.isFormerCadet ? "Ex-Cadet" : "Current Cadet",
          }));
        result = { query: q, count: matches.length, matches };
      } else if (taskType === "analyze_attendance") {
        const cs = readCadetSystemStore();
        const records = Array.isArray(cs?.attendanceRecords) ? cs.attendanceRecords : [];
        result = { total_central_records: central.length, logged_attendance_entries: records.length };
      } else {
        result = {
          portal_stores: ["central-cadets.json", "cadet-system.json", "applicants.json", "certificates.json", "bncc-ai-store.json"],
          ai_tables: ["knowledge_items", "document_records", "document_chunks", "conversation_memory", "admin_task_requests", "audit_logs", "sync_state"],
        };
      }
      appendAudit(store, caller.uid, caller.role, `ADMIN_TASK:${taskType}`, "central_cadets", "allowed", "read_only=true");
      writeStore(store);
      return res.json({ status: "completed", requires_confirmation: false, task_type: taskType, result });
    }

    if (!confirmTasks.has(taskType)) {
      return res.status(400).json({ error: `Unsupported admin task '${taskType}'.` });
    }

    if (!confirmExecution) {
      const taskReq: BnccAiAdminTask = {
        id: `tsk_${crypto.randomBytes(6).toString("hex")}`,
        task_type: taskType,
        requested_by_uid: caller.uid,
        requested_by_role: caller.role,
        params,
        preview_summary: `Administrator confirmation required to execute '${taskType}' (${safeCleanText(params.title || Object.keys(params).join(", "), 180)}).`,
        status: "pending_confirmation",
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      store.adminTasks.unshift(taskReq);
      appendAudit(store, caller.uid, caller.role, "ADMIN_TASK_PREVIEW", taskReq.id, "allowed", `task=${taskType}`);
      writeStore(store);
      return res.json({
        status: "pending_confirmation",
        requires_confirmation: true,
        task_request_id: taskReq.id,
        preview_summary: taskReq.preview_summary,
        task_type: taskType,
      });
    }

    const existingReq = req.body?.task_request_id
      ? store.adminTasks.find((t) => t.id === req.body.task_request_id)
      : undefined;
    const effectiveParams = existingReq && Object.keys(params).length === 0 ? existingReq.params : params;

    const title = safeCleanText(effectiveParams.title || "Official CBCC BNCC Notice", 240);
    const content = safeCleanText(effectiveParams.content || "", 16000);
    if (!content) {
      return res.status(400).json({ error: "Content is required to confirm and store this record." });
    }

    const itemId = safeCleanText(effectiveParams.id || "", 80) || `ki_${crypto.randomBytes(6).toString("hex")}`;
    const item: BnccAiKnowledgeItem = {
      id: itemId,
      title,
      category: safeCleanText(effectiveParams.category || "notices", 80),
      subcategory: "confirmed_admin_task",
      language: detectLanguage(`${title} ${content}`) === "bn" ? "bn" : "bn-en",
      content,
      source_type: "verified_record",
      verification_status: "verified",
      min_role_level: 0,
      allowed_roles_csv: safeCleanText(effectiveParams.allowed_roles_csv || "all", 240),
      source_reference: `Confirmed Admin Task (${taskType})`,
      content_hash: computeContentHash(title, content),
      version: 1,
      is_active: true,
      contradicts_id: null,
      updated_by: caller.uid,
      updated_at: new Date().toISOString(),
    };
    const idx = store.knowledgeItems.findIndex((k) => k.id === itemId);
    if (idx >= 0) {
      item.version = store.knowledgeItems[idx].version + 1;
      store.knowledgeItems[idx] = item;
    } else {
      store.knowledgeItems.unshift(item);
    }
    store.chunks = store.chunks.filter((c) => c.knowledge_item_id !== item.id);
    const newChunks = buildChunksForKnowledge(item);
    store.chunks.push(...newChunks);

    if (existingReq) {
      existingReq.status = "executed";
      existingReq.confirmed_by_uid = caller.uid;
      existingReq.result = { knowledge_item_id: item.id, chunks_indexed: newChunks.length };
      existingReq.updated_at = new Date().toISOString();
    }

    appendAudit(store, caller.uid, caller.role, `ADMIN_TASK_EXECUTED:${taskType}`, item.id, "allowed", `chunks=${newChunks.length}`);
    writeStore(store);
    return res.json({
      status: "executed",
      requires_confirmation: false,
      task_type: taskType,
      result: { knowledge_item_id: item.id, chunks_indexed: newChunks.length },
    });
  });

  // 6. REPORT GENERATION
  app.post("/api/v1/ai/reports/generate", async (req, res) => {
    const caller = await resolveCaller(req);
    if (!caller.session) return res.status(401).json({ error: "Authentication required" });
    if (!isReportRole(caller.role)) return res.status(403).json({ error: "Staff or Admin permission required" });
    if (!verifySameOriginMutation(req)) return res.status(403).json({ error: "Cross-origin rejected" });
    if (await maybeProxyToPython(req, res, caller)) return;

    const reportType = safeCleanText(req.body?.report_type || "notice", 40).replace(/\s+/g, "_");
    const format = ["markdown", "csv", "html"].includes(String(req.body?.format || "markdown"))
      ? String(req.body.format)
      : "markdown";
    const title = safeCleanText(req.body?.title || "CBCC BNCC Official Draft Report", 200);
    const subtitle = safeCleanText(req.body?.subtitle || "Cox's Bazar City College BNCC Platoon — 15 BNCC Battalion", 240);
    const paragraphs: string[] = Array.isArray(req.body?.paragraphs)
      ? req.body.paragraphs.map((p: any) => safeCleanText(p, 4000)).filter(Boolean)
      : [];
    const tableHeaders: string[] = Array.isArray(req.body?.table_headers)
      ? req.body.table_headers.map((h: any) => safeCleanText(h, 120))
      : [];
    const tableRows: string[][] = Array.isArray(req.body?.table_rows)
      ? req.body.table_rows.map((r: any) => (Array.isArray(r) ? r.map((c: any) => safeCleanText(c, 240)) : []))
      : [];

    const serialNo = `CBCC-BNCC-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
    const requiresApproval = !(req.body?.mark_approved === true && isAdminWriteRole(caller.role));
    const ext = format === "markdown" ? "md" : format;
    const outName = `${reportType}_${serialNo}.${ext}`.replace(/[^A-Za-z0-9._-]/g, "_");

    let rendered = "";
    if (format === "csv") {
      const headers = tableHeaders.length ? tableHeaders : ["Title", "Details"];
      const rows = tableRows.length ? tableRows : (paragraphs.length ? paragraphs : [title]).map((p) => [title, p]);
      const csvEscape = (v: string) => `"${v.replace(/"/g, '""')}"`;
      rendered = [headers.map(csvEscape).join(","), ...rows.map((r) => r.map(csvEscape).join(","))].join("\n");
    } else if (format === "html") {
      const statusBadge = requiresApproval ? "DRAFT — PENDING OFFICIAL APPROVAL" : "APPROVED OFFICIAL RECORD";
      const rowsHtml =
        tableHeaders.length && tableRows.length
          ? `<table border="1" cellspacing="0" cellpadding="6" style="border-collapse:collapse;width:100%;margin-top:16px"><thead><tr>${tableHeaders
              .map((h) => `<th style="background:#031024;color:#fff;text-align:left">${h}</th>`)
              .join("")}</tr></thead><tbody>${tableRows
              .map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`)
              .join("")}</tbody></table>`
          : "";
      rendered = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${title}</title></head><body style="font-family:sans-serif;max-width:820px;margin:32px auto;color:#111"><h2>Cox's Bazar City College BNCC Platoon</h2><p style="color:#555">Army Wing · E Company · 15 BNCC Battalion · Karnaphuli Regiment</p><hr/><h1>${title}</h1><p><em>${subtitle}</em></p><p><strong>Serial:</strong> ${serialNo} | <strong>Status:</strong> ${statusBadge} | <strong>Prepared By:</strong> ${caller.displayName}</p>${(paragraphs.length ? paragraphs : ["Prepared via BNCC AI Administrative Report Workflow."]).map((p) => `<p>${p}</p>`).join("")}${rowsHtml}</body></html>`;
    } else {
      const lines = [
        `# ${title}`,
        `_${subtitle}_`,
        "",
        `- **Serial No:** ${serialNo}`,
        `- **Status:** ${requiresApproval ? "DRAFT (Requires Official Approval)" : "APPROVED"}`,
        `- **Prepared By:** ${caller.displayName}`,
        "",
        ...(paragraphs.length ? paragraphs : ["Prepared via BNCC AI Administrative Report Workflow."]),
      ];
      if (tableHeaders.length && tableRows.length) {
        lines.push("", `| ${tableHeaders.join(" | ")} |`, `| ${tableHeaders.map(() => "---").join(" | ")} |`);
        for (const r of tableRows) {
          lines.push(`| ${r.join(" | ")} |`);
        }
      }
      rendered = lines.join("\n");
    }

    ensureDirs();
    fs.writeFileSync(path.join(reportsDir, outName), rendered, "utf8");
    const store = readStore();
    appendAudit(store, caller.uid, caller.role, "REPORT_GENERATED", outName, "allowed", `type=${reportType}, format=${format}`);
    writeStore(store);

    return res.json({
      serial_no: serialNo,
      report_type: reportType,
      format,
      file_name: outName,
      download_url: `/api/v1/ai/reports/download/${outName}`,
      requires_approval: requiresApproval,
      preview_content: rendered,
    });
  });

  app.get("/api/v1/ai/reports/download/:fileName", async (req, res) => {
    const caller = await resolveCaller(req);
    if (!caller.session) return res.status(401).json({ error: "Authentication required" });
    if (!isReportRole(caller.role)) return res.status(403).json({ error: "Staff or Admin permission required" });
    if (await maybeProxyToPython(req, res, caller)) return;

    const safeName = path.basename(String(req.params.fileName || "")).replace(/[^A-Za-z0-9._-]/g, "_");
    const resolved = path.resolve(reportsDir, safeName);
    if (!resolved.startsWith(path.resolve(reportsDir) + path.sep) || !fs.existsSync(resolved)) {
      return res.status(404).json({ error: "Generated report not found" });
    }
    return res.download(resolved, safeName);
  });

  // 7. SYNC & ADMIN AI DASHBOARD
  app.post("/api/v1/ai/sync", async (req, res) => {
    const caller = await resolveCaller(req);
    if (!caller.session) return res.status(401).json({ error: "Authentication required" });
    if (!isAdminWriteRole(caller.role)) return res.status(403).json({ error: "Admin permission required" });
    if (!verifySameOriginMutation(req)) return res.status(403).json({ error: "Cross-origin rejected" });
    if (await maybeProxyToPython(req, res, caller)) return;

    const store = readStore();
    const cms = readServerCmsStore();
    const notices = Array.isArray(cms?.notices) ? cms.notices : [];
    let noticesSynced = 0;

    for (const n of notices.slice(0, 30)) {
      const nid = String(n.id || crypto.randomBytes(4).toString("hex"));
      const body = safeCleanText(n.description || n.content || "", 8000);
      if (!body) continue;
      const itemId = `notice_${nid}`;
      const title = `Notice: ${safeCleanText(n.title || "BNCC Notice", 200)}`;
      const item: BnccAiKnowledgeItem = {
        id: itemId,
        title,
        category: "notices",
        subcategory: safeCleanText(n.category || "general", 60),
        language: detectLanguage(body) === "bn" ? "bn" : "bn-en",
        content: `Date: ${n.date || ""}\n\n${body}`,
        source_type: "verified_record",
        verification_status: "verified",
        min_role_level: 0,
        allowed_roles_csv: "all",
        source_reference: `Portal Notice #${nid}`,
        content_hash: computeContentHash(title, body),
        version: 1,
        is_active: true,
        contradicts_id: null,
        updated_by: caller.uid,
        updated_at: new Date().toISOString(),
      };
      const idx = store.knowledgeItems.findIndex((k) => k.id === itemId);
      if (idx >= 0) store.knowledgeItems[idx] = item;
      else store.knowledgeItems.unshift(item);
      store.chunks = store.chunks.filter((c) => c.knowledge_item_id !== itemId);
      store.chunks.push(...buildChunksForKnowledge(item));
      noticesSynced++;
    }

    const central = readCentralStore()?.records || [];
    const formerCount = central.filter((r: any) => r.isFormerCadet).length;
    const snapId = "central_roster_aggregate_snapshot";
    const snapItem: BnccAiKnowledgeItem = {
      id: snapId,
      title: "Central Cadet Archive Aggregate Statistics",
      category: "central_archive",
      subcategory: "statistics",
      language: "en",
      content: `Central Cadet Archive snapshot synced: Total records=${central.length}, Current Cadets=${central.length - formerCount}, Former Cadets=${formerCount}.`,
      source_type: "verified_record",
      verification_status: "verified",
      min_role_level: 4,
      allowed_roles_csv: "staff,moderator,admin,super_admin",
      source_reference: "Live Central Cadet Database",
      content_hash: computeContentHash("Central Cadet Archive Aggregate Statistics", String(central.length)),
      version: 1,
      is_active: true,
      contradicts_id: null,
      updated_by: caller.uid,
      updated_at: new Date().toISOString(),
    };
    const sIdx = store.knowledgeItems.findIndex((k) => k.id === snapId);
    if (sIdx >= 0) store.knowledgeItems[sIdx] = snapItem;
    else store.knowledgeItems.unshift(snapItem);
    store.chunks = store.chunks.filter((c) => c.knowledge_item_id !== snapId);
    store.chunks.push(...buildChunksForKnowledge(snapItem));

    const now = new Date().toISOString();
    store.syncStates = [
      { target: "portal_notices", pending_changes: 0, last_status: "synced", last_synced_at: now },
      { target: "central_cadets", pending_changes: 0, last_status: "synced", last_synced_at: now },
    ];
    appendAudit(store, caller.uid, caller.role, "DATABASE_SYNC", "portal_and_central", "allowed", `notices_synced=${noticesSynced}, central_total=${central.length}`);
    writeStore(store);

    return res.json({
      notices_synced: noticesSynced,
      central_summary_synced: true,
      central_total: central.length,
      errors: [],
    });
  });

  app.get("/api/v1/ai/dashboard", async (req, res) => {
    const caller = await resolveCaller(req);
    if (!caller.session) return res.status(401).json({ error: "Authentication required" });
    if (!isAdminWriteRole(caller.role) && caller.role !== "moderator") {
      return res.status(403).json({ error: "Admin or Moderator permission required" });
    }
    if (await maybeProxyToPython(req, res, caller)) return;

    const store = readStore();
    return res.json({
      viewer: { uid: caller.uid, role: caller.role, name: caller.displayName },
      system_status: collectStatusPayload(store),
      recent_conversations: store.conversations.slice(-20).reverse(),
      failed_queries: store.conversations
        .filter((c) => ["failed", "no_data", "blocked_injection"].includes(c.status))
        .slice(-15)
        .reverse(),
      audit_logs: store.auditLogs.slice(0, 30),
      pending_tasks: store.adminTasks.filter((t) => t.status === "pending_confirmation"),
      sync_states: store.syncStates,
      recent_documents: store.documents.filter((d) => d.is_active).slice(0, 15),
      flagged_knowledge: store.knowledgeItems
        .filter((k) => k.is_active && (k.verification_status === "outdated" || k.verification_status === "unverified"))
        .map((k) => ({
          id: k.id,
          title: k.title,
          verification_status: k.verification_status,
          contradicts_id: k.contradicts_id || null,
        })),
    });
  });
}
