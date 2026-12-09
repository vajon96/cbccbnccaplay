import { useCallback, useEffect, useState } from "react";
import {
  Bot,
  RefreshCw,
  Database,
  FileText,
  Shield,
  CheckCircle,
  AlertTriangle,
  Send,
  Plus,
  Download,
  Upload,
  Search,
  Layers,
  History,
  Loader2,
  Archive,
} from "lucide-react";
import {
  backupBnccAiKnowledge,
  fetchBnccAiDashboard,
  fetchBnccAiKnowledge,
  fetchBnccAiModules,
  generateBnccAiReport,
  runBnccAiAdminTask,
  searchBnccAiKnowledge,
  sendBnccAiChat,
  syncBnccAiDatabase,
  updateBnccAiKnowledgeStatus,
  uploadBnccAiDocument,
  upsertBnccAiKnowledge,
  type BnccAiDashboardData,
  type BnccAiKnowledgeItem,
  type BnccAiModuleSpec,
} from "../../services/bnccAiService";

type AiTab = "overview" | "assistant" | "knowledge" | "modules" | "audit";

const ROLE_ACCESS_MATRIX = [
  { role: "super_admin", level: 7, scope: "Full authority, backups, overrides & confirmation tasks" },
  { role: "admin", level: 6, scope: "Knowledge CRUD, document upload, tasks, dashboard & sync" },
  { role: "moderator", level: 5, scope: "Cadet archive search, draft reports & audit inspection" },
  { role: "staff", level: 4, scope: "Assigned exam/QR/attendance workspaces & draft reports" },
  { role: "cadet", level: 3, scope: "Own linked profile, training, attendance & platoon notices" },
  { role: "ex_cadet", level: 2, scope: "Own alumni record, rank history & public BNCC archive" },
  { role: "applicant", level: 1, scope: "Public circulars, /enroll criteria & own application guidance" },
  { role: "public_visitor", level: 0, scope: "Verified public BNCC knowledge & published notices only" },
];

export function BnccAiWorkspace({
  onNotify,
}: {
  onNotify?: (type: "success" | "error", msg: string) => void;
}) {
  const [tab, setTab] = useState<AiTab>("overview");
  const [loading, setLoading] = useState(true);
  const [dashboard, setDashboard] = useState<BnccAiDashboardData | null>(null);
  const [knowledgeItems, setKnowledgeItems] = useState<BnccAiKnowledgeItem[]>([]);
  const [modules, setModules] = useState<BnccAiModuleSpec[]>([]);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  // Interactive AI Chat + Confirmation-Gated Tasks
  const [chatInput, setChatInput] = useState("");
  const [chatReplies, setChatReplies] = useState<Array<{ q: string; a: string; model: string }>>([]);
  const [selectedTask, setSelectedTask] = useState("find_incomplete_records");
  const [taskQuery, setTaskQuery] = useState("");
  const [noticeTitle, setNoticeTitle] = useState("");
  const [noticeContent, setNoticeContent] = useState("");
  const [pendingTaskPreview, setPendingTaskPreview] = useState<{
    task_request_id: string;
    task_type: string;
    preview_summary: string;
  } | null>(null);
  const [taskResultJson, setTaskResultJson] = useState<string>("");

  // Official Report Draft Generator
  const [reportType, setReportType] = useState("notice");
  const [reportFormat, setReportFormat] = useState<"markdown" | "csv" | "html">("markdown");
  const [reportTitle, setReportTitle] = useState("");
  const [reportBody, setReportBody] = useState("");
  const [generatedReport, setGeneratedReport] = useState<{
    serial_no: string;
    file_name: string;
    requires_approval: boolean;
    preview_content?: string;
  } | null>(null);

  // Knowledge Add + Document Upload + Search
  const [newTitle, setNewTitle] = useState("");
  const [newCategory, setNewCategory] = useState("cbcc_platoon");
  const [newContent, setNewContent] = useState("");
  const [newRoles, setNewRoles] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<Array<any>>([]);
  const [uploadFilename, setUploadFilename] = useState("platoon_circular.txt");
  const [uploadTitle, setUploadTitle] = useState("");
  const [uploadText, setUploadText] = useState("");

  const notify = useCallback(
    (type: "success" | "error", msg: string) => {
      if (onNotify) onNotify(type, msg);
    },
    [onNotify]
  );

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [dash, know, mods] = await Promise.all([
        fetchBnccAiDashboard(),
        fetchBnccAiKnowledge(),
        fetchBnccAiModules(),
      ]);
      setDashboard(dash);
      setKnowledgeItems(know.items);
      setModules(mods.modules);
    } catch (err: any) {
      notify("error", err?.message || "Failed to load BNCC AI Control Center");
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleSync = async () => {
    setBusyAction("sync");
    try {
      const res = await syncBnccAiDatabase();
      notify("success", `Synced ${res.notices_synced} notices & ${res.central_total} central records.`);
      await loadAll();
    } catch (err: any) {
      notify("error", err?.message || "Sync failed");
    } finally {
      setBusyAction(null);
    }
  };

  const handleBackup = async () => {
    setBusyAction("backup");
    try {
      const res = await backupBnccAiKnowledge();
      notify("success", `Knowledge backup saved: ${res.file_name} (${res.count} items)`);
      await loadAll();
    } catch (err: any) {
      notify("error", err?.message || "Backup failed");
    } finally {
      setBusyAction(null);
    }
  };

  const handleAdminChat = async () => {
    if (!chatInput.trim()) return;
    const q = chatInput.trim();
    setChatInput("");
    setBusyAction("chat");
    try {
      const res = await sendBnccAiChat(q, "admin_console");
      setChatReplies((prev) => [{ q, a: res.answer, model: res.model_used }, ...prev]);
      await loadAll();
    } catch (err: any) {
      notify("error", err?.message || "AI query failed");
    } finally {
      setBusyAction(null);
    }
  };

  const handleRunTask = async (confirm = false) => {
    setBusyAction("task");
    try {
      const isWriteTask = ["prepare_official_notice", "publish_notice", "update_knowledge_record"].includes(
        selectedTask
      );
      const res = await runBnccAiAdminTask({
        task_type: selectedTask,
        params: isWriteTask
          ? { title: noticeTitle, content: noticeContent, category: "notices" }
          : { query: taskQuery },
        confirm_execution: confirm,
        task_request_id: confirm ? pendingTaskPreview?.task_request_id : undefined,
      });

      if (res.requires_confirmation && res.task_request_id) {
        setPendingTaskPreview({
          task_request_id: res.task_request_id,
          task_type: res.task_type,
          preview_summary: res.preview_summary || "Administrator confirmation required.",
        });
        notify("success", "Action queued for administrator confirmation.");
      } else {
        setPendingTaskPreview(null);
        setTaskResultJson(JSON.stringify(res.result || res, null, 2));
        notify("success", `Task '${res.task_type}' completed.`);
        await loadAll();
      }
    } catch (err: any) {
      notify("error", err?.message || "Task execution failed");
    } finally {
      setBusyAction(null);
    }
  };

  const handleGenerateReport = async () => {
    if (!reportTitle.trim()) return;
    setBusyAction("report");
    try {
      const res = await generateBnccAiReport({
        report_type: reportType,
        format: reportFormat,
        title: reportTitle.trim(),
        paragraphs: reportBody
          .split(/\n{2,}/)
          .map((s) => s.trim())
          .filter(Boolean),
      });
      setGeneratedReport(res);
      notify("success", `Generated ${res.file_name} (Serial: ${res.serial_no})`);
      await loadAll();
    } catch (err: any) {
      notify("error", err?.message || "Report generation failed");
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadGenerated = () => {
    if (!generatedReport?.preview_content) return;
    const blob = new Blob([generatedReport.preview_content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = generatedReport.file_name;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleAddKnowledge = async () => {
    if (!newTitle.trim() || !newContent.trim()) return;
    setBusyAction("add_knowledge");
    try {
      const res = await upsertBnccAiKnowledge({
        title: newTitle.trim(),
        category: newCategory,
        content: newContent.trim(),
        source_type: "verified_record",
        verification_status: "verified",
        allowed_roles_csv: newRoles,
        source_reference: "Admin Manual Entry",
      });
      setNewTitle("");
      setNewContent("");
      notify("success", `Knowledge ${res.status} (${res.chunks_indexed} chunks indexed)`);
      await loadAll();
    } catch (err: any) {
      notify("error", err?.message || "Failed to save knowledge item");
    } finally {
      setBusyAction(null);
    }
  };

  const handleUploadDoc = async () => {
    if (!uploadText.trim()) return;
    setBusyAction("upload_doc");
    try {
      const res = await uploadBnccAiDocument({
        filename: uploadFilename.trim() || "document.txt",
        title: uploadTitle.trim() || uploadFilename.trim(),
        textContent: uploadText.trim(),
        category: "official_document",
        allowed_roles_csv: "admin,super_admin,staff",
        verification_status: "verified",
      });
      setUploadTitle("");
      setUploadText("");
      notify("success", `Document ${res.status}: v${res.version} (${res.chunks_indexed} chunks)`);
      await loadAll();
    } catch (err: any) {
      notify("error", err?.message || "Document ingestion failed");
    } finally {
      setBusyAction(null);
    }
  };

  const handleSearch = async () => {
    if (!searchQuery.trim()) return;
    setBusyAction("search");
    try {
      const res = await searchBnccAiKnowledge(searchQuery.trim(), 6);
      setSearchResults(res.results);
    } catch (err: any) {
      notify("error", err?.message || "Search failed");
    } finally {
      setBusyAction(null);
    }
  };

  const st = dashboard?.system_status;

  if (loading && !dashboard) {
    return (
      <div className="bg-[#061830] border border-white/10 rounded-2xl p-10 flex items-center justify-center gap-3 text-slate-300 text-sm">
        <Loader2 size={18} className="animate-spin text-[#C5A059]" />
        Loading BNCC AI Control Center...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Sub-navigation + Actions */}
      <div className="bg-[#061830] border border-white/10 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              ["overview", "Status & Overview", Bot],
              ["assistant", "AI Console & Reports", FileText],
              ["knowledge", "Knowledge & Docs", Database],
              ["modules", "25 Modules & RBAC", Layers],
              ["audit", "Logs & Sync", History],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 transition-colors cursor-pointer ${
                tab === id
                  ? "bg-[#C5A059] text-[#002147] font-bold"
                  : "bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white"
              }`}
            >
              <Icon size={14} />
              {label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => void handleSync()}
            className="px-3 py-2 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/30 text-emerald-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            {busyAction === "sync" ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
            Sync Portal Data
          </button>
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => void handleBackup()}
            className="px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Archive size={13} /> Backup KB
          </button>
        </div>
      </div>

      {/* TAB 1: HONEST READINESS STATUS & OVERVIEW */}
      {tab === "overview" && st && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-[#061830] border border-white/10 rounded-2xl p-4 space-y-1">
              <p className="text-[11px] uppercase tracking-wider text-slate-400">Online AI Engine</p>
              <p className="text-base font-bold text-white flex items-center gap-2">
                {st.online_ai_available ? (
                  <CheckCircle size={16} className="text-emerald-400" />
                ) : (
                  <AlertTriangle size={16} className="text-amber-400" />
                )}
                {st.online_ai_available ? "Connected (Gemini)" : "Not Configured"}
              </p>
            </div>
            <div className="bg-[#061830] border border-white/10 rounded-2xl p-4 space-y-1">
              <p className="text-[11px] uppercase tracking-wider text-slate-400">Offline Local LLM (Ollama)</p>
              <p className="text-base font-bold text-white flex items-center gap-2">
                {st.offline_ai_ready ? (
                  <CheckCircle size={16} className="text-emerald-400" />
                ) : (
                  <AlertTriangle size={16} className="text-amber-400" />
                )}
                {st.offline_ai_ready ? `Ready (${st.active_local_model})` : "Not Loaded"}
              </p>
            </div>
            <div className="bg-[#061830] border border-white/10 rounded-2xl p-4 space-y-1">
              <p className="text-[11px] uppercase tracking-wider text-slate-400">Local RAG Knowledge</p>
              <p className="text-base font-bold text-white tabular-nums">
                {st.counts.knowledge_items} Records · {st.counts.chunks} Chunks
              </p>
            </div>
            <div className="bg-[#061830] border border-white/10 rounded-2xl p-4 space-y-1">
              <p className="text-[11px] uppercase tracking-wider text-slate-400">Indexed Documents & Logs</p>
              <p className="text-base font-bold text-white tabular-nums">
                {st.counts.indexed_documents} Docs · {st.counts.conversations} Turns
              </p>
            </div>
          </div>

          <div className="bg-[#061830] border border-white/10 rounded-2xl p-5 space-y-3">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Shield size={15} className="text-[#C5A059]" /> System Operational Readiness & Guardrails
            </h3>
            <p className="text-xs text-slate-300 leading-relaxed">{st.local_status_detail}</p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 text-xs">
              <div className="bg-[#020B18] border border-white/10 rounded-xl p-3">
                <span className="text-slate-400 block">Active Mode</span>
                <span className="text-white font-mono">{st.active_mode}</span>
              </div>
              <div className="bg-[#020B18] border border-white/10 rounded-xl p-3">
                <span className="text-slate-400 block">Verified Items</span>
                <span className="text-emerald-300 font-bold tabular-nums">{st.counts.verified_items}</span>
              </div>
              <div className="bg-[#020B18] border border-white/10 rounded-xl p-3">
                <span className="text-slate-400 block">Outdated / Unverified</span>
                <span className="text-amber-300 font-bold tabular-nums">
                  {st.counts.outdated_items + st.counts.unverified_items}
                </span>
              </div>
              <div className="bg-[#020B18] border border-white/10 rounded-xl p-3">
                <span className="text-slate-400 block">Pending Sync Targets</span>
                <span className="text-white font-bold tabular-nums">{st.pending_sync_targets}</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: AI ASSISTANT, ADMIN TASKS & REPORT GENERATOR */}
      {tab === "assistant" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Interactive Admin AI Console */}
          <div className="bg-[#061830] border border-white/10 rounded-2xl p-5 space-y-4">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Bot size={15} className="text-[#C5A059]" /> Bilingual Admin AI Console
            </h3>
            <div className="flex gap-2">
              <input
                type="text"
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && void handleAdminChat()}
                placeholder="Ask BNCC AI (বাংলা বা ইংরেজিতে প্রশ্ন করুন)..."
                className="flex-1 bg-[#020B18] border border-white/15 rounded-xl px-3.5 py-2.5 text-xs text-white focus:outline-none focus:border-[#C5A059]"
              />
              <button
                type="button"
                disabled={busyAction !== null || !chatInput.trim()}
                onClick={() => void handleAdminChat()}
                className="px-4 py-2.5 bg-[#C5A059] text-[#002147] rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Send size={14} /> Ask
              </button>
            </div>
            <div className="space-y-3 max-h-[300px] overflow-y-auto">
              {chatReplies.length === 0 ? (
                <p className="text-xs text-slate-400">
                  Run a query above to test grounded RAG retrieval across verified BNCC records.
                </p>
              ) : (
                chatReplies.map((r, idx) => (
                  <div key={idx} className="bg-[#020B18] border border-white/10 rounded-xl p-3 space-y-1.5">
                    <p className="text-xs font-semibold text-[#C5A059]">{r.q}</p>
                    <p className="text-xs text-slate-200 whitespace-pre-wrap">{r.a}</p>
                    <p className="text-[10px] text-slate-500 font-mono">Engine: {r.model}</p>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Confirmation-Gated Admin Tasks */}
          <div className="bg-[#061830] border border-white/10 rounded-2xl p-5 space-y-4">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Shield size={15} className="text-[#C5A059]" /> Authorized AI Operations (Confirmation-Gated)
            </h3>
            <select
              value={selectedTask}
              onChange={(e) => {
                setSelectedTask(e.target.value);
                setPendingTaskPreview(null);
              }}
              className="w-full bg-[#020B18] border border-white/15 rounded-xl px-3.5 py-2.5 text-xs text-white"
            >
              <option value="find_incomplete_records">Audit Incomplete Central Cadet Records (Read-Only)</option>
              <option value="find_duplicate_cadet_numbers">Detect Duplicate Cadet Numbers (Read-Only)</option>
              <option value="search_cadets">Search Central Cadet Roster (Read-Only)</option>
              <option value="analyze_attendance">Analyze Attendance Summary (Read-Only)</option>
              <option value="explain_database_structure">Explain Portal Database Structure (Read-Only)</option>
              <option value="prepare_official_notice">Publish Official Notice to Knowledge Base (Requires Confirmation)</option>
              <option value="update_knowledge_record">Save Verified Knowledge Record (Requires Confirmation)</option>
            </select>

            {selectedTask === "search_cadets" && (
              <input
                type="text"
                value={taskQuery}
                onChange={(e) => setTaskQuery(e.target.value)}
                placeholder="Cadet name or Cadet Number..."
                className="w-full bg-[#020B18] border border-white/15 rounded-xl px-3.5 py-2 text-xs text-white"
              />
            )}

            {["prepare_official_notice", "update_knowledge_record"].includes(selectedTask) && (
              <div className="space-y-2">
                <input
                  type="text"
                  value={noticeTitle}
                  onChange={(e) => setNoticeTitle(e.target.value)}
                  placeholder="Notice or record title..."
                  className="w-full bg-[#020B18] border border-white/15 rounded-xl px-3.5 py-2 text-xs text-white"
                />
                <textarea
                  rows={3}
                  value={noticeContent}
                  onChange={(e) => setNoticeContent(e.target.value)}
                  placeholder="Official Bengali or English notice text..."
                  className="w-full bg-[#020B18] border border-white/15 rounded-xl px-3.5 py-2 text-xs text-white"
                />
              </div>
            )}

            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void handleRunTask(false)}
              className="px-4 py-2 bg-[#C5A059] text-[#002147] rounded-xl text-xs font-bold cursor-pointer disabled:opacity-50"
            >
              Execute / Preview Task
            </button>

            {pendingTaskPreview && (
              <div className="bg-amber-500/10 border border-amber-500/30 rounded-xl p-3 space-y-2">
                <p className="text-xs text-amber-200">{pendingTaskPreview.preview_summary}</p>
                <button
                  type="button"
                  onClick={() => void handleRunTask(true)}
                  className="px-3.5 py-1.5 bg-emerald-600 text-white rounded-lg text-xs font-bold cursor-pointer"
                >
                  Confirm &amp; Execute Write Task
                </button>
              </div>
            )}

            {taskResultJson && (
              <pre className="bg-[#020B18] border border-white/10 rounded-xl p-3 text-[11px] text-slate-300 overflow-x-auto max-h-48">
                {taskResultJson}
              </pre>
            )}
          </div>

          {/* Official Report & Draft Generator */}
          <div className="lg:col-span-2 bg-[#061830] border border-white/10 rounded-2xl p-5 space-y-4">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <FileText size={15} className="text-[#C5A059]" /> Official Document &amp; Report Draft Generator
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <select
                value={reportType}
                onChange={(e) => setReportType(e.target.value)}
                className="bg-[#020B18] border border-white/15 rounded-xl px-3 py-2 text-xs text-white"
              >
                <option value="notice">Official BNCC Notice</option>
                <option value="attendance_report">Parade Attendance Report</option>
                <option value="training_report">Training &amp; Camp Report</option>
                <option value="event_report">National Event Report</option>
                <option value="recruitment_report">Recruitment Summary</option>
                <option value="certificate_draft">Certificate Draft</option>
                <option value="cadet_list">Cadet Roster Sheet</option>
              </select>
              <select
                value={reportFormat}
                onChange={(e) => setReportFormat(e.target.value as any)}
                className="bg-[#020B18] border border-white/15 rounded-xl px-3 py-2 text-xs text-white"
              >
                <option value="markdown">Markdown (.md)</option>
                <option value="html">Printable HTML (.html)</option>
                <option value="csv">Spreadsheet CSV (.csv)</option>
              </select>
              <input
                type="text"
                value={reportTitle}
                onChange={(e) => setReportTitle(e.target.value)}
                placeholder="Document title (Bengali or English)..."
                className="bg-[#020B18] border border-white/15 rounded-xl px-3 py-2 text-xs text-white"
              />
            </div>
            <textarea
              rows={3}
              value={reportBody}
              onChange={(e) => setReportBody(e.target.value)}
              placeholder="Report paragraphs (separate paragraphs with blank line)..."
              className="w-full bg-[#020B18] border border-white/15 rounded-xl px-3.5 py-2.5 text-xs text-white"
            />
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={busyAction !== null || !reportTitle.trim()}
                onClick={() => void handleGenerateReport()}
                className="px-4 py-2 bg-[#C5A059] text-[#002147] rounded-xl text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                Generate Draft Report
              </button>
              {generatedReport && (
                <button
                  type="button"
                  onClick={handleDownloadGenerated}
                  className="px-4 py-2 bg-emerald-600/20 border border-emerald-500/30 text-emerald-300 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <Download size={14} /> Download {generatedReport.file_name}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: KNOWLEDGE CENTER & DOCUMENT INDEXING */}
      {tab === "knowledge" && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Add Verified Knowledge */}
            <div className="bg-[#061830] border border-white/10 rounded-2xl p-5 space-y-3">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Plus size={15} className="text-[#C5A059]" /> Add Verified BNCC Knowledge
              </h3>
              <input
                type="text"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="Knowledge Title..."
                className="w-full bg-[#020B18] border border-white/15 rounded-xl px-3 py-2 text-xs text-white"
              />
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value)}
                  className="bg-[#020B18] border border-white/15 rounded-xl px-3 py-2 text-xs text-white"
                >
                  <option value="cbcc_platoon">CBCC Platoon</option>
                  <option value="bncc_organization">BNCC Organization</option>
                  <option value="recruitment">Recruitment &amp; /enroll</option>
                  <option value="training_attendance">Training &amp; Attendance</option>
                  <option value="certificates_verification">Certificates &amp; ID</option>
                  <option value="notices">Official Notices</option>
                </select>
                <select
                  value={newRoles}
                  onChange={(e) => setNewRoles(e.target.value)}
                  className="bg-[#020B18] border border-white/15 rounded-xl px-3 py-2 text-xs text-white"
                >
                  <option value="all">Public &amp; All Roles</option>
                  <option value="cadet,ex_cadet,staff,admin">Cadets &amp; Staff Only</option>
                  <option value="staff,moderator,admin,super_admin">Admin &amp; Staff Only</option>
                </select>
              </div>
              <textarea
                rows={4}
                value={newContent}
                onChange={(e) => setNewContent(e.target.value)}
                placeholder="Verified factual details in Bengali or English..."
                className="w-full bg-[#020B18] border border-white/15 rounded-xl px-3 py-2 text-xs text-white"
              />
              <button
                type="button"
                disabled={busyAction !== null || !newTitle.trim() || !newContent.trim()}
                onClick={() => void handleAddKnowledge()}
                className="px-4 py-2 bg-[#C5A059] text-[#002147] rounded-xl text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                Save &amp; Index Knowledge
              </button>
            </div>

            {/* Document Ingestion & Search */}
            <div className="bg-[#061830] border border-white/10 rounded-2xl p-5 space-y-3">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Upload size={15} className="text-[#C5A059]" /> Ingest Document into RAG Index
              </h3>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={uploadTitle}
                  onChange={(e) => setUploadTitle(e.target.value)}
                  placeholder="Document Title..."
                  className="bg-[#020B18] border border-white/15 rounded-xl px-3 py-2 text-xs text-white"
                />
                <input
                  type="text"
                  value={uploadFilename}
                  onChange={(e) => setUploadFilename(e.target.value)}
                  placeholder="filename.txt / .md / .csv"
                  className="bg-[#020B18] border border-white/15 rounded-xl px-3 py-2 text-xs text-white"
                />
              </div>
              <textarea
                rows={4}
                value={uploadText}
                onChange={(e) => setUploadText(e.target.value)}
                placeholder="Paste document text or Markdown/CSV content (prompt-injection directives are automatically neutralized)..."
                className="w-full bg-[#020B18] border border-white/15 rounded-xl px-3 py-2 text-xs text-white"
              />
              <button
                type="button"
                disabled={busyAction !== null || !uploadText.trim()}
                onClick={() => void handleUploadDoc()}
                className="px-4 py-2 bg-[#C5A059] text-[#002147] rounded-xl text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                Ingest &amp; Chunk Document
              </button>
            </div>
          </div>

          {/* Semantic Search & Knowledge List */}
          <div className="bg-[#061830] border border-white/10 rounded-2xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Search size={15} className="text-[#C5A059]" /> Knowledge &amp; Document Search ({knowledgeItems.length})
              </h3>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && void handleSearch()}
                  placeholder="Search RAG chunks..."
                  className="bg-[#020B18] border border-white/15 rounded-xl px-3 py-1.5 text-xs text-white"
                />
                <button
                  type="button"
                  onClick={() => void handleSearch()}
                  className="px-3 py-1.5 bg-white/10 text-white rounded-xl text-xs font-semibold cursor-pointer"
                >
                  Search
                </button>
              </div>
            </div>

            {searchResults.length > 0 && (
              <div className="space-y-2 border-b border-white/10 pb-4">
                {searchResults.map((r, i) => (
                  <div key={i} className="bg-[#020B18] border border-[#C5A059]/30 rounded-xl p-3 text-xs">
                    <div className="flex justify-between text-[#C5A059] font-semibold">
                      <span>{r.source_title}</span>
                      <span className="font-mono tabular-nums">score: {r.score}</span>
                    </div>
                    <p className="text-slate-300 mt-1">{r.text}</p>
                  </div>
                ))}
              </div>
            )}

            <div className="space-y-2 max-h-[380px] overflow-y-auto">
              {knowledgeItems.map((item) => (
                <div
                  key={item.id}
                  className="bg-[#020B18] border border-white/10 rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="text-xs font-bold text-white">{item.title}</p>
                    <p className="text-[11px] text-slate-400 line-clamp-2">{item.content}</p>
                    <p className="text-[10px] font-mono text-slate-500">
                      {item.category} · {item.source_type} · status: {item.verification_status} · roles: {item.allowed_roles_csv}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {item.verification_status !== "outdated" && (
                      <button
                        type="button"
                        onClick={() =>
                          void updateBnccAiKnowledgeStatus(item.id, "outdated").then(() => loadAll())
                        }
                        className="px-2.5 py-1 bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 rounded-lg text-[11px] cursor-pointer"
                      >
                        Mark Outdated
                      </button>
                    )}
                    {item.verification_status !== "verified" && (
                      <button
                        type="button"
                        onClick={() =>
                          void updateBnccAiKnowledgeStatus(item.id, "verified").then(() => loadAll())
                        }
                        className="px-2.5 py-1 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 rounded-lg text-[11px] cursor-pointer"
                      >
                        Verify
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: 25 WEBSITE MODULES & 8-ROLE PERMISSIONS MATRIX */}
      {tab === "modules" && (
        <div className="space-y-6">
          <div className="bg-[#061830] border border-white/10 rounded-2xl p-5 space-y-3">
            <h3 className="text-sm font-bold text-white">8-Role Backend RBAC Permission Matrix</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
              {ROLE_ACCESS_MATRIX.map((r) => (
                <div key={r.role} className="bg-[#020B18] border border-white/10 rounded-xl p-3 space-y-1">
                  <div className="flex items-center justify-between text-xs font-bold text-[#C5A059] font-mono">
                    <span>{r.role}</span>
                    <span className="tabular-nums">L{r.level}</span>
                  </div>
                  <p className="text-[11px] text-slate-300">{r.scope}</p>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-[#061830] border border-white/10 rounded-2xl p-5 space-y-3">
            <h3 className="text-sm font-bold text-white">
              Registered Website Architecture ({modules.length} / 25 Modules)
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-white/10 text-slate-400">
                    <th className="py-2 pr-3">#</th>
                    <th className="py-2 pr-3">Module</th>
                    <th className="py-2 pr-3">Purpose</th>
                    <th className="py-2 pr-3">Roles</th>
                    <th className="py-2">Endpoints</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5 text-slate-300">
                  {modules.map((m) => (
                    <tr key={m.id}>
                      <td className="py-2.5 pr-3 font-mono tabular-nums text-[#C5A059]">{m.number}</td>
                      <td className="py-2.5 pr-3 font-semibold text-white whitespace-nowrap">{m.name}</td>
                      <td className="py-2.5 pr-3 text-[11px]">{m.purpose}</td>
                      <td className="py-2.5 pr-3 font-mono text-[11px] text-slate-400">
                        {m.required_permissions.join(", ")}
                      </td>
                      <td className="py-2.5 font-mono text-[10px] text-emerald-300">
                        {m.api_endpoints.join(" · ")}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: AUDIT LOGS, CONVERSATIONS & SYNC STATE */}
      {tab === "audit" && dashboard && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-[#061830] border border-white/10 rounded-2xl p-5 space-y-3">
            <h3 className="text-sm font-bold text-white">Recent BNCC AI Audit Logs</h3>
            <div className="space-y-2 max-h-[340px] overflow-y-auto">
              {dashboard.audit_logs.map((a) => (
                <div key={a.id} className="bg-[#020B18] border border-white/10 rounded-xl p-3 text-xs space-y-1">
                  <div className="flex justify-between font-mono text-[11px]">
                    <span className="text-[#C5A059] font-bold">{a.action}</span>
                    <span className={a.outcome === "denied" ? "text-rose-400" : "text-emerald-400"}>
                      {a.outcome}
                    </span>
                  </div>
                  <p className="text-slate-300 text-[11px]">
                    Actor: {a.actor_uid} ({a.actor_role}) · Resource: {a.resource}
                  </p>
                  <p className="text-slate-500 text-[10px]">{a.details}</p>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-[#061830] border border-white/10 rounded-2xl p-5 space-y-3">
            <h3 className="text-sm font-bold text-white">Sync States &amp; Flagged Queries</h3>
            <div className="space-y-2">
              {dashboard.sync_states.map((s) => (
                <div
                  key={s.target}
                  className="bg-[#020B18] border border-white/10 rounded-xl p-3 flex justify-between text-xs"
                >
                  <span className="font-mono text-white">{s.target}</span>
                  <span className="text-emerald-300">
                    {s.last_status} · pending: {s.pending_changes}
                  </span>
                </div>
              ))}
            </div>
            <h4 className="text-xs font-bold text-slate-300 pt-2">
              Unanswered / Security-Blocked Queries ({dashboard.failed_queries.length})
            </h4>
            <div className="space-y-2 max-h-[200px] overflow-y-auto">
              {dashboard.failed_queries.map((f) => (
                <div key={f.id} className="bg-[#020B18] border border-white/10 rounded-xl p-2.5 text-xs">
                  <span className="font-mono text-amber-300 text-[10px]">{f.status} ({f.user_role})</span>
                  <p className="text-slate-300 mt-0.5">{f.message}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
