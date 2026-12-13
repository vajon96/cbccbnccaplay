import type {
  CentralBackupCollectionKey,
  CentralBackupSnapshot,
} from "../types/centralBackup";

export const BACKUP_COLLECTION_METADATA: Array<{
  key: CentralBackupCollectionKey;
  label: string;
  category: "Cadet Core" | "Service & Activity" | "Enrollment & Certificates" | "Governance & Audit";
}> = [
  { key: "centralRecords", label: "Central Cadet Records", category: "Cadet Core" },
  { key: "cadetProfiles", label: "Official Cadet Profiles", category: "Cadet Core" },
  { key: "userProfiles", label: "User Personal Profiles", category: "Cadet Core" },
  { key: "users", label: "Registered Accounts", category: "Cadet Core" },
  { key: "profileLinks", label: "1-to-1 Profile Links", category: "Cadet Core" },
  { key: "photoHistory", label: "Photo Archive History", category: "Cadet Core" },
  { key: "serviceRecords", label: "Service Records", category: "Service & Activity" },
  { key: "rankHistory", label: "Rank History", category: "Service & Activity" },
  { key: "trainingRecords", label: "Training & Camps", category: "Service & Activity" },
  { key: "attendance", label: "Attendance Logs", category: "Service & Activity" },
  { key: "achievements", label: "Achievements & Awards", category: "Service & Activity" },
  { key: "certificates", label: "Cadet Certificates", category: "Service & Activity" },
  { key: "documents", label: "Cadet Documents", category: "Service & Activity" },
  { key: "activities", label: "Cadet Activities", category: "Service & Activity" },
  { key: "numberHistory", label: "Cadet Number History", category: "Service & Activity" },
  { key: "applicants", label: "Enrollment Applicants", category: "Enrollment & Certificates" },
  { key: "admissions", label: "Admission Records", category: "Enrollment & Certificates" },
  { key: "offlineApplications", label: "Offline Applications", category: "Enrollment & Certificates" },
  { key: "publicVerifications", label: "Public Verifications", category: "Enrollment & Certificates" },
  { key: "certificateApplications", label: "Certificate Applications", category: "Enrollment & Certificates" },
  { key: "issuedCertificates", label: "Issued Certificates", category: "Enrollment & Certificates" },
  { key: "certificateTemplates", label: "Certificate Templates", category: "Enrollment & Certificates" },
  { key: "publicCertificateVerifications", label: "Certificate QR Verifications", category: "Enrollment & Certificates" },
  { key: "claims", label: "Cadet Claim Requests", category: "Governance & Audit" },
  { key: "profileCorrectionRequests", label: "Profile Corrections", category: "Governance & Audit" },
  { key: "identityCorrectionRequests", label: "Identity Corrections", category: "Governance & Audit" },
  { key: "profileAuditLogs", label: "Profile Audit Logs", category: "Governance & Audit" },
  { key: "certificateAuditLogs", label: "Certificate Audit Logs", category: "Governance & Audit" },
  { key: "importLogs", label: "Import Batches", category: "Governance & Audit" },
  { key: "recordHistory", label: "Record Change History", category: "Governance & Audit" },
  { key: "deletionAuditLogs", label: "Deletion Audit Logs", category: "Governance & Audit" },
  { key: "adminAuditLogs", label: "Admin Audit Logs", category: "Governance & Audit" },
  { key: "deletedAccounts", label: "Deleted Account Registry", category: "Governance & Audit" },
  { key: "cmsOrgSnapshots", label: "Organization & CMS Records", category: "Governance & Audit" },
];

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeJsonForHtmlScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function formatTriggerLabel(trigger: string): string {
  switch (trigger) {
    case "initial_auto":
      return "Initial Auto Backup";
    case "scheduled_3day":
      return "Scheduled 3-Day Backup";
    case "manual_backup":
      return "Manual Admin Backup";
    case "incremental_sync":
      return "Incremental Firebase Sync";
    case "pre_restore_recovery":
      return "Pre-Restore Recovery Snapshot";
    case "post_restore_snapshot":
      return "Post-Restore Snapshot";
    default:
      return trigger || "Snapshot";
  }
}

export function generateCentralBackupHtmlViewer(snapshot: CentralBackupSnapshot): string {
  const viewerPayload = {
    meta: {
      versionTag: snapshot.versionTag,
      versionNumber: snapshot.versionNumber,
      backupType: snapshot.backupType,
      createdAt: snapshot.createdAt,
      createdByName: snapshot.createdByName,
      checksum: snapshot.checksum,
      totalRecords: snapshot.totalRecords,
      collectionCounts: snapshot.collectionCounts,
      syncMetrics: snapshot.syncMetrics,
      orgConfig: snapshot.orgConfig,
      certificateSerialCounter: snapshot.certificateSerialCounter,
    },
    collectionDefs: BACKUP_COLLECTION_METADATA,
    collections: snapshot.collections,
  };

  const embeddedJson = safeJsonForHtmlScript(viewerPayload);

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>BNCC Central Database Backup Viewer — ${escapeHtml(snapshot.versionTag)}</title>
  <style>
    :root {
      --navy: #002147;
      --navy-deep: #020b18;
      --navy-card: #061830;
      --gold: #c5a059;
      --text: #f1f5f9;
      --muted: #94a3b8;
      --border: rgba(255, 255, 255, 0.12);
      --emerald: #34d399;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      background: var(--navy-deep);
      color: var(--text);
      line-height: 1.45;
    }
    .topbar {
      background: linear-gradient(135deg, #00152e 0%, #002147 100%);
      border-bottom: 2px solid rgba(197, 160, 89, 0.45);
      padding: 18px 24px;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }
    .brand h1 {
      margin: 0;
      font-size: 18px;
      font-weight: 800;
      letter-spacing: 0.02em;
      color: #ffffff;
    }
    .brand p {
      margin: 3px 0 0;
      font-size: 12px;
      color: var(--gold);
      font-weight: 600;
    }
    .meta-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(175px, 1fr));
      gap: 10px;
      padding: 16px 24px 0;
    }
    .meta-card {
      background: var(--navy-card);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 12px 14px;
    }
    .meta-label {
      font-size: 10px;
      text-transform: uppercase;
      letter-spacing: 0.12em;
      color: var(--muted);
      font-weight: 700;
    }
    .meta-value {
      margin-top: 4px;
      font-size: 14px;
      font-weight: 800;
      color: #ffffff;
      font-variant-numeric: tabular-nums;
      word-break: break-all;
    }
    .meta-value.gold { color: var(--gold); }
    .meta-value.mono { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 11px; }
    .layout {
      display: grid;
      grid-template-columns: 270px 1fr;
      gap: 16px;
      padding: 16px 24px 28px;
      align-items: start;
    }
    @media (max-width: 920px) {
      .layout { grid-template-columns: 1fr; padding: 14px; }
      .topbar, .meta-grid { padding-left: 14px; padding-right: 14px; }
    }
    .sidebar {
      background: var(--navy-card);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 10px;
      max-height: 75vh;
      overflow-y: auto;
    }
    .cat-title {
      font-size: 10px;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.14em;
      color: var(--gold);
      padding: 8px 8px 4px;
    }
    .col-btn {
      width: 100%;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      background: transparent;
      border: 1px solid transparent;
      color: #cbd5e1;
      padding: 8px 10px;
      border-radius: 9px;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      text-align: left;
    }
    .col-btn:hover { background: rgba(255, 255, 255, 0.05); color: #fff; }
    .col-btn.active {
      background: var(--gold);
      color: #00152e;
      font-weight: 800;
    }
    .col-count {
      font-family: ui-monospace, monospace;
      font-size: 11px;
      font-variant-numeric: tabular-nums;
      opacity: 0.9;
    }
    .main-panel {
      background: var(--navy-card);
      border: 1px solid var(--border);
      border-radius: 14px;
      overflow: hidden;
    }
    .toolbar {
      padding: 14px 16px;
      border-bottom: 1px solid var(--border);
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      background: rgba(2, 11, 24, 0.6);
    }
    .toolbar h2 {
      margin: 0;
      font-size: 15px;
      font-weight: 800;
      color: #fff;
    }
    .search-box {
      display: flex;
      align-items: center;
      gap: 8px;
      flex: 1;
      max-width: 420px;
    }
    .search-box input {
      width: 100%;
      padding: 8px 12px;
      border-radius: 9px;
      border: 1px solid var(--border);
      background: var(--navy-deep);
      color: #fff;
      font-size: 12px;
      outline: none;
    }
    .search-box input:focus { border-color: var(--gold); }
    .btn {
      background: rgba(255, 255, 255, 0.08);
      border: 1px solid var(--border);
      color: #fff;
      padding: 7px 12px;
      border-radius: 8px;
      font-size: 12px;
      font-weight: 700;
      cursor: pointer;
    }
    .btn.gold { background: var(--gold); color: #00152e; border-color: var(--gold); }
    .table-wrap {
      overflow-x: auto;
      max-height: 62vh;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 12px;
    }
    th {
      position: sticky;
      top: 0;
      background: #020b18;
      color: var(--gold);
      text-align: left;
      font-size: 10px;
      text-transform: uppercase;
      letter-spacing: 0.1em;
      padding: 10px 12px;
      border-bottom: 1px solid var(--border);
      white-space: nowrap;
    }
    td {
      padding: 9px 12px;
      border-bottom: 1px solid rgba(255, 255, 255, 0.06);
      vertical-align: top;
      max-width: 260px;
      word-break: break-word;
    }
    tr:hover td { background: rgba(255, 255, 255, 0.03); }
    .thumb {
      width: 34px;
      height: 34px;
      border-radius: 8px;
      object-fit: cover;
      border: 1px solid rgba(197, 160, 89, 0.4);
      background: #020b18;
    }
    .footer-bar {
      padding: 10px 16px;
      border-top: 1px solid var(--border);
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      font-size: 11px;
      color: var(--muted);
    }
    .modal-backdrop {
      position: fixed;
      inset: 0;
      background: rgba(0, 0, 0, 0.78);
      display: none;
      align-items: center;
      justify-content: center;
      padding: 16px;
      z-index: 50;
    }
    .modal-backdrop.open { display: flex; }
    .modal-card {
      background: var(--navy-card);
      border: 1px solid var(--gold);
      border-radius: 14px;
      max-width: 780px;
      width: 100%;
      max-height: 85vh;
      display: flex;
      flex-direction: column;
      overflow: hidden;
    }
    .modal-head {
      padding: 12px 16px;
      background: var(--navy-deep);
      border-bottom: 1px solid var(--border);
      display: flex;
      align-items: center;
      justify-content: space-between;
    }
    .modal-body {
      padding: 16px;
      overflow: auto;
      font-family: ui-monospace, monospace;
      font-size: 11.5px;
      white-space: pre-wrap;
      color: #e2e8f0;
    }
    @media print {
      .sidebar, .search-box, .btn, .footer-bar { display: none !important; }
      body { background: #fff; color: #000; }
      .main-panel, .meta-card { border: 1px solid #ccc; background: #fff; color: #000; }
      th { background: #eee; color: #000; }
    }
  </style>
</head>
<body>
  <header class="topbar">
    <div class="brand">
      <h1>CBCC BNCC PLATOON — CENTRAL DATABASE BACKUP VIEWER</h1>
      <p>Protected Offline-Ready Institutional Archive Snapshot (${escapeHtml(formatTriggerLabel(snapshot.backupType))})</p>
    </div>
    <div>
      <button type="button" class="btn gold" id="print-btn">Print View</button>
    </div>
  </header>

  <section class="meta-grid">
    <div class="meta-card">
      <div class="meta-label">Backup Version</div>
      <div class="meta-value gold">${escapeHtml(snapshot.versionTag)} (#${escapeHtml(snapshot.versionNumber)})</div>
    </div>
    <div class="meta-card">
      <div class="meta-label">Generated Timestamp</div>
      <div class="meta-value">${escapeHtml(snapshot.createdAt)}</div>
    </div>
    <div class="meta-card">
      <div class="meta-label">Total Authorized Records</div>
      <div class="meta-value">${escapeHtml(snapshot.totalRecords)}</div>
    </div>
    <div class="meta-card">
      <div class="meta-label">Created By</div>
      <div class="meta-value">${escapeHtml(snapshot.createdByName)}</div>
    </div>
    <div class="meta-card">
      <div class="meta-label">SHA-256 Integrity Checksum</div>
      <div class="meta-value mono">${escapeHtml(snapshot.checksum)}</div>
    </div>
  </section>

  <main class="layout">
    <aside class="sidebar" id="collection-sidebar"></aside>
    <section class="main-panel">
      <div class="toolbar">
        <div>
          <h2 id="active-title">Central Cadet Records</h2>
        </div>
        <div class="search-box">
          <input id="search-input" type="search" placeholder="Search any cadet number, name, phone, batch, or field..." />
        </div>
      </div>
      <div class="table-wrap">
        <table>
          <thead id="table-head"></thead>
          <tbody id="table-body"></tbody>
        </table>
      </div>
      <div class="footer-bar">
        <span id="status-text">Showing 0 records</span>
        <div style="display:flex;gap:8px;">
          <button type="button" class="btn" id="prev-page">Previous</button>
          <button type="button" class="btn" id="next-page">Next</button>
        </div>
      </div>
    </section>
  </main>

  <div class="modal-backdrop" id="inspect-modal">
    <div class="modal-card">
      <div class="modal-head">
        <strong id="modal-title" style="font-size:13px;color:#fff;">Record Details</strong>
        <button type="button" class="btn" id="modal-close">Close</button>
      </div>
      <pre class="modal-body" id="modal-body"></pre>
    </div>
  </div>

  <script id="backup-payload" type="application/json">${embeddedJson}</script>
  <script>
    (function () {
      var rawEl = document.getElementById("backup-payload");
      var payload = JSON.parse(rawEl ? rawEl.textContent : "{}");
      var defs = Array.isArray(payload.collectionDefs) ? payload.collectionDefs : [];
      var collections = payload.collections || {};
      var activeKey = defs.length ? defs[0].key : "centralRecords";
      var searchTerm = "";
      var page = 0;
      var pageSize = 60;

      var sidebar = document.getElementById("collection-sidebar");
      var titleEl = document.getElementById("active-title");
      var thead = document.getElementById("table-head");
      var tbody = document.getElementById("table-body");
      var statusEl = document.getElementById("status-text");
      var searchInput = document.getElementById("search-input");
      var prevBtn = document.getElementById("prev-page");
      var nextBtn = document.getElementById("next-page");
      var modal = document.getElementById("inspect-modal");
      var modalTitle = document.getElementById("modal-title");
      var modalBody = document.getElementById("modal-body");
      var modalClose = document.getElementById("modal-close");
      var printBtn = document.getElementById("print-btn");

      function isSafePhotoUrl(url) {
        if (typeof url !== "string") return false;
        var s = url.trim();
        if (!s) return false;
        return /^https?:\\/\\//i.test(s) || s.indexOf("/assets/") === 0 || s.indexOf("/api/media/") === 0 || /^data:image\\/(png|jpeg|jpg|webp|gif);base64,/i.test(s);
      }

      function pickPhoto(rec) {
        var cands = [rec.currentPhotoUrl, rec.photoUrl, rec.profilePhotoUrl, rec.originalPhotoUrl, rec.photoURL, rec.photo];
        for (var i = 0; i < cands.length; i++) {
          if (isSafePhotoUrl(cands[i])) return cands[i].trim();
        }
        return "";
      }

      function formatCell(val) {
        if (val === null || val === undefined || val === "") return "—";
        if (typeof val === "object") return JSON.stringify(val).slice(0, 90);
        var s = String(val);
        return s.length > 90 ? s.slice(0, 87) + "..." : s;
      }

      function pickColumns(rows) {
        var preferred = [
          "cadetNumber", "officialCadetNumber", "fullName", "fullNameEnglish", "displayName",
          "cadetNameEnglish", "name", "rank", "currentRank", "wing", "batch", "cadetStatus",
          "claimStatus", "status", "mobileNumber", "phone", "studentPhone", "emailAddress",
          "email", "dateOfBirth", "dob", "certificateType", "serialNumber", "action",
          "updatedAt", "createdAt", "timestamp"
        ];
        var found = [];
        for (var i = 0; i < preferred.length; i++) {
          var k = preferred[i];
          for (var j = 0; j < Math.min(rows.length, 25); j++) {
            if (rows[j] && rows[j][k] !== undefined && rows[j][k] !== "" && found.indexOf(k) === -1) {
              found.push(k);
              break;
            }
          }
          if (found.length >= 7) break;
        }
        if (found.length < 4 && rows[0]) {
          var keys = Object.keys(rows[0]);
          for (var m = 0; m < keys.length; m++) {
            if (found.indexOf(keys[m]) === -1 && keys[m].toLowerCase().indexOf("photo") === -1) {
              found.push(keys[m]);
            }
            if (found.length >= 6) break;
          }
        }
        return found;
      }

      function renderSidebar() {
        sidebar.textContent = "";
        var categories = [];
        defs.forEach(function (d) {
          if (categories.indexOf(d.category) === -1) categories.push(d.category);
        });
        categories.forEach(function (cat) {
          var catEl = document.createElement("div");
          catEl.className = "cat-title";
          catEl.textContent = cat;
          sidebar.appendChild(catEl);
          defs.filter(function (d) { return d.category === cat; }).forEach(function (def) {
            var rows = Array.isArray(collections[def.key]) ? collections[def.key] : [];
            var btn = document.createElement("button");
            btn.type = "button";
            btn.className = "col-btn" + (def.key === activeKey ? " active" : "");
            var lbl = document.createElement("span");
            lbl.textContent = def.label;
            var cnt = document.createElement("span");
            cnt.className = "col-count";
            cnt.textContent = String(rows.length);
            btn.appendChild(lbl);
            btn.appendChild(cnt);
            btn.addEventListener("click", function () {
              activeKey = def.key;
              page = 0;
              renderSidebar();
              renderTable();
            });
            sidebar.appendChild(btn);
          });
        });
      }

      function renderTable() {
        var def = defs.find(function (d) { return d.key === activeKey; }) || { label: activeKey };
        titleEl.textContent = def.label;
        var rows = Array.isArray(collections[activeKey]) ? collections[activeKey] : [];
        var q = searchTerm.trim().toLowerCase();
        var filtered = q ? rows.filter(function (r) {
          try { return JSON.stringify(r).toLowerCase().indexOf(q) !== -1; } catch (e) { return false; }
        }) : rows;

        var totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
        if (page >= totalPages) page = totalPages - 1;
        if (page < 0) page = 0;

        var slice = filtered.slice(page * pageSize, (page + 1) * pageSize);
        var cols = pickColumns(slice.length ? slice : rows);

        thead.textContent = "";
        var headTr = document.createElement("tr");
        var thPhoto = document.createElement("th");
        thPhoto.textContent = "Photo";
        headTr.appendChild(thPhoto);
        cols.forEach(function (c) {
          var th = document.createElement("th");
          th.textContent = c;
          headTr.appendChild(th);
        });
        var thAct = document.createElement("th");
        thAct.textContent = "Record";
        headTr.appendChild(thAct);
        thead.appendChild(headTr);

        tbody.textContent = "";
        if (!slice.length) {
          var emptyTr = document.createElement("tr");
          var emptyTd = document.createElement("td");
          emptyTd.colSpan = cols.length + 2;
          emptyTd.textContent = "No records found in this collection.";
          emptyTd.style.textAlign = "center";
          emptyTd.style.padding = "28px";
          emptyTr.appendChild(emptyTd);
          tbody.appendChild(emptyTr);
        } else {
          slice.forEach(function (rec, idx) {
            var tr = document.createElement("tr");
            var tdPhoto = document.createElement("td");
            var photoUrl = pickPhoto(rec);
            if (photoUrl) {
              var img = document.createElement("img");
              img.className = "thumb";
              img.src = photoUrl;
              img.alt = "Cadet";
              img.loading = "lazy";
              tdPhoto.appendChild(img);
            } else {
              tdPhoto.textContent = "—";
            }
            tr.appendChild(tdPhoto);

            cols.forEach(function (c) {
              var td = document.createElement("td");
              td.textContent = formatCell(rec[c]);
              tr.appendChild(td);
            });

            var tdBtn = document.createElement("td");
            var btn = document.createElement("button");
            btn.type = "button";
            btn.className = "btn";
            btn.textContent = "JSON";
            btn.addEventListener("click", function () {
              modalTitle.textContent = (def.label || activeKey) + " — Record #" + (page * pageSize + idx + 1);
              modalBody.textContent = JSON.stringify(rec, null, 2);
              modal.classList.add("open");
            });
            tdBtn.appendChild(btn);
            tr.appendChild(tdBtn);
            tbody.appendChild(tr);
          });
        }

        statusEl.textContent = "Showing " + slice.length + " of " + filtered.length + " matching records (Page " + (page + 1) + " of " + totalPages + ")";
        prevBtn.disabled = page <= 0;
        nextBtn.disabled = page >= totalPages - 1;
      }

      searchInput.addEventListener("input", function (e) {
        searchTerm = e.target.value || "";
        page = 0;
        renderTable();
      });
      prevBtn.addEventListener("click", function () { if (page > 0) { page--; renderTable(); } });
      nextBtn.addEventListener("click", function () { page++; renderTable(); });
      modalClose.addEventListener("click", function () { modal.classList.remove("open"); });
      modal.addEventListener("click", function (e) { if (e.target === modal) modal.classList.remove("open"); });
      printBtn.addEventListener("click", function () { window.print(); });

      renderSidebar();
      renderTable();
    })();
  </script>
</body>
</html>`;
}
