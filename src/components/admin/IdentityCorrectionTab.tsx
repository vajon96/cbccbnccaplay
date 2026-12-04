import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  CreditCard,
  History,
  Link2,
  Loader2,
  Lock,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Unlink,
  XCircle,
} from "lucide-react";
import type { IdentityCorrectionSearchResult } from "../../types/centralCadet";
import {
  adminLinkVerifiedAccount,
  adminReviewIdentityCorrectionRequest,
  adminSearchIdentityCorrections,
  adminSubmitIdentityReassignment,
  adminUnlinkIdentityAccount,
  adminUpdateIdentityProfileAndIdCard,
} from "../../services/centralCadetService";

interface IdentityCorrectionTabProps {
  currentActorUid?: string;
  onNotify?: (type: "success" | "error", text: string) => void;
  onChanged?: () => void | Promise<void>;
}

type CorrectionSubMode = "profile-id" | "unlink" | "link" | "high-risk";

export const IdentityCorrectionTab: React.FC<IdentityCorrectionTabProps> = ({
  currentActorUid,
  onNotify,
  onChanged,
}) => {
  const [searchInput, setSearchInput] = useState("");
  const [activeQuery, setActiveQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<IdentityCorrectionSearchResult | null>(null);
  const [busy, setBusy] = useState(false);

  const [subMode, setSubMode] = useState<CorrectionSubMode>("profile-id");

  // Mode 1: Profile Cadet No & ID Card Number
  const [editUserId, setEditUserId] = useState("");
  const [editCentralId, setEditCentralId] = useState("");
  const [newProfileNo, setNewProfileNo] = useState("");
  const [newIdCardNo, setNewIdCardNo] = useState("");
  const [editReason, setEditReason] = useState("");

  // Mode 2: Unlink Wrong Account
  const [unlinkCentralId, setUnlinkCentralId] = useState("");
  const [unlinkUserId, setUnlinkUserId] = useState("");
  const [unlinkReason, setUnlinkReason] = useState("");

  // Mode 3: Link Verified User to Unclaimed Central Record
  const [linkCentralId, setLinkCentralId] = useState("");
  const [linkUserId, setLinkUserId] = useState("");
  const [linkIdCard, setLinkIdCard] = useState("");
  const [linkReason, setLinkReason] = useState("");

  // Mode 4: High-risk Reassignment / Restricted Historical Number Edit (Dual-Admin Queue)
  const [highRiskType, setHighRiskType] = useState<"REASSIGN_NUMBER" | "HISTORICAL_NUMBER_EDIT">(
    "REASSIGN_NUMBER"
  );
  const [hrCentralId, setHrCentralId] = useState("");
  const [hrPrevUserId, setHrPrevUserId] = useState("");
  const [hrNewUserId, setHrNewUserId] = useState("");
  const [hrNewCadetNo, setHrNewCadetNo] = useState("");
  const [hrNewIdCard, setHrNewIdCard] = useState("");
  const [hrEvidenceRef, setHrEvidenceRef] = useState("");
  const [hrReason, setHrReason] = useState("");

  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});

  const loadResults = useCallback(async (q: string) => {
    setLoading(true);
    try {
      const res = await adminSearchIdentityCorrections(q);
      setData(res);
    } catch (err: any) {
      onNotify?.("error", err?.message || "Failed to load identity correction records.");
    } finally {
      setLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    void loadResults(activeQuery);
  }, [activeQuery, loadResults]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setActiveQuery(searchInput.trim());
  };

  const prefillProfileEdit = (opts: {
    userId?: string;
    centralRecordId?: string;
    profileNo?: string;
    idCardNumber?: string;
  }) => {
    setEditUserId(opts.userId || "");
    setEditCentralId(opts.centralRecordId || "");
    setNewProfileNo(opts.profileNo || "");
    setNewIdCardNo(opts.idCardNumber || "");
    setSubMode("profile-id");
  };

  const handleSaveProfileAndIdCard = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await adminUpdateIdentityProfileAndIdCard({
        userId: editUserId || undefined,
        centralRecordId: editCentralId || undefined,
        newProfileCadetNumber: newProfileNo.trim() || undefined,
        idCardNumber: newIdCardNo !== undefined ? newIdCardNo.trim() : undefined,
        reason: editReason.trim(),
      });
      onNotify?.("success", "Updated Current Profile Cadet Number & ID Card Number cleanly.");
      setEditReason("");
      await Promise.all([loadResults(activeQuery), onChanged?.()]);
    } catch (err: any) {
      onNotify?.("error", err?.message || "Failed to save profile identity correction.");
    } finally {
      setBusy(false);
    }
  };

  const handleUnlinkAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await adminUnlinkIdentityAccount({
        centralRecordId: unlinkCentralId || undefined,
        userId: unlinkUserId || undefined,
        reason: unlinkReason.trim(),
      });
      onNotify?.("success", "Unlinked mistaken account; Central Cadet record reset to UNCLAIMED.");
      setUnlinkReason("");
      await Promise.all([loadResults(activeQuery), onChanged?.()]);
    } catch (err: any) {
      onNotify?.("error", err?.message || "Failed to unlink account.");
    } finally {
      setBusy(false);
    }
  };

  const handleLinkVerifiedUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await adminLinkVerifiedAccount({
        centralRecordId: linkCentralId,
        userId: linkUserId,
        idCardNumber: linkIdCard.trim() || undefined,
        reason: linkReason.trim(),
      });
      onNotify?.("success", "Linked verified user to historical Cadet record with original photo sync.");
      setLinkReason("");
      await Promise.all([loadResults(activeQuery), onChanged?.()]);
    } catch (err: any) {
      onNotify?.("error", err?.message || "Failed to link verified account.");
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitHighRisk = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await adminSubmitIdentityReassignment({
        requestType: highRiskType,
        centralRecordId: hrCentralId || undefined,
        previousUserId: hrPrevUserId || undefined,
        newUserId: hrNewUserId || undefined,
        newCadetNumber: hrNewCadetNo.trim() || undefined,
        newIdCardNumber: hrNewIdCard.trim() || undefined,
        reason: hrReason.trim(),
        evidenceRef: hrEvidenceRef.trim() || undefined,
      });
      onNotify?.("success", res.message || "Queued high-risk correction for second admin approval.");
      setHrReason("");
      setHrEvidenceRef("");
      await Promise.all([loadResults(activeQuery), onChanged?.()]);
    } catch (err: any) {
      onNotify?.("error", err?.message || "Failed to submit high-risk request.");
    } finally {
      setBusy(false);
    }
  };

  const handleReviewRequest = async (reqId: string, decision: "approve" | "reject") => {
    setBusy(true);
    try {
      await adminReviewIdentityCorrectionRequest(reqId, decision, reviewNotes[reqId] || "");
      onNotify?.(
        "success",
        decision === "approve"
          ? "Dual-admin correction approved and applied."
          : "High-risk identity correction rejected."
      );
      await Promise.all([loadResults(activeQuery), onChanged?.()]);
    } catch (err: any) {
      onNotify?.("error", err?.message || "Failed to review request.");
    } finally {
      setBusy(false);
    }
  };

  const centralRecords = data?.centralRecords || [];
  const cadetProfiles = data?.cadetProfiles || [];
  const users = data?.users || [];
  const pendingRequests = data?.pendingRequests || [];
  const history = data?.history || [];
  const conflicts = data?.conflicts || [];

  const unclaimedCentral = centralRecords.filter((r) => r.claimStatus !== "CLAIMED");

  return (
    <div className="space-y-6 text-xs text-slate-100">
      {/* Search Bar */}
      <form
        onSubmit={handleSearchSubmit}
        className="bg-[#061830] border border-white/10 rounded-2xl p-4 flex flex-wrap items-center gap-3"
      >
        <div className="relative flex-1 min-w-[260px]">
          <Search size={15} className="absolute left-3.5 top-2.5 text-slate-400" />
          <input
            type="text"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search by Cadet No., Name, Ex-Cadet No., or ID Card No..."
            className="w-full pl-10 pr-4 py-2 rounded-xl bg-[#020B18] border border-white/15 text-white placeholder-slate-500 outline-none focus:border-[#C5A059]"
          />
        </div>
        <button
          type="submit"
          disabled={loading}
          className="px-4 py-2 rounded-xl bg-[#C5A059] hover:bg-[#d5b16a] text-[#002147] font-extrabold cursor-pointer disabled:opacity-50"
        >
          Search Records
        </button>
        <button
          type="button"
          onClick={() => void loadResults(activeQuery)}
          disabled={loading}
          className="px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 font-bold flex items-center gap-1.5 cursor-pointer"
        >
          <RefreshCw size={13} className={loading ? "animate-spin" : ""} /> Refresh
        </button>
      </form>

      {/* Conflict Alert Banner */}
      {conflicts.length > 0 && (
        <div className="bg-rose-950/45 border border-rose-500/40 rounded-2xl p-4 space-y-2">
          <div className="flex items-center gap-2 font-extrabold text-rose-200">
            <AlertTriangle size={16} className="text-rose-400" />
            <span>Detected Number &amp; ID Card Conflicts ({conflicts.length})</span>
          </div>
          <div className="space-y-1 text-[11px] text-rose-100/90">
            {conflicts.map((c, idx) => (
              <div key={`${c.cadetNumber}-${c.idCardNumber || idx}-${idx}`} className="font-mono">
                • <strong className="text-white">{c.cadetNumber || c.idCardNumber}</strong>: {c.issue}{" "}
                <span className="text-rose-200/80">({c.affectedIds.join(", ")})</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Historical Owner vs Current Profile Assignment Table */}
      <div className="bg-[#061830] border border-white/10 rounded-2xl overflow-hidden">
        <div className="px-5 py-3.5 bg-[#020B18] border-b border-white/10 flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-extrabold text-white flex items-center gap-2">
            <CreditCard size={15} className="text-[#C5A059]" />
            Official Historical Record vs. Current Profile &amp; ID Card Mapping
          </h3>
          <span className="text-[11px] text-slate-400 font-mono">
            {centralRecords.length} central · {cadetProfiles.length} profiles
          </span>
        </div>

        {loading ? (
          <div className="p-10 flex items-center justify-center gap-2 text-slate-300">
            <Loader2 size={18} className="animate-spin text-[#C5A059]" />
            <span>Searching identity assignments...</span>
          </div>
        ) : centralRecords.length === 0 && cadetProfiles.length === 0 ? (
          <div className="p-8 text-center text-slate-400">
            No historical or profile Cadet records matched your search.
          </div>
        ) : (
          <div className="overflow-x-auto max-h-80 overflow-y-auto">
            <table className="w-full text-left border-collapse">
              <thead className="bg-[#020B18] text-[10px] uppercase tracking-wider text-slate-400 sticky top-0">
                <tr>
                  <th className="px-4 py-2.5">Historical Owner (Immutable Base)</th>
                  <th className="px-4 py-2.5">Current Assigned Account &amp; Profile No.</th>
                  <th className="px-4 py-2.5">ID Card Number</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5 text-right">Quick Select</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10 text-[11px]">
                {centralRecords.map((rec) => {
                  const prof = rec.claimedByUserId
                    ? cadetProfiles.find((p) => p.userId === rec.claimedByUserId)
                    : undefined;
                  const offNo = rec.officialCadetNumber || rec.cadetNumber;
                  const profNo =
                    prof?.currentProfileCadetNumber ||
                    prof?.cadetNumber ||
                    rec.linkedProfileCadetNumber ||
                    "—";
                  const idCard = prof?.idCardNumber || rec.idCardNumber || "";
                  return (
                    <tr key={rec.internalRecordId} className="hover:bg-white/[0.03]">
                      <td className="px-4 py-2.5">
                        <p className="font-bold text-white">{rec.fullName}</p>
                        <p className="font-mono text-[#C5A059]">
                          Official No: {offNo}{" "}
                          <span className="text-slate-500">({rec.internalRecordId})</span>
                        </p>
                      </td>
                      <td className="px-4 py-2.5">
                        {rec.claimedByUserId ? (
                          <>
                            <p className="font-bold text-emerald-300">
                              {prof?.fullNameEnglish || rec.claimedByPermanentUserId || rec.claimedByUserId}
                            </p>
                            <p className="font-mono text-slate-300">
                              Profile No: {profNo} · UID: {rec.claimedByPermanentUserId || rec.claimedByUserId}
                            </p>
                          </>
                        ) : (
                          <span className="text-slate-400 italic">Unclaimed Historical Record</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 font-mono">
                        {idCard ? (
                          <span className="px-2 py-0.5 rounded bg-sky-500/15 text-sky-200 border border-sky-500/30 font-bold">
                            {idCard}
                          </span>
                        ) : (
                          <span className="text-slate-500">Not Assigned</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 font-mono">{rec.claimStatus}</td>
                      <td className="px-4 py-2.5 text-right whitespace-nowrap space-x-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            prefillProfileEdit({
                              userId: rec.claimedByUserId || undefined,
                              centralRecordId: rec.internalRecordId,
                              profileNo: profNo !== "—" ? profNo : offNo,
                              idCardNumber: idCard,
                            })
                          }
                          className="px-2.5 py-1 rounded bg-[#C5A059]/20 hover:bg-[#C5A059] text-[#C5A059] hover:text-[#002147] font-bold cursor-pointer"
                        >
                          Edit No. / ID Card
                        </button>
                        {rec.claimedByUserId ? (
                          <button
                            type="button"
                            onClick={() => {
                              setUnlinkCentralId(rec.internalRecordId);
                              setUnlinkUserId(rec.claimedByUserId || "");
                              setSubMode("unlink");
                            }}
                            className="px-2 py-1 rounded bg-rose-500/15 hover:bg-rose-500/30 text-rose-300 font-bold cursor-pointer"
                          >
                            Unlink
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setLinkCentralId(rec.internalRecordId);
                              setLinkIdCard(idCard);
                              setSubMode("link");
                            }}
                            className="px-2 py-1 rounded bg-emerald-500/15 hover:bg-emerald-500/30 text-emerald-300 font-bold cursor-pointer"
                          >
                            Link User
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {cadetProfiles
                  .filter((p) => !centralRecords.some((r) => r.claimedByUserId === p.userId))
                  .map((p) => (
                    <tr key={p.userId} className="hover:bg-white/[0.03]">
                      <td className="px-4 py-2.5 text-slate-400">
                        Standalone Profile (No Central Archive Link)
                      </td>
                      <td className="px-4 py-2.5">
                        <p className="font-bold text-white">{p.fullNameEnglish}</p>
                        <p className="font-mono text-[#C5A059]">
                          Profile No: {p.currentProfileCadetNumber || p.cadetNumber} · UID: {p.permanentUserId}
                        </p>
                      </td>
                      <td className="px-4 py-2.5 font-mono text-sky-200">
                        {p.idCardNumber || <span className="text-slate-500">Not Assigned</span>}
                      </td>
                      <td className="px-4 py-2.5">{p.cadetStatus}</td>
                      <td className="px-4 py-2.5 text-right space-x-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            prefillProfileEdit({
                              userId: p.userId,
                              centralRecordId: p.centralRecordId,
                              profileNo: p.currentProfileCadetNumber || p.cadetNumber,
                              idCardNumber: p.idCardNumber,
                            })
                          }
                          className="px-2.5 py-1 rounded bg-[#C5A059]/20 hover:bg-[#C5A059] text-[#C5A059] hover:text-[#002147] font-bold cursor-pointer"
                        >
                          Edit No. / ID Card
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setHrPrevUserId(p.userId);
                            setHrNewCadetNo(p.currentProfileCadetNumber || p.cadetNumber);
                            setHighRiskType("REASSIGN_NUMBER");
                            setSubMode("high-risk");
                          }}
                          className="px-2 py-1 rounded bg-purple-500/20 hover:bg-purple-500/35 text-purple-200 font-bold cursor-pointer"
                        >
                          Reassign
                        </button>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Action Workspace Sub-Tabs */}
      <div className="bg-[#061830] border border-white/10 rounded-2xl p-5 space-y-5">
        <div className="flex flex-wrap gap-2 border-b border-white/10 pb-3">
          {[
            { id: "profile-id", label: "1. Edit Profile No. & ID Card", icon: CreditCard },
            { id: "unlink", label: "2. Unlink Mistaken Account", icon: Unlink },
            { id: "link", label: "3. Link Verified User", icon: Link2 },
            { id: "high-risk", label: "4. High-Risk Reassignment & Historical No. Edit", icon: ShieldAlert },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSubMode(item.id as CorrectionSubMode)}
                className={`px-3.5 py-2 rounded-xl font-bold flex items-center gap-1.5 cursor-pointer border ${
                  subMode === item.id
                    ? "bg-[#C5A059] text-[#002147] border-[#C5A059]"
                    : "bg-[#020B18] text-slate-300 border-white/10 hover:text-white"
                }`}
              >
                <Icon size={14} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        {/* Sub-Mode 1 */}
        {subMode === "profile-id" && (
          <form onSubmit={handleSaveProfileAndIdCard} className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block font-bold text-slate-300 mb-1">Cadet User UID</label>
              <select
                value={editUserId}
                onChange={(e) => setEditUserId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-white"
              >
                <option value="">-- Optional if Central Record chosen --</option>
                {cadetProfiles.map((p) => (
                  <option key={p.userId} value={p.userId}>
                    {p.fullNameEnglish} ({p.cadetNumber})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-bold text-slate-300 mb-1">Historical Record ID</label>
              <select
                value={editCentralId}
                onChange={(e) => setEditCentralId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-white"
              >
                <option value="">-- Optional if Profile chosen --</option>
                {centralRecords.map((r) => (
                  <option key={r.internalRecordId} value={r.internalRecordId}>
                    {r.fullName} ({r.officialCadetNumber || r.cadetNumber})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-bold text-slate-300 mb-1">
                New Current Profile Cadet No.
              </label>
              <input
                type="text"
                value={newProfileNo}
                onChange={(e) => setNewProfileNo(e.target.value)}
                placeholder="Leave blank to keep existing"
                className="w-full px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-white font-mono"
              />
            </div>
            <div>
              <label className="block font-bold text-slate-300 mb-1">ID Card Number</label>
              <input
                type="text"
                value={newIdCardNo}
                onChange={(e) => setNewIdCardNo(e.target.value)}
                placeholder="e.g., CBCC-ID-2026-014"
                className="w-full px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-white font-mono"
              />
            </div>
            <div className="sm:col-span-2 lg:col-span-3">
              <label className="block font-bold text-slate-300 mb-1">Correction Reason *</label>
              <input
                type="text"
                required
                value={editReason}
                onChange={(e) => setEditReason(e.target.value)}
                placeholder="Reason for updating Current Profile Cadet Number or ID Card Number..."
                className="w-full px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-white"
              />
            </div>
            <div className="flex items-end">
              <button
                type="submit"
                disabled={busy}
                className="w-full py-2.5 px-4 rounded-xl bg-[#C5A059] hover:bg-[#d5b16a] text-[#002147] font-extrabold cursor-pointer disabled:opacity-50"
              >
                Save Identity Update
              </button>
            </div>
          </form>
        )}

        {/* Sub-Mode 2 */}
        {subMode === "unlink" && (
          <form onSubmit={handleUnlinkAccount} className="grid sm:grid-cols-3 gap-3">
            <div>
              <label className="block font-bold text-slate-300 mb-1">Claimed Central Record</label>
              <select
                value={unlinkCentralId}
                onChange={(e) => {
                  const rid = e.target.value;
                  setUnlinkCentralId(rid);
                  const found = centralRecords.find((r) => r.internalRecordId === rid);
                  if (found?.claimedByUserId) setUnlinkUserId(found.claimedByUserId);
                }}
                className="w-full px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-white"
              >
                <option value="">-- Select Central Record --</option>
                {centralRecords
                  .filter((r) => r.claimedByUserId)
                  .map((r) => (
                    <option key={r.internalRecordId} value={r.internalRecordId}>
                      {r.fullName} ({r.officialCadetNumber || r.cadetNumber}) → {r.claimedByPermanentUserId || r.claimedByUserId}
                    </option>
                  ))}
              </select>
            </div>
            <div>
              <label className="block font-bold text-slate-300 mb-1">Linked User UID</label>
              <input
                type="text"
                value={unlinkUserId}
                onChange={(e) => setUnlinkUserId(e.target.value)}
                placeholder="Firebase / Portal UID"
                className="w-full px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-white font-mono"
              />
            </div>
            <div>
              <label className="block font-bold text-slate-300 mb-1">Unlink Reason *</label>
              <input
                type="text"
                required
                value={unlinkReason}
                onChange={(e) => setUnlinkReason(e.target.value)}
                placeholder="Reason for disconnecting wrong user..."
                className="w-full px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-white"
              />
            </div>
            <div className="sm:col-span-3 flex justify-end">
              <button
                type="submit"
                disabled={busy}
                className="px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Unlink size={14} /> Unlink Account &amp; Preserve Historical Record
              </button>
            </div>
          </form>
        )}

        {/* Sub-Mode 3 */}
        {subMode === "link" && (
          <form onSubmit={handleLinkVerifiedUser} className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block font-bold text-slate-300 mb-1">Unclaimed Historical Record *</label>
              <select
                required
                value={linkCentralId}
                onChange={(e) => setLinkCentralId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-white"
              >
                <option value="">-- Select Historical Record --</option>
                {unclaimedCentral.map((r) => (
                  <option key={r.internalRecordId} value={r.internalRecordId}>
                    {r.fullName} ({r.officialCadetNumber || r.cadetNumber})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-bold text-slate-300 mb-1">Verified User Account *</label>
              <select
                required
                value={linkUserId}
                onChange={(e) => setLinkUserId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-white"
              >
                <option value="">-- Select Registered User --</option>
                {users.map((u) => (
                  <option key={u.uid} value={u.uid}>
                    {u.displayName} ({u.email || u.uid})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-bold text-slate-300 mb-1">Assign ID Card Number</label>
              <input
                type="text"
                value={linkIdCard}
                onChange={(e) => setLinkIdCard(e.target.value)}
                placeholder="Optional ID card number"
                className="w-full px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-white font-mono"
              />
            </div>
            <div>
              <label className="block font-bold text-slate-300 mb-1">Link Verification Reason *</label>
              <input
                type="text"
                required
                value={linkReason}
                onChange={(e) => setLinkReason(e.target.value)}
                placeholder="Matched institutional register..."
                className="w-full px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-white"
              />
            </div>
            <div className="sm:col-span-2 lg:col-span-4 flex justify-end">
              <button
                type="submit"
                disabled={busy}
                className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Link2 size={14} /> Link Verified User &amp; Sync Historical Photo
              </button>
            </div>
          </form>
        )}

        {/* Sub-Mode 4 */}
        {subMode === "high-risk" && (
          <form onSubmit={handleSubmitHighRisk} className="space-y-4">
            <div className="p-3 rounded-xl bg-purple-950/35 border border-purple-500/35 text-[11px] text-purple-100 flex items-start gap-2">
              <Lock size={15} className="text-purple-300 shrink-0 mt-0.5" />
              <span>
                Reassigning a Cadet Number from User A to User B or modifying an Official Historical Cadet Number requires{" "}
                <strong>independent Dual-Admin Approval</strong>. The requesting administrator cannot approve their own request.
              </span>
            </div>

            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <div>
                <label className="block font-bold text-slate-300 mb-1">Correction Type *</label>
                <select
                  value={highRiskType}
                  onChange={(e) => setHighRiskType(e.target.value as any)}
                  className="w-full px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-white"
                >
                  <option value="REASSIGN_NUMBER">Reassign Cadet No. (User A → User B)</option>
                  <option value="HISTORICAL_NUMBER_EDIT">Edit Official Historical Number (Restricted)</option>
                </select>
              </div>
              <div>
                <label className="block font-bold text-slate-300 mb-1">Central Historical Record</label>
                <select
                  value={hrCentralId}
                  onChange={(e) => setHrCentralId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-white"
                >
                  <option value="">-- Optional for standalone profile --</option>
                  {centralRecords.map((r) => (
                    <option key={r.internalRecordId} value={r.internalRecordId}>
                      {r.fullName} ({r.officialCadetNumber || r.cadetNumber})
                    </option>
                  ))}
                </select>
              </div>
              {highRiskType === "REASSIGN_NUMBER" && (
                <>
                  <div>
                    <label className="block font-bold text-slate-300 mb-1">Current Holder (User A) *</label>
                    <select
                      required
                      value={hrPrevUserId}
                      onChange={(e) => setHrPrevUserId(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-white"
                    >
                      <option value="">-- Select Current Cadet --</option>
                      {cadetProfiles.map((p) => (
                        <option key={p.userId} value={p.userId}>
                          {p.fullNameEnglish} ({p.cadetNumber})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-bold text-slate-300 mb-1">Verified Recipient (User B) *</label>
                    <select
                      required
                      value={hrNewUserId}
                      onChange={(e) => setHrNewUserId(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-white"
                    >
                      <option value="">-- Select Recipient User --</option>
                      {users.map((u) => (
                        <option key={u.uid} value={u.uid}>
                          {u.displayName} ({u.email || u.uid})
                        </option>
                      ))}
                    </select>
                  </div>
                </>
              )}
              <div>
                <label className="block font-bold text-slate-300 mb-1">
                  {highRiskType === "HISTORICAL_NUMBER_EDIT"
                    ? "Corrected Official Cadet No. *"
                    : "Cadet No. to Reassign"}
                </label>
                <input
                  type="text"
                  required={highRiskType === "HISTORICAL_NUMBER_EDIT"}
                  value={hrNewCadetNo}
                  onChange={(e) => setHrNewCadetNo(e.target.value)}
                  placeholder="e.g., 24154399"
                  className="w-full px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-white font-mono"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-300 mb-1">New ID Card Number (Optional)</label>
                <input
                  type="text"
                  value={hrNewIdCard}
                  onChange={(e) => setHrNewIdCard(e.target.value)}
                  placeholder="Optional updated ID Card"
                  className="w-full px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-white font-mono"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-300 mb-1">
                  Document / Evidence Ref {highRiskType === "HISTORICAL_NUMBER_EDIT" ? "*" : ""}
                </label>
                <input
                  type="text"
                  required={highRiskType === "HISTORICAL_NUMBER_EDIT"}
                  value={hrEvidenceRef}
                  onChange={(e) => setHrEvidenceRef(e.target.value)}
                  placeholder="Register Book / Order Sheet Ref..."
                  className="w-full px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-white"
                />
              </div>
              <div className="sm:col-span-2 lg:col-span-3">
                <label className="block font-bold text-slate-300 mb-1">Detailed Reason *</label>
                <input
                  type="text"
                  required
                  value={hrReason}
                  onChange={(e) => setHrReason(e.target.value)}
                  placeholder="Explain why high-risk reassignment or historical record edit is required..."
                  className="w-full px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-white"
                />
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={busy}
                className="px-5 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <ShieldCheck size={14} /> Submit for Second-Admin Approval
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Pending Dual-Admin Approval Queue */}
      <div className="bg-[#061830] border border-white/10 rounded-2xl p-5 space-y-3">
        <h3 className="font-extrabold text-white flex items-center gap-2">
          <ShieldCheck size={16} className="text-[#C5A059]" />
          Dual-Admin Identity Correction Approval Queue ({pendingRequests.length})
        </h3>
        {pendingRequests.length === 0 ? (
          <p className="text-slate-400">No high-risk number reassignment or historical edit requests waiting.</p>
        ) : (
          <div className="space-y-3">
            {pendingRequests.map((reqItem) => {
              const isSelfRequest =
                Boolean(currentActorUid) && reqItem.requestedByUid === currentActorUid;
              return (
                <div
                  key={reqItem.id}
                  className="p-4 rounded-xl bg-[#020B18] border border-amber-500/30 space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="px-2 py-0.5 rounded bg-purple-500/20 text-purple-200 border border-purple-500/30 font-mono text-[10px] font-bold">
                        {reqItem.requestType}
                      </span>
                      <span className="font-mono font-bold text-[#C5A059]">
                        {reqItem.previousCadetNumber} <ArrowRight size={11} className="inline" />{" "}
                        {reqItem.newCadetNumber}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-200 text-[10px] font-bold">
                        {reqItem.status}
                      </span>
                    </div>
                    <span className="font-mono text-[10px] text-slate-400">
                      Requested by {reqItem.requestedByName} ({new Date(reqItem.requestedAt).toLocaleString()})
                    </span>
                  </div>

                  <p className="text-slate-200">{reqItem.reason}</p>
                  {reqItem.evidenceRef && (
                    <p className="text-[11px] font-mono text-sky-300">Evidence: {reqItem.evidenceRef}</p>
                  )}
                  {(reqItem.previousUserId || reqItem.newUserId) && (
                    <p className="text-[11px] text-slate-400">
                      User Transfer: {reqItem.previousUserName || reqItem.previousUserId || "—"} →{" "}
                      {reqItem.newUserName || reqItem.newUserId || "—"}
                    </p>
                  )}

                  {reqItem.status === "PENDING_SECOND_APPROVAL" && (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <input
                        type="text"
                        value={reviewNotes[reqItem.id] || ""}
                        onChange={(e) =>
                          setReviewNotes((prev) => ({ ...prev, [reqItem.id]: e.target.value }))
                        }
                        placeholder="Review decision note..."
                        className="flex-1 min-w-[180px] px-3 py-1.5 rounded-lg bg-[#061830] border border-white/15 text-white"
                      />
                      <button
                        type="button"
                        disabled={busy || isSelfRequest}
                        title={
                          isSelfRequest
                            ? "Dual-admin rule: you cannot approve your own request"
                            : "Approve & Execute Correction"
                        }
                        onClick={() => void handleReviewRequest(reqItem.id, "approve")}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                      >
                        <CheckCircle2 size={13} />
                        <span>{isSelfRequest ? "Awaiting 2nd Admin" : "Approve & Execute"}</span>
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleReviewRequest(reqItem.id, "reject")}
                        className="px-3 py-1.5 rounded-lg bg-rose-600/80 hover:bg-rose-600 text-white font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-45"
                      >
                        <XCircle size={13} /> Reject
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Immutable Identity & Number Change History */}
      <div className="bg-[#061830] border border-white/10 rounded-2xl p-5 space-y-3">
        <h3 className="font-extrabold text-white flex items-center gap-2">
          <History size={16} className="text-[#C5A059]" />
          Immutable Identity, Cadet Number &amp; ID Card Change Log ({history.length})
        </h3>
        {history.length === 0 ? (
          <p className="text-slate-400">No Cadet number or ID card corrections recorded yet.</p>
        ) : (
          <div className="space-y-1.5 max-h-64 overflow-y-auto text-[11px]">
            {history.map((h) => (
              <div
                key={h.id}
                className="p-3 rounded-xl bg-[#020B18] border border-white/10 flex flex-wrap items-center justify-between gap-2"
              >
                <div>
                  <span className="px-1.5 py-0.5 rounded bg-white/10 text-[9px] font-mono mr-2 text-slate-200">
                    {h.actionType || "PROFILE_NUMBER_EDIT"}
                  </span>
                  <strong className="font-mono text-[#C5A059]">
                    {h.previousProfileCadetNumber} → {h.newProfileCadetNumber}
                  </strong>
                  {(h.previousIdCardNumber || h.newIdCardNumber) && (
                    <span className="ml-2 font-mono text-sky-300">
                      (ID Card: {h.previousIdCardNumber || "None"} → {h.newIdCardNumber || "Cleared"})
                    </span>
                  )}
                  <p className="text-slate-300 mt-0.5">
                    {h.changeReason} · Changed by {h.changedBy}
                    {h.approvedBy ? ` · 2nd Approval: ${h.approvedBy}` : ""}
                  </p>
                </div>
                <span className="font-mono text-[10px] text-slate-400">
                  {new Date(h.changedAt).toLocaleString()}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
