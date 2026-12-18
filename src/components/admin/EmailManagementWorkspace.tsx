/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Bold,
  CalendarHeart,
  CheckCircle2,
  ExternalLink,
  History,
  Italic,
  KeyRound,
  Link as LinkIcon,
  List,
  Loader2,
  Mail,
  RefreshCw,
  RotateCcw,
  Send,
  Server,
  Settings,
  ShieldCheck,
  Sparkles,
  Underline,
  Unplug,
  Users,
  XCircle,
} from "lucide-react";
import {
  disconnectGoogleOAuth,
  fetchEmailAudiences,
  fetchEmailLogs,
  fetchEmailStatus,
  retryFailedEmail,
  runBirthdayDigestNow,
  saveEmailSettings,
  sendAdminComposedEmail,
  sendTestEmail,
  startGoogleOAuth,
  verifySmtpConnection,
  type AdminComposeSendResponse,
  type EmailAudiencesResponse,
  type EmailLogsResponse,
  type EmailSettingsState,
  type EmailStatusResponse,
  type EmailTransportMode,
} from "../../services/emailAdminService";

type EmailSubTab = "compose" | "connections" | "logs";

interface EmailManagementWorkspaceProps {
  onNotify: (type: "success" | "error", text: string) => void;
}

const DEFAULT_SETTINGS: EmailSettingsState = {
  transportMode: "auto",
  digestRecipients: [],
  adminAlertRecipients: [],
  replyToEmail: "cbccbnccplatoon@gmail.com",
  toggles: {
    birthdayDigest: true,
    birthdayCadetGreeting: true,
    applicationUpdates: true,
    certificateUpdates: true,
    noticeBroadcasts: false,
    passwordSecurityAlerts: true,
    systemAlerts: true,
  },
};

function parseRecipientInput(raw: string): string[] {
  const parts = raw
    .split(/[\s,;]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const unique: string[] = [];
  const seen = new Set<string>();
  const emailRegex = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i;
  for (const p of parts) {
    if (emailRegex.test(p) && !seen.has(p)) {
      seen.add(p);
      unique.push(p);
    }
  }
  return unique;
}

function formatIsoDate(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString();
}

function sanitizePreviewHtml(rawHtml: string): string {
  return String(rawHtml || "")
    .replace(/<\s*(script|style|iframe|object|embed|form|input|button|meta|link|base)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, "")
    .replace(/<\s*(script|style|iframe|object|embed|form|input|button|meta|link|base)[^>]*\/?>/gi, "")
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/(href|src)\s*=\s*(['"]?)\s*(?:javascript:|vbscript:|data:text\/html)[^'"\s>]*/gi, '$1=$2#');
}

export function EmailManagementWorkspace({ onNotify }: EmailManagementWorkspaceProps) {
  const [activeTab, setActiveTab] = useState<EmailSubTab>("compose");
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [status, setStatus] = useState<EmailStatusResponse | null>(null);
  const [audiences, setAudiences] = useState<EmailAudiencesResponse["audiences"]>({
    activeCadets: [],
    approvedApplicants: [],
    portalUsers: [],
  });

  const [recipientsInput, setRecipientsInput] = useState("");
  const [subject, setSubject] = useState("");
  const [bodyHtml, setBodyHtml] = useState(
    "<p>Assalamu Alaikum / Greetings,</p><p>Write your official announcement or cadet update here.</p>"
  );
  const [showHtmlPreview, setShowHtmlPreview] = useState(false);
  const [showLinkInput, setShowLinkInput] = useState(false);
  const [linkUrlInput, setLinkUrlInput] = useState("");
  const [confirmBulkOpen, setConfirmBulkOpen] = useState(false);
  const [sendingCompose, setSendingCompose] = useState(false);
  const [lastSendReport, setLastSendReport] = useState<AdminComposeSendResponse | null>(null);
  const editorRef = useRef<HTMLDivElement | null>(null);

  const [settingsDraft, setSettingsDraft] = useState<EmailSettingsState>(DEFAULT_SETTINGS);
  const [digestRecipientsInput, setDigestRecipientsInput] = useState("");
  const [adminAlertRecipientsInput, setAdminAlertRecipientsInput] = useState("");
  const [savingSettings, setSavingSettings] = useState(false);

  const [oauthStarting, setOauthStarting] = useState(false);
  const [pendingOAuthUrl, setPendingOAuthUrl] = useState<string | null>(null);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);

  const [verifyingSmtp, setVerifyingSmtp] = useState(false);
  const [smtpCheckResult, setSmtpCheckResult] = useState<{
    ok: boolean;
    message: string;
    errorCode?: string;
    issues?: string[];
  } | null>(null);

  const [testEmailInput, setTestEmailInput] = useState("");
  const [sendingTest, setSendingTest] = useState(false);
  const [testResultNote, setTestResultNote] = useState<string | null>(null);

  const [runningDigest, setRunningDigest] = useState(false);
  const [forceDigest, setForceDigest] = useState(false);
  const [digestRunNote, setDigestRunNote] = useState<string | null>(null);

  const [logsData, setLogsData] = useState<EmailLogsResponse | null>(null);
  const [loadingLogs, setLoadingLogs] = useState(false);
  const [logsPage, setLogsPage] = useState(1);
  const [logsStatusFilter, setLogsStatusFilter] = useState<"all" | "sent" | "failed">("all");
  const [logsSearch, setLogsSearch] = useState("");
  const [retryingLogId, setRetryingLogId] = useState<string | null>(null);

  const parsedRecipients = useMemo(
    () => parseRecipientInput(recipientsInput),
    [recipientsInput]
  );

  const loadStatusAndAudiences = useCallback(async () => {
    setLoadingStatus(true);
    try {
      const [st, aud] = await Promise.all([
        fetchEmailStatus(),
        fetchEmailAudiences().catch(() => ({
          audiences: { activeCadets: [], approvedApplicants: [], portalUsers: [] },
        })),
      ]);
      setStatus(st);
      setSettingsDraft(st.settings);
      setDigestRecipientsInput(st.settings.digestRecipients.join(", "));
      setAdminAlertRecipientsInput(st.settings.adminAlertRecipients.join(", "));
      setAudiences(aud.audiences);
    } catch (err: any) {
      onNotify("error", err?.message || "Failed to load email service status.");
    } finally {
      setLoadingStatus(false);
    }
  }, [onNotify]);

  const loadLogs = useCallback(
    async (pageOverride?: number) => {
      setLoadingLogs(true);
      try {
        const res = await fetchEmailLogs({
          page: pageOverride ?? logsPage,
          limit: 15,
          status: logsStatusFilter,
          search: logsSearch.trim(),
        });
        setLogsData(res);
      } catch (err: any) {
        onNotify("error", err?.message || "Failed to load delivery logs.");
      } finally {
        setLoadingLogs(false);
      }
    },
    [logsPage, logsStatusFilter, logsSearch, onNotify]
  );

  useEffect(() => {
    void loadStatusAndAudiences();
  }, [loadStatusAndAudiences]);

  useEffect(() => {
    if (activeTab === "logs") {
      void loadLogs();
    }
  }, [activeTab, loadLogs]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (event.data?.type === "BNCC_GMAIL_OAUTH_SUCCESS") {
        setPendingOAuthUrl(null);
        onNotify(
          "success",
          `Gmail account connected: ${event.data?.email || "Official OAuth Sender"}`
        );
        void loadStatusAndAudiences();
      } else if (event.data?.type === "BNCC_GMAIL_OAUTH_ERROR") {
        setPendingOAuthUrl(null);
        onNotify("error", event.data?.error || "Google OAuth authorization failed.");
      }
    };
    const onFocus = () => {
      if (pendingOAuthUrl) {
        void loadStatusAndAudiences();
      }
    };
    window.addEventListener("message", onMessage);
    window.addEventListener("focus", onFocus);
    return () => {
      window.removeEventListener("message", onMessage);
      window.removeEventListener("focus", onFocus);
    };
  }, [loadStatusAndAudiences, onNotify, pendingOAuthUrl]);

  useEffect(() => {
    if (!showHtmlPreview && editorRef.current && editorRef.current.innerHTML !== bodyHtml) {
      editorRef.current.innerHTML = bodyHtml;
    }
  }, [showHtmlPreview, bodyHtml]);

  const execEditorCommand = (command: string, value?: string) => {
    if (!editorRef.current) return;
    editorRef.current.focus();
    document.execCommand(command, false, value);
    setBodyHtml(editorRef.current.innerHTML);
  };

  const handleInsertLink = () => {
    const clean = linkUrlInput.trim();
    if (!clean || !/^https?:\/\//i.test(clean)) {
      onNotify("error", "Please enter a valid http:// or https:// URL.");
      return;
    }
    execEditorCommand("createLink", clean);
    setLinkUrlInput("");
    setShowLinkInput(false);
  };

  const appendCohortEmails = (list: string[], label: string) => {
    if (list.length === 0) {
      onNotify("error", `No email addresses found in ${label}.`);
      return;
    }
    const merged = Array.from(new Set([...parsedRecipients, ...list]));
    setRecipientsInput(merged.join(", "));
    onNotify("success", `Loaded ${list.length} email(s) from ${label}.`);
  };

  const executeComposeSend = async () => {
    if (parsedRecipients.length === 0) {
      onNotify("error", "Enter at least one valid recipient email address.");
      return;
    }
    if (!subject.trim()) {
      onNotify("error", "Please enter an email subject.");
      return;
    }
    const currentHtml = editorRef.current ? editorRef.current.innerHTML : bodyHtml;
    if (!currentHtml.replace(/<[^>]+>/g, "").trim()) {
      onNotify("error", "Email message body cannot be empty.");
      return;
    }

    setSendingCompose(true);
    setConfirmBulkOpen(false);
    try {
      const report = await sendAdminComposedEmail({
        recipients: parsedRecipients,
        subject: subject.trim(),
        htmlBody: currentHtml,
      });
      setLastSendReport(report);
      if (report.sent > 0 && report.failed === 0) {
        onNotify("success", `Delivered email to ${report.sent} recipient(s).`);
      } else if (report.sent > 0) {
        onNotify(
          "error",
          `Sent ${report.sent} of ${report.total}; ${report.failed} failed (check Delivery Logs).`
        );
      } else {
        onNotify("error", "All email deliveries failed. Check OAuth/SMTP configuration.");
      }
      void loadStatusAndAudiences();
    } catch (err: any) {
      onNotify("error", err?.message || "Failed to send email.");
    } finally {
      setSendingCompose(false);
    }
  };

  const handleComposeSubmitClick = () => {
    if (parsedRecipients.length > 1) {
      setConfirmBulkOpen(true);
      return;
    }
    void executeComposeSend();
  };

  const handleConnectGoogle = async () => {
    setOauthStarting(true);
    try {
      const { url } = await startGoogleOAuth();
      const inIframe = window.self !== window.top;
      if (inIframe) {
        setPendingOAuthUrl(url);
        onNotify("success", "Authorization link ready — click 'Continue to Google Consent' below.");
      } else {
        window.location.assign(url);
      }
    } catch (err: any) {
      onNotify("error", err?.message || "Could not start Google OAuth 2.0 flow.");
    } finally {
      setOauthStarting(false);
    }
  };

  const handleDisconnectGoogle = async () => {
    setDisconnecting(true);
    try {
      await disconnectGoogleOAuth();
      setConfirmDisconnect(false);
      setPendingOAuthUrl(null);
      onNotify("success", "Gmail OAuth account disconnected and tokens revoked.");
      await loadStatusAndAudiences();
    } catch (err: any) {
      onNotify("error", err?.message || "Failed to disconnect Gmail OAuth.");
    } finally {
      setDisconnecting(false);
    }
  };

  const handleVerifySmtp = async () => {
    setVerifyingSmtp(true);
    setSmtpCheckResult(null);
    try {
      const res = await verifySmtpConnection();
      setSmtpCheckResult({
        ok: res.ok,
        message: res.ok
          ? `SMTP connection verified with ${res.host || "smtp.gmail.com"}:${res.port || 465} (SSL).`
          : res.error || "SMTP verification failed.",
        errorCode: res.errorCode,
        issues: res.configIssues,
      });
      onNotify(
        res.ok ? "success" : "error",
        res.ok ? "SMTP verified!" : res.error || "SMTP verification failed."
      );
    } catch (err: any) {
      setSmtpCheckResult({ ok: false, message: err?.message || "SMTP verification failed." });
      onNotify("error", err?.message || "SMTP verification failed.");
    } finally {
      setVerifyingSmtp(false);
    }
  };

  const handleSendTest = async () => {
    if (!testEmailInput.trim()) {
      onNotify("error", "Enter a recipient email address for the test message.");
      return;
    }
    setSendingTest(true);
    setTestResultNote(null);
    try {
      const res = await sendTestEmail(testEmailInput.trim());
      setTestResultNote(
        `Delivered via ${res.transportUsed.toUpperCase()} — Message ID: ${res.messageId || "ok"}`
      );
      onNotify("success", "Test email delivered successfully.");
      await loadStatusAndAudiences();
    } catch (err: any) {
      setTestResultNote(`Failed: ${err?.message || "Check email transport settings."}`);
      onNotify("error", err?.message || "Test email failed.");
    } finally {
      setSendingTest(false);
    }
  };

  const handleSaveSettings = async () => {
    setSavingSettings(true);
    try {
      const payload: Partial<EmailSettingsState> = {
        ...settingsDraft,
        digestRecipients: parseRecipientInput(digestRecipientsInput),
        adminAlertRecipients: parseRecipientInput(adminAlertRecipientsInput),
      };
      const saved = await saveEmailSettings(payload);
      setSettingsDraft(saved.settings);
      setDigestRecipientsInput(saved.settings.digestRecipients.join(", "));
      setAdminAlertRecipientsInput(saved.settings.adminAlertRecipients.join(", "));
      onNotify("success", "Email automation & transport settings saved.");
      await loadStatusAndAudiences();
    } catch (err: any) {
      onNotify("error", err?.message || "Failed to save settings.");
    } finally {
      setSavingSettings(false);
    }
  };

  const handleRunBirthdayDigest = async () => {
    setRunningDigest(true);
    setDigestRunNote(null);
    try {
      const res = await runBirthdayDigestNow(forceDigest);
      if (res.skippedReason) {
        setDigestRunNote(`${res.dhakaDate}: ${res.skippedReason}`);
      } else {
        setDigestRunNote(
          `${res.dhakaDate}: Matched ${res.matchedCount} cadet(s) · Sent ${res.digestSent} digest email(s) & ${res.cadetGreetingsSent} cadet greeting(s).`
        );
      }
      onNotify("success", "Birthday digest evaluation completed.");
      await loadStatusAndAudiences();
    } catch (err: any) {
      onNotify("error", err?.message || "Failed to execute birthday digest.");
    } finally {
      setRunningDigest(false);
    }
  };

  const handleRetryLog = async (logId: string) => {
    setRetryingLogId(logId);
    try {
      const res = await retryFailedEmail(logId);
      onNotify(
        "success",
        `Retry succeeded via ${res.transportUsed.toUpperCase()} (${res.messageId || "sent"}).`
      );
      await loadLogs();
      await loadStatusAndAudiences();
    } catch (err: any) {
      onNotify("error", err?.message || "Retry delivery failed.");
      await loadLogs();
    } finally {
      setRetryingLogId(null);
    }
  };

  const oauthBadge = useMemo(() => {
    const st = status?.oauth.status || "disconnected";
    if (st === "connected") {
      return {
        label: "Connected",
        cls: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
      };
    }
    if (st === "needs_reconnect") {
      return {
        label: "Needs Reconnect",
        cls: "bg-amber-500/15 text-amber-300 border-amber-500/30",
      };
    }
    return {
      label: "Disconnected",
      cls: "bg-slate-500/15 text-slate-300 border-white/15",
    };
  }, [status]);

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-[#061830] border border-white/10 rounded-2xl p-4 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              Gmail OAuth 2.0
            </p>
            <p className="text-sm font-black text-white truncate mt-0.5">
              {status?.oauth.connectedEmail || "Not Linked"}
            </p>
          </div>
          <span className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border shrink-0 ${oauthBadge.cls}`}>
            {oauthBadge.label}
          </span>
        </div>

        <div className="bg-[#061830] border border-white/10 rounded-2xl p-4 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              Official SMTP
            </p>
            <p className="text-sm font-black text-white truncate mt-0.5">
              {status?.smtp.senderEmail || "Set BNCC_EMAIL_USER"}
            </p>
          </div>
          <span
            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border shrink-0 ${
              status?.smtp.configured
                ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                : "bg-amber-500/15 text-amber-300 border-amber-500/30"
            }`}
          >
            {status?.smtp.configured ? "Ready" : "Env Missing"}
          </span>
        </div>

        <div className="bg-[#061830] border border-white/10 rounded-2xl p-4 flex items-center justify-between gap-3">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              Deliveries Logged
            </p>
            <p className="text-lg font-black text-white mt-0.5">
              {status?.stats.sentCount ?? 0}{" "}
              <span className="text-xs font-normal text-slate-400">
                sent / {status?.stats.failedCount ?? 0} failed
              </span>
            </p>
          </div>
          <Mail size={20} className="text-[#C5A059] shrink-0" />
        </div>

        <div className="bg-[#061830] border border-white/10 rounded-2xl p-4 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              Birthday Digest (08:00 BDT)
            </p>
            <p className="text-sm font-black text-white truncate mt-0.5">
              {status?.birthdayDigest.lastSentDhakaDate
                ? `Sent ${status.birthdayDigest.lastSentDhakaDate}`
                : "Awaiting Next Match"}
            </p>
          </div>
          <CalendarHeart size={20} className="text-[#C5A059] shrink-0" />
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 bg-[#061830] border border-white/10 rounded-2xl p-2">
        <div className="flex flex-wrap gap-2">
          {[
            { id: "compose" as const, label: "Compose & Bulk Send", icon: Send },
            { id: "connections" as const, label: "OAuth 2.0, SMTP & Automation", icon: Settings },
            { id: "logs" as const, label: "Delivery History & Retry", icon: History },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition-colors cursor-pointer ${
                  active
                    ? "bg-[#C5A059] text-[#002147]"
                    : "text-slate-300 hover:bg-white/5 hover:text-white"
                }`}
              >
                <Icon size={14} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => void loadStatusAndAudiences()}
          disabled={loadingStatus}
          className="px-3 py-2 rounded-xl bg-[#020B18] border border-white/10 text-xs font-bold text-slate-300 hover:text-white flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          <RefreshCw size={13} className={loadingStatus ? "animate-spin" : ""} />
          <span>Refresh</span>
        </button>
      </div>

      {activeTab === "compose" && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 bg-[#061830] border border-white/10 rounded-2xl p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-black text-white">
                  Compose Official BNCC Email / Bulk Dispatch
                </h2>
                <p className="text-xs text-slate-400">
                  Wrapped automatically in the Navy & Gold Cox&apos;s Bazar City College BNCC template
                </p>
              </div>
              <span className="text-xs font-mono px-2.5 py-1 rounded-lg bg-[#020B18] border border-white/10 text-[#C5A059]">
                {parsedRecipients.length} Valid Recipient(s)
              </span>
            </div>

            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                  <Users size={13} className="text-[#C5A059]" /> Quick Load Cohort:
                </span>
                <button
                  type="button"
                  onClick={() => appendCohortEmails(audiences.activeCadets, "Active Cadets")}
                  className="px-2.5 py-1 rounded-lg bg-[#020B18] hover:bg-white/10 border border-white/10 text-xs font-semibold text-slate-200 cursor-pointer"
                >
                  + Active Cadets ({audiences.activeCadets.length})
                </button>
                <button
                  type="button"
                  onClick={() =>
                    appendCohortEmails(audiences.approvedApplicants, "Approved Applicants")
                  }
                  className="px-2.5 py-1 rounded-lg bg-[#020B18] hover:bg-white/10 border border-white/10 text-xs font-semibold text-slate-200 cursor-pointer"
                >
                  + Approved Applicants ({audiences.approvedApplicants.length})
                </button>
                <button
                  type="button"
                  onClick={() => appendCohortEmails(audiences.portalUsers, "All Portal Users")}
                  className="px-2.5 py-1 rounded-lg bg-[#020B18] hover:bg-white/10 border border-white/10 text-xs font-semibold text-slate-200 cursor-pointer"
                >
                  + All Portal Users ({audiences.portalUsers.length})
                </button>
                {recipientsInput.trim() && (
                  <button
                    type="button"
                    onClick={() => setRecipientsInput("")}
                    className="px-2.5 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-xs font-semibold text-rose-300 cursor-pointer"
                  >
                    Clear List
                  </button>
                )}
              </div>

              <label className="block text-xs font-bold text-slate-300">
                Recipients (comma, space, or newline separated — max 150 per dispatch)
              </label>
              <textarea
                rows={3}
                value={recipientsInput}
                onChange={(e) => {
                  setRecipientsInput(e.target.value);
                  setConfirmBulkOpen(false);
                }}
                placeholder="cadet1@example.com, cadet2@example.com"
                className="w-full bg-[#020B18] border border-white/15 rounded-xl px-4 py-2.5 text-xs text-white font-mono outline-none focus:border-[#C5A059]"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-slate-300">Email Subject</label>
              <input
                type="text"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="e.g., Urgent Parade Briefing — Friday 07:30 AM"
                className="w-full bg-[#020B18] border border-white/15 rounded-xl px-4 py-2.5 text-sm text-white outline-none focus:border-[#C5A059]"
              />
            </div>

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-bold text-slate-300">Message Body</label>
                <button
                  type="button"
                  onClick={() => {
                    if (!showHtmlPreview && editorRef.current) {
                      setBodyHtml(editorRef.current.innerHTML);
                    }
                    setShowHtmlPreview((v) => !v);
                  }}
                  className="text-xs font-bold text-[#C5A059] hover:underline cursor-pointer"
                >
                  {showHtmlPreview ? "Switch to Editor" : "Preview Formatted Body"}
                </button>
              </div>

              {!showHtmlPreview && (
                <div className="flex flex-wrap items-center gap-1.5 bg-[#020B18] border border-white/15 rounded-t-xl px-3 py-2">
                  <button
                    type="button"
                    onClick={() => execEditorCommand("bold")}
                    title="Bold"
                    className="p-1.5 rounded-lg hover:bg-white/10 text-slate-200 cursor-pointer"
                  >
                    <Bold size={14} />
                  </button>
                  <button
                    type="button"
                    onClick={() => execEditorCommand("italic")}
                    title="Italic"
                    className="p-1.5 rounded-lg hover:bg-white/10 text-slate-200 cursor-pointer"
                  >
                    <Italic size={14} />
                  </button>
                  <button
                    type="button"
                    onClick={() => execEditorCommand("underline")}
                    title="Underline"
                    className="p-1.5 rounded-lg hover:bg-white/10 text-slate-200 cursor-pointer"
                  >
                    <Underline size={14} />
                  </button>
                  <button
                    type="button"
                    onClick={() => execEditorCommand("insertUnorderedList")}
                    title="Bullet List"
                    className="p-1.5 rounded-lg hover:bg-white/10 text-slate-200 cursor-pointer"
                  >
                    <List size={14} />
                  </button>
                  <button
                    type="button"
                    onClick={() => execEditorCommand("formatBlock", "<h3>")}
                    title="Section Heading"
                    className="px-2 py-1 rounded-lg hover:bg-white/10 text-xs font-bold text-slate-200 cursor-pointer"
                  >
                    H3
                  </button>
                  <button
                    type="button"
                    onClick={() => execEditorCommand("formatBlock", "<p>")}
                    title="Normal Paragraph"
                    className="px-2 py-1 rounded-lg hover:bg-white/10 text-xs font-bold text-slate-200 cursor-pointer"
                  >
                    P
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowLinkInput((v) => !v)}
                    title="Insert Link"
                    className="p-1.5 rounded-lg hover:bg-white/10 text-slate-200 cursor-pointer"
                  >
                    <LinkIcon size={14} />
                  </button>
                </div>
              )}

              {showLinkInput && !showHtmlPreview && (
                <div className="flex items-center gap-2 bg-[#020B18] border border-[#C5A059]/40 rounded-xl p-2">
                  <input
                    type="url"
                    value={linkUrlInput}
                    onChange={(e) => setLinkUrlInput(e.target.value)}
                    placeholder="https://cbccbncc.netlify.app/notices"
                    className="flex-1 bg-transparent px-2 py-1 text-xs text-white outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleInsertLink}
                    className="px-3 py-1 bg-[#C5A059] text-[#002147] rounded-lg text-xs font-black cursor-pointer"
                  >
                    Apply Link
                  </button>
                </div>
              )}

              {showHtmlPreview ? (
                <div className="bg-white text-slate-900 rounded-xl p-5 border border-white/20 prose prose-sm max-w-none min-h-[200px]">
                  <div dangerouslySetInnerHTML={{ __html: sanitizePreviewHtml(bodyHtml) }} />
                </div>
              ) : (
                <div
                  ref={editorRef}
                  contentEditable
                  suppressContentEditableWarning
                  onInput={() => {
                    if (editorRef.current) setBodyHtml(editorRef.current.innerHTML);
                  }}
                  className="min-h-[200px] bg-[#020B18] border border-t-0 border-white/15 rounded-b-xl p-4 text-sm text-slate-100 leading-relaxed outline-none focus:border-[#C5A059]"
                />
              )}
            </div>

            {confirmBulkOpen ? (
              <div className="bg-amber-500/10 border border-amber-500/40 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <p className="text-xs font-black text-amber-300">
                    Confirm Bulk Dispatch to {parsedRecipients.length} Recipients
                  </p>
                  <p className="text-[11px] text-slate-300">
                    Each recipient receives an individual branded email (no recipient addresses leaked).
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmBulkOpen(false)}
                    className="px-3 py-2 rounded-xl bg-white/10 text-xs font-bold text-slate-200 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={sendingCompose}
                    onClick={() => void executeComposeSend()}
                    className="px-4 py-2 rounded-xl bg-[#C5A059] hover:bg-[#d4b06a] text-[#002147] text-xs font-black flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {sendingCompose ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
                    <span>Confirm &amp; Send Now</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={sendingCompose || parsedRecipients.length === 0}
                  onClick={handleComposeSubmitClick}
                  className="px-5 py-2.5 bg-[#C5A059] hover:bg-[#d4b06a] text-[#002147] rounded-xl text-xs font-black flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  {sendingCompose ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
                  <span>
                    {parsedRecipients.length > 1
                      ? `Send Bulk Email (${parsedRecipients.length})`
                      : "Send Official Email"}
                  </span>
                </button>
              </div>
            )}

            {lastSendReport && (
              <div className="bg-[#020B18] border border-white/10 rounded-xl p-4 space-y-2">
                <div className="flex items-center justify-between text-xs font-bold">
                  <span className="text-white">
                    Dispatch Summary: {lastSendReport.sent}/{lastSendReport.total} Delivered
                  </span>
                  <span
                    className={
                      lastSendReport.failed === 0 ? "text-emerald-400" : "text-amber-400"
                    }
                  >
                    {lastSendReport.failed} Failed
                  </span>
                </div>
                <div className="max-h-40 overflow-y-auto space-y-1 text-[11px]">
                  {lastSendReport.results.map((r, i) => (
                    <div
                      key={`${r.recipient}-${i}`}
                      className="flex items-center justify-between gap-2 py-1 border-b border-white/5"
                    >
                      <span className="font-mono text-slate-300 truncate">{r.recipient}</span>
                      <span
                        className={
                          r.success ? "text-emerald-400 font-semibold" : "text-rose-400 font-semibold"
                        }
                      >
                        {r.success
                          ? `Sent (${r.transportUsed}) · ${r.messageId || "ok"}`
                          : r.error || "Failed"}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="space-y-5">
            <div className="bg-[#061830] border border-white/10 rounded-2xl p-5 space-y-3">
              <div className="flex items-center gap-2">
                <ShieldCheck size={16} className="text-[#C5A059]" />
                <h3 className="text-sm font-bold text-white">Active Sender Status</h3>
              </div>
              <div className="text-xs text-slate-300 space-y-2">
                <div className="p-3 bg-[#020B18] border border-white/10 rounded-xl flex items-center justify-between">
                  <span className="text-slate-400">Routing Mode</span>
                  <span className="font-mono font-bold text-[#C5A059] uppercase">
                    {status?.settings.transportMode || "auto"}
                  </span>
                </div>
                <div className="p-3 bg-[#020B18] border border-white/10 rounded-xl flex items-center justify-between">
                  <span className="text-slate-400">OAuth Account</span>
                  <span className="font-mono text-white truncate max-w-[170px]">
                    {status?.oauth.connectedEmail || "Disconnected"}
                  </span>
                </div>
                <div className="p-3 bg-[#020B18] border border-white/10 rounded-xl flex items-center justify-between">
                  <span className="text-slate-400">SMTP Fallback</span>
                  <span className="font-mono text-white">
                    {status?.smtp.configured ? "Configured" : "Not Set"}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab("connections")}
                className="w-full py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-bold text-white cursor-pointer"
              >
                Configure OAuth &amp; Automation
              </button>
            </div>

            <div className="bg-[#061830] border border-white/10 rounded-2xl p-5 space-y-3">
              <div className="flex items-center gap-2">
                <Sparkles size={16} className="text-[#C5A059]" />
                <h3 className="text-sm font-bold text-white">Quick Test Email</h3>
              </div>
              <p className="text-xs text-slate-400">
                Verify live delivery and inspect the returned Gmail / SMTP Message ID.
              </p>
              <input
                type="email"
                value={testEmailInput}
                onChange={(e) => setTestEmailInput(e.target.value)}
                placeholder="admin-test@example.com"
                className="w-full bg-[#020B18] border border-white/15 rounded-xl px-3.5 py-2 text-xs text-white outline-none focus:border-[#C5A059]"
              />
              <button
                type="button"
                disabled={sendingTest}
                onClick={() => void handleSendTest()}
                className="w-full py-2.5 bg-[#C5A059] hover:bg-[#d4b06a] text-[#002147] rounded-xl text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {sendingTest ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
                <span>Send Test Email</span>
              </button>
              {testResultNote && (
                <p className="text-[11px] font-mono bg-[#020B18] border border-white/10 rounded-xl p-2.5 text-slate-200 break-all">
                  {testResultNote}
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {activeTab === "connections" && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-[#061830] border border-white/10 rounded-2xl p-6 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-base font-black text-white flex items-center gap-2">
                    <KeyRound size={17} className="text-[#C5A059]" />
                    <span>Google Gmail API (OAuth 2.0)</span>
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Minimum-privilege send-only scopes with AES-256-GCM encrypted refresh token persistence
                  </p>
                </div>
                <span className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border ${oauthBadge.cls}`}>
                  {oauthBadge.label}
                </span>
              </div>

              {!status?.oauth.configured && (
                <div className="p-3 bg-amber-500/10 border border-amber-500/30 rounded-xl text-xs text-amber-200 flex items-start gap-2">
                  <AlertTriangle size={15} className="shrink-0 mt-0.5" />
                  <span>
                    Backend environment variables <code className="font-mono">GOOGLE_CLIENT_ID</code> and{" "}
                    <code className="font-mono">GOOGLE_CLIENT_SECRET</code> are not set yet on Render.
                  </span>
                </div>
              )}

              {status?.oauth.lastError && (
                <div className="p-3 bg-rose-500/10 border border-rose-500/30 rounded-xl text-xs text-rose-200">
                  {status.oauth.lastError}
                </div>
              )}

              <div className="bg-[#020B18] border border-white/10 rounded-xl p-4 space-y-2 text-xs">
                <div className="flex justify-between gap-2">
                  <span className="text-slate-400">Connected Account:</span>
                  <span className="font-mono text-white font-bold">
                    {status?.oauth.connectedEmail || "—"}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-400">Connected At:</span>
                  <span className="text-slate-300">{formatIsoDate(status?.oauth.connectedAt)}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-400">Last Token Refresh:</span>
                  <span className="text-slate-300">{formatIsoDate(status?.oauth.lastRefreshedAt)}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-400">Token Encryption Key:</span>
                  <span
                    className={
                      status?.security.tokenEncryptionKeyConfigured
                        ? "text-emerald-400 font-bold"
                        : "text-amber-300 font-bold"
                    }
                  >
                    {status?.security.tokenEncryptionKeyConfigured
                      ? "AES-256-GCM Configured"
                      : "Using Derived Fallback"}
                  </span>
                </div>
                <div className="pt-1 border-t border-white/10 text-[11px] text-slate-400">
                  Scopes: <code className="text-[#C5A059]">gmail.send</code>,{" "}
                  <code className="text-[#C5A059]">userinfo.email</code> (read/delete disabled)
                </div>
              </div>

              {pendingOAuthUrl && (
                <div className="p-3.5 bg-[#020B18] border border-[#C5A059]/40 rounded-xl flex flex-wrap items-center justify-between gap-3">
                  <span className="text-xs text-slate-200">
                    Open Google Consent in a new tab to authorize your platoon Gmail:
                  </span>
                  <a
                    href={pendingOAuthUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="px-4 py-2 bg-[#C5A059] text-[#002147] rounded-xl text-xs font-black flex items-center gap-1.5"
                  >
                    <span>Continue to Google Consent</span>
                    <ExternalLink size={13} />
                  </a>
                </div>
              )}

              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  disabled={oauthStarting || !status?.oauth.configured}
                  onClick={() => void handleConnectGoogle()}
                  className="px-4 py-2.5 bg-[#C5A059] hover:bg-[#d4b06a] text-[#002147] rounded-xl text-xs font-black flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  {oauthStarting ? <Loader2 size={14} className="animate-spin" /> : <KeyRound size={14} />}
                  <span>
                    {status?.oauth.status === "connected"
                      ? "Reconnect / Switch Gmail Account"
                      : "Connect Gmail via OAuth 2.0"}
                  </span>
                </button>

                {status?.oauth.status !== "disconnected" &&
                  (confirmDisconnect ? (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={disconnecting}
                        onClick={() => void handleDisconnectGoogle()}
                        className="px-3.5 py-2.5 bg-rose-600 text-white rounded-xl text-xs font-black cursor-pointer disabled:opacity-50"
                      >
                        {disconnecting ? "Revoking..." : "Confirm Revoke & Wipe"}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDisconnect(false)}
                        className="px-3 py-2.5 bg-white/10 text-slate-200 rounded-xl text-xs font-bold cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDisconnect(true)}
                      className="px-4 py-2.5 bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-300 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Unplug size={14} />
                      <span>Disconnect</span>
                    </button>
                  ))}
              </div>
            </div>

            <div className="bg-[#061830] border border-white/10 rounded-2xl p-6 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-base font-black text-white flex items-center gap-2">
                    <Server size={17} className="text-[#C5A059]" />
                    <span>Official Gmail SMTP Relay</span>
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Dedicated SSL relay using <code className="font-mono">BNCC_EMAIL_USER</code> &amp;{" "}
                    <code className="font-mono">BNCC_EMAIL_APP_PASSWORD</code> on backend
                  </p>
                </div>
                <span
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border ${
                    status?.smtp.configured
                      ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                      : "bg-amber-500/15 text-amber-300 border-amber-500/30"
                  }`}
                >
                  {status?.smtp.configured ? "Env Configured" : "Not Configured"}
                </span>
              </div>

              <div className="bg-[#020B18] border border-white/10 rounded-xl p-4 space-y-2 text-xs">
                <div className="flex justify-between gap-2">
                  <span className="text-slate-400">Official Sender (BNCC_EMAIL_USER):</span>
                  <span className="font-mono text-white font-bold">
                    {status?.smtp.senderEmail || "Not configured"}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-400">App Password (BNCC_EMAIL_APP_PASSWORD):</span>
                  <span
                    className={
                      status?.smtp.passwordConfigured
                        ? "text-emerald-400 font-bold"
                        : "text-amber-300 font-bold"
                    }
                  >
                    {status?.smtp.passwordConfigured ? "Set in Backend Env" : "Missing"}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-400">SMTP Host / Port:</span>
                  <span className="font-mono text-slate-200">
                    {status?.smtp.host || "smtp.gmail.com"} : {status?.smtp.port || 465} (
                    {status?.smtp.secure !== false ? "SSL" : "TLS"})
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-400">Cron Webhook Secret:</span>
                  <span
                    className={
                      status?.security.cronSecretConfigured
                        ? "text-emerald-400 font-bold"
                        : "text-amber-300 font-bold"
                    }
                  >
                    {status?.security.cronSecretConfigured ? "Configured" : "Not Set"}
                  </span>
                </div>
              </div>

              {status?.smtp.configIssues && status.smtp.configIssues.length > 0 && (
                <div className="p-3 bg-amber-500/10 border border-amber-500/30 rounded-xl text-xs text-amber-200 space-y-1">
                  {status.smtp.configIssues.map((issue, idx) => (
                    <div key={idx} className="flex items-start gap-2">
                      <AlertTriangle size={14} className="shrink-0 mt-0.5" />
                      <span>{issue}</span>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  disabled={verifyingSmtp}
                  onClick={() => void handleVerifySmtp()}
                  className="px-4 py-2.5 bg-white/10 hover:bg-white/15 text-white rounded-xl text-xs font-bold flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  {verifyingSmtp ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
                  <span>Verify SMTP Connection</span>
                </button>
              </div>

              {smtpCheckResult && (
                <div
                  className={`p-3 rounded-xl text-xs border space-y-1 ${
                    smtpCheckResult.ok
                      ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-200"
                      : "bg-rose-500/10 border-rose-500/30 text-rose-200"
                  }`}
                >
                  <p className="font-semibold">
                    {smtpCheckResult.errorCode ? `[${smtpCheckResult.errorCode}] ` : ""}
                    {smtpCheckResult.message}
                  </p>
                  {smtpCheckResult.issues && smtpCheckResult.issues.length > 0 && (
                    <ul className="list-disc pl-4 text-[11px] opacity-90 space-y-0.5">
                      {smtpCheckResult.issues.map((issue, idx) => (
                        <li key={idx}>{issue}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              <div className="pt-3 border-t border-white/10 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold text-white">
                      08:00 AM Asia/Dhaka Birthday Digest Runner
                    </p>
                    <p className="text-[11px] text-slate-400">
                      Reads <code className="font-mono">birthday-card.html</code> directly with daily duplicate guard
                    </p>
                  </div>
                  <label className="flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={forceDigest}
                      onChange={(e) => setForceDigest(e.target.checked)}
                      className="rounded"
                    />
                    Force Re-send
                  </label>
                </div>
                <button
                  type="button"
                  disabled={runningDigest}
                  onClick={() => void handleRunBirthdayDigest()}
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-black flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {runningDigest ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : (
                    <CalendarHeart size={14} />
                  )}
                  <span>Run Today&apos;s Birthday Digest Now</span>
                </button>
                {digestRunNote && (
                  <p className="text-[11px] font-mono bg-[#020B18] border border-white/10 rounded-xl p-2.5 text-slate-200">
                    {digestRunNote}
                  </p>
                )}
              </div>
            </div>
          </div>

          <div className="bg-[#061830] border border-white/10 rounded-2xl p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-black text-white">
                  Transport Routing &amp; Automated Notification Hooks
                </h2>
                <p className="text-xs text-slate-400">
                  Control which BNCC Portal events automatically dispatch branded emails
                </p>
              </div>
              <button
                type="button"
                disabled={savingSettings}
                onClick={() => void handleSaveSettings()}
                className="px-5 py-2.5 bg-[#C5A059] hover:bg-[#d4b06a] text-[#002147] rounded-xl text-xs font-black flex items-center gap-2 cursor-pointer disabled:opacity-50"
              >
                {savingSettings ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
                <span>Save Automation Settings</span>
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-slate-300">
                  Preferred Email Transport
                </label>
                <select
                  value={settingsDraft.transportMode}
                  onChange={(e) =>
                    setSettingsDraft((prev) => ({
                      ...prev,
                      transportMode: e.target.value as EmailTransportMode,
                    }))
                  }
                  className="w-full bg-[#020B18] border border-white/15 rounded-xl px-3.5 py-2.5 text-xs text-white outline-none focus:border-[#C5A059]"
                >
                  <option value="auto">Auto (Gmail OAuth 2.0 primary -&gt; Official SMTP fallback)</option>
                  <option value="oauth">Gmail OAuth 2.0 API Only</option>
                  <option value="smtp">Official Gmail SMTP Only (BNCC_EMAIL_USER)</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-slate-300">Reply-To Address</label>
                <input
                  type="email"
                  value={settingsDraft.replyToEmail}
                  onChange={(e) =>
                    setSettingsDraft((prev) => ({ ...prev, replyToEmail: e.target.value }))
                  }
                  placeholder="cbccbnccplatoon@gmail.com"
                  className="w-full bg-[#020B18] border border-white/15 rounded-xl px-3.5 py-2.5 text-xs text-white outline-none focus:border-[#C5A059]"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-slate-300">
                  Birthday Digest Recipient Emails (comma-separated)
                </label>
                <input
                  type="text"
                  value={digestRecipientsInput}
                  onChange={(e) => setDigestRecipientsInput(e.target.value)}
                  placeholder="cbccbnccplatoon@gmail.com, puo@example.com"
                  className="w-full bg-[#020B18] border border-white/15 rounded-xl px-3.5 py-2.5 text-xs text-white font-mono outline-none focus:border-[#C5A059]"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-slate-300">
                  Admin Alert Recipient Emails (Applications &amp; Security Alerts)
                </label>
                <input
                  type="text"
                  value={adminAlertRecipientsInput}
                  onChange={(e) => setAdminAlertRecipientsInput(e.target.value)}
                  placeholder="cbccbnccplatoon@gmail.com"
                  className="w-full bg-[#020B18] border border-white/15 rounded-xl px-3.5 py-2.5 text-xs text-white font-mono outline-none focus:border-[#C5A059]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 pt-2">
              {[
                {
                  key: "birthdayDigest" as const,
                  title: "Daily Birthday Digest (08:00 BDT)",
                  desc: "Summary email of today's birthdays from birthday-card.html",
                },
                {
                  key: "birthdayCadetGreeting" as const,
                  title: "Individual Cadet Birthday Wishes",
                  desc: "Personal birthday greeting to matched cadets with registered email",
                },
                {
                  key: "applicationUpdates" as const,
                  title: "Admission Application Updates",
                  desc: "Confirmation receipt on submit + approval/rejection notifications",
                },
                {
                  key: "certificateUpdates" as const,
                  title: "Certificate System Alerts",
                  desc: "Notify cadets on application, approval/issuance, or revision",
                },
                {
                  key: "passwordSecurityAlerts" as const,
                  title: "Password & Security Alerts",
                  desc: "Notify users & admins on password-change authorization steps",
                },
                {
                  key: "noticeBroadcasts" as const,
                  title: "Notice Studio Broadcasts",
                  desc: "Automatically email portal members when a new Notice is published",
                },
                {
                  key: "systemAlerts" as const,
                  title: "Admin System & Reset Alerts",
                  desc: "Forward new enrollment & password reset alerts to Admin Alert list",
                },
              ].map((item) => {
                const enabled = settingsDraft.toggles[item.key];
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() =>
                      setSettingsDraft((prev) => ({
                        ...prev,
                        toggles: { ...prev.toggles, [item.key]: !enabled },
                      }))
                    }
                    className={`p-4 rounded-xl border text-left transition-colors cursor-pointer ${
                      enabled
                        ? "bg-emerald-500/10 border-emerald-500/30"
                        : "bg-[#020B18] border-white/10"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-white">{item.title}</span>
                      <span
                        className={`text-[10px] font-black uppercase px-2 py-0.5 rounded ${
                          enabled
                            ? "bg-emerald-500/20 text-emerald-300"
                            : "bg-slate-700 text-slate-300"
                        }`}
                      >
                        {enabled ? "ON" : "OFF"}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-400 mt-1 leading-relaxed">{item.desc}</p>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {activeTab === "logs" && (
        <div className="bg-[#061830] border border-white/10 rounded-2xl p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-black text-white">Email Delivery History</h2>
              <p className="text-xs text-slate-400">
                Inspect every automated and manual dispatch with 1-click retry on failed attempts
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={logsSearch}
                onChange={(e) => {
                  setLogsSearch(e.target.value);
                  setLogsPage(1);
                }}
                placeholder="Search email, subject, category..."
                className="bg-[#020B18] border border-white/15 rounded-xl px-3.5 py-2 text-xs text-white outline-none focus:border-[#C5A059] w-56"
              />
              {(["all", "sent", "failed"] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => {
                    setLogsStatusFilter(st);
                    setLogsPage(1);
                  }}
                  className={`px-3 py-2 rounded-xl text-xs font-bold uppercase cursor-pointer ${
                    logsStatusFilter === st
                      ? "bg-[#C5A059] text-[#002147]"
                      : "bg-[#020B18] text-slate-300 border border-white/10"
                  }`}
                >
                  {st}
                </button>
              ))}
              <button
                type="button"
                onClick={() => void loadLogs()}
                disabled={loadingLogs}
                className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-bold text-white flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw size={13} className={loadingLogs ? "animate-spin" : ""} />
                <span>Refresh</span>
              </button>
            </div>
          </div>

          <div className="overflow-x-auto border border-white/10 rounded-xl">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#020B18] text-slate-400 uppercase text-[10px] tracking-wider">
                <tr>
                  <th className="px-4 py-3">Timestamp</th>
                  <th className="px-4 py-3">Recipient</th>
                  <th className="px-4 py-3">Subject &amp; Category</th>
                  <th className="px-4 py-3">Transport</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10">
                {loadingLogs && !logsData ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-slate-400">
                      Loading delivery logs...
                    </td>
                  </tr>
                ) : !logsData || logsData.logs.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-slate-400">
                      No email delivery records match your filter.
                    </td>
                  </tr>
                ) : (
                  logsData.logs.map((entry) => (
                    <tr key={entry.id} className="hover:bg-white/[0.02]">
                      <td className="px-4 py-3 text-slate-400 whitespace-nowrap">
                        {formatIsoDate(entry.timestamp)}
                      </td>
                      <td className="px-4 py-3 font-mono text-white max-w-[200px] truncate">
                        {entry.recipient}
                      </td>
                      <td className="px-4 py-3 max-w-[260px]">
                        <p className="font-semibold text-slate-100 truncate">{entry.subject}</p>
                        <p className="text-[10px] font-mono text-[#C5A059] uppercase mt-0.5">
                          {entry.category.replace(/_/g, " ")}
                          {entry.actorName ? ` · ${entry.actorName}` : ""}
                        </p>
                        {entry.error && (
                          <p className="text-[11px] text-rose-300 mt-1 break-words">{entry.error}</p>
                        )}
                        {entry.messageId && (
                          <p className="text-[10px] font-mono text-slate-400 mt-0.5 truncate">
                            ID: {entry.messageId}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <span className="px-2 py-0.5 rounded bg-[#020B18] border border-white/10 font-mono uppercase text-[10px] text-slate-300">
                          {entry.transportUsed}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        {entry.status === "sent" ? (
                          <span className="inline-flex items-center gap-1 text-emerald-400 font-bold">
                            <CheckCircle2 size={13} /> Sent
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-rose-400 font-bold">
                            <XCircle size={13} /> Failed
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        {entry.status === "failed" && entry.canRetry ? (
                          <button
                            type="button"
                            disabled={retryingLogId === entry.id}
                            onClick={() => void handleRetryLog(entry.id)}
                            className="px-3 py-1.5 rounded-lg bg-[#C5A059] hover:bg-[#d4b06a] text-[#002147] font-black text-[11px] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                          >
                            {retryingLogId === entry.id ? (
                              <Loader2 size={12} className="animate-spin" />
                            ) : (
                              <RotateCcw size={12} />
                            )}
                            <span>Retry</span>
                          </button>
                        ) : (
                          <span className="text-[11px] text-slate-500">—</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {logsData && logsData.totalPages > 1 && (
            <div className="flex items-center justify-between text-xs text-slate-300">
              <span>
                Showing page {logsData.page} of {logsData.totalPages} ({logsData.total} records)
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={logsData.page <= 1}
                  onClick={() => setLogsPage((p) => Math.max(1, p - 1))}
                  className="px-3 py-1.5 rounded-lg bg-[#020B18] border border-white/10 disabled:opacity-40 cursor-pointer"
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={logsData.page >= logsData.totalPages}
                  onClick={() => setLogsPage((p) => p + 1)}
                  className="px-3 py-1.5 rounded-lg bg-[#020B18] border border-white/10 disabled:opacity-40 cursor-pointer"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
