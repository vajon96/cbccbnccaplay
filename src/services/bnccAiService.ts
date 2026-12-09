import { apiFetch } from "../lib/api";
import { getServerAuthHeaders } from "../lib/auth";

export interface BnccAiStatus {
  service: string;
  version: string;
  runtime_engine?: string;
  online_ai_available: boolean;
  offline_ai_ready: boolean;
  ollama_reachable: boolean;
  installed_local_models: string[];
  active_local_model: string | null;
  active_mode: string;
  offline_only_mode: boolean;
  local_knowledge_available: boolean;
  database_connected: boolean;
  website_connected: boolean;
  synchronization_pending: boolean;
  pending_sync_targets: number;
  embedding_backend: string;
  vector_store_backend: string;
  counts: {
    knowledge_items: number;
    verified_items: number;
    outdated_items: number;
    unverified_items: number;
    indexed_documents: number;
    chunks: number;
    conversations: number;
    failed_or_unanswered_queries: number;
  };
  local_status_detail: string;
}

export interface BnccAiCitation {
  source_title: string;
  source_type: string;
  verification_status: string;
  score: number;
}

export interface BnccAiChatResponse {
  session_id: string;
  role: string;
  answer: string;
  language: string;
  model_used: string;
  provider: string;
  citations: BnccAiCitation[];
  status: string;
}

export interface BnccAiKnowledgeItem {
  id: string;
  title: string;
  category: string;
  subcategory: string;
  language: string;
  content: string;
  source_type: "verified_record" | "uploaded_document" | "general_knowledge";
  verification_status: "verified" | "unverified" | "outdated" | "archived";
  allowed_roles_csv: string;
  source_reference: string;
  version: number;
  contradicts_id?: string | null;
  updated_by: string;
  updated_at?: string;
}

export interface BnccAiModuleSpec {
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

export interface BnccAiDashboardData {
  viewer: { uid: string; role: string; name: string };
  system_status: BnccAiStatus;
  recent_conversations: Array<{
    id: string;
    session_id: string;
    user_role: string;
    role: string;
    message: string;
    model_used: string;
    status: string;
    created_at: string;
  }>;
  failed_queries: Array<{
    id: string;
    user_role: string;
    message: string;
    status: string;
    created_at: string;
  }>;
  audit_logs: Array<{
    id: string;
    actor_uid: string;
    actor_role: string;
    action: string;
    resource: string;
    outcome: string;
    details: string;
    created_at: string;
  }>;
  pending_tasks: Array<{
    id: string;
    task_type: string;
    requested_by_uid: string;
    preview_summary: string;
    created_at: string;
  }>;
  sync_states: Array<{
    target: string;
    pending_changes: number;
    last_status: string;
    last_synced_at: string;
  }>;
  recent_documents: Array<{
    id: string;
    title: string;
    file_name?: string;
    version: number;
    chunk_count?: number;
    chunks?: number;
  }>;
  flagged_knowledge: Array<{
    id: string;
    title: string;
    verification_status: string;
    contradicts_id?: string | null;
  }>;
}

async function parseJsonOrThrow<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as any)?.error || (data as any)?.detail || `Request failed (${res.status})`);
  }
  return data as T;
}

export async function fetchBnccAiStatus(): Promise<BnccAiStatus> {
  const res = await apiFetch("/api/v1/ai/status", { credentials: "include" });
  return parseJsonOrThrow<BnccAiStatus>(res);
}

export async function sendBnccAiChat(
  message: string,
  sessionId?: string,
  preferLocal = false
): Promise<BnccAiChatResponse> {
  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const res = await apiFetch("/api/v1/ai/chat", {
    method: "POST",
    headers,
    credentials: "include",
    body: JSON.stringify({ message, session_id: sessionId, prefer_local: preferLocal }),
  });
  return parseJsonOrThrow<BnccAiChatResponse>(res);
}

export async function fetchBnccAiModules(): Promise<{
  caller_role: string;
  total_modules: number;
  modules: BnccAiModuleSpec[];
}> {
  const headers = await getServerAuthHeaders();
  const res = await apiFetch("/api/v1/ai/modules", { headers, credentials: "include" });
  return parseJsonOrThrow(res);
}

export async function fetchBnccAiDashboard(): Promise<BnccAiDashboardData> {
  const headers = await getServerAuthHeaders();
  const res = await apiFetch("/api/v1/ai/dashboard", { headers, credentials: "include" });
  return parseJsonOrThrow<BnccAiDashboardData>(res);
}

export async function fetchBnccAiKnowledge(category?: string): Promise<{
  count: number;
  items: BnccAiKnowledgeItem[];
}> {
  const headers = await getServerAuthHeaders();
  const qs = category ? `?category=${encodeURIComponent(category)}` : "";
  const res = await apiFetch(`/api/v1/ai/knowledge${qs}`, { headers, credentials: "include" });
  return parseJsonOrThrow(res);
}

export async function upsertBnccAiKnowledge(payload: {
  id?: string;
  title: string;
  category: string;
  content: string;
  source_type: "verified_record" | "uploaded_document" | "general_knowledge";
  verification_status: "verified" | "unverified" | "outdated";
  allowed_roles_csv: string;
  source_reference: string;
}) {
  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const res = await apiFetch("/api/v1/ai/knowledge", {
    method: "POST",
    headers,
    credentials: "include",
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow<{ status: string; id: string; version: number; chunks_indexed: number }>(res);
}

export async function updateBnccAiKnowledgeStatus(
  itemId: string,
  verification_status: "verified" | "unverified" | "outdated" | "archived"
) {
  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const res = await apiFetch(`/api/v1/ai/knowledge/${encodeURIComponent(itemId)}`, {
    method: "PATCH",
    headers,
    credentials: "include",
    body: JSON.stringify({ verification_status }),
  });
  return parseJsonOrThrow(res);
}

export async function searchBnccAiKnowledge(query: string, top_k = 6) {
  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const res = await apiFetch("/api/v1/ai/search", {
    method: "POST",
    headers,
    credentials: "include",
    body: JSON.stringify({ query, top_k }),
  });
  return parseJsonOrThrow<{ query: string; role: string; results: Array<any> }>(res);
}

export async function uploadBnccAiDocument(payload: {
  filename: string;
  textContent?: string;
  contentBase64?: string;
  title: string;
  category: string;
  allowed_roles_csv: string;
  verification_status: "verified" | "unverified" | "outdated";
}) {
  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const res = await apiFetch("/api/v1/ai/documents/upload", {
    method: "POST",
    headers,
    credentials: "include",
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow<{
    status: string;
    document_id: string;
    title: string;
    version: number;
    chunks_indexed: number;
  }>(res);
}

export async function runBnccAiAdminTask(payload: {
  task_type: string;
  params?: Record<string, any>;
  confirm_execution?: boolean;
  task_request_id?: string;
}) {
  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const res = await apiFetch("/api/v1/ai/admin/tasks", {
    method: "POST",
    headers,
    credentials: "include",
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow<{
    status: string;
    requires_confirmation: boolean;
    task_request_id?: string;
    preview_summary?: string;
    task_type: string;
    result?: Record<string, any>;
  }>(res);
}

export async function generateBnccAiReport(payload: {
  report_type: string;
  format: "markdown" | "csv" | "html";
  title: string;
  subtitle?: string;
  paragraphs?: string[];
  table_headers?: string[];
  table_rows?: string[][];
  mark_approved?: boolean;
}) {
  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const res = await apiFetch("/api/v1/ai/reports/generate", {
    method: "POST",
    headers,
    credentials: "include",
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow<{
    serial_no: string;
    report_type: string;
    format: string;
    file_name: string;
    download_url: string;
    requires_approval: boolean;
    preview_content?: string;
  }>(res);
}

export async function syncBnccAiDatabase() {
  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const res = await apiFetch("/api/v1/ai/sync", {
    method: "POST",
    headers,
    credentials: "include",
  });
  return parseJsonOrThrow<{
    notices_synced: number;
    central_summary_synced: boolean;
    central_total: number;
  }>(res);
}

export async function backupBnccAiKnowledge() {
  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const res = await apiFetch("/api/v1/ai/knowledge/backup", {
    method: "POST",
    headers,
    credentials: "include",
  });
  return parseJsonOrThrow<{ file_name: string; count: number }>(res);
}
