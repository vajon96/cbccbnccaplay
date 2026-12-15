import React, { useState } from "react";
import { Check, FileText, Lock, Plus, Save, Settings, Trash2, Upload } from "lucide-react";
import { DOCUMENT_TYPE_CONFIGS } from "../../../lib/noticeDefaults";
import type {
  NoticeSettingsConfig,
  NoticeTemplateRecord,
} from "../../../types/noticeStudio";

interface NoticeTemplatesViewProps {
  templates: NoticeTemplateRecord[];
  isSuperAdmin: boolean;
  onUseTemplate: (tpl: NoticeTemplateRecord) => void;
  onDeleteTemplate: (id: string) => Promise<void>;
}

export function NoticeTemplatesView({
  templates,
  isSuperAdmin,
  onUseTemplate,
  onDeleteTemplate,
}: NoticeTemplatesViewProps) {
  const [filterType, setFilterType] = useState<string>("All");

  const filtered = templates.filter(
    (t) => filterType === "All" || t.documentType === filterType
  );

  return (
    <div className="space-y-6">
      <div className="bg-[#041428] border border-white/10 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="text-lg font-extrabold text-white">Notice & Document Templates</h3>
          <p className="text-xs text-slate-300 mt-0.5">
            Select from all 13 official BNCC document structures or custom saved templates to launch a new document immediately.
          </p>
        </div>
        <select
          value={filterType}
          onChange={(e) => setFilterType(e.target.value)}
          className="px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-xs text-white"
        >
          <option value="All">All Document Types</option>
          {DOCUMENT_TYPE_CONFIGS.map((d) => (
            <option key={d.type} value={d.type}>
              {d.type}
            </option>
          ))}
        </select>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {filtered.map((tpl) => (
          <div
            key={tpl.id}
            className="bg-[#041428] border border-white/10 rounded-2xl p-5 flex flex-col justify-between gap-4 hover:border-[#C5A059]/40 transition-colors"
          >
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-[#C5A059]">
                  {tpl.documentType}
                </span>
                <span className="text-[10px] font-semibold text-slate-400">
                  {tpl.isBuiltIn ? "Official Built-In" : "Custom Saved"}
                </span>
              </div>
              <h4 className="text-sm font-bold text-white">{tpl.name}</h4>
              <p className="text-xs text-slate-300 leading-relaxed">
                {tpl.description || `${tpl.sections.length} section(s) · ${tpl.docSettings.pageSize} ${tpl.docSettings.orientation}`}
              </p>
            </div>

            <div className="flex items-center gap-2 pt-2 border-t border-white/10">
              <button
                type="button"
                onClick={() => onUseTemplate(tpl)}
                className="flex-1 py-2 px-3 rounded-xl bg-[#C5A059] hover:bg-[#d6b36c] text-[#002147] text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Plus size={14} /> Use Template
              </button>
              {!tpl.isBuiltIn && isSuperAdmin && (
                <button
                  type="button"
                  onClick={() => void onDeleteTemplate(tpl.id)}
                  aria-label={`Delete template ${tpl.name}`}
                  className="p-2 rounded-xl bg-rose-500/15 hover:bg-rose-600 text-rose-200 hover:text-white cursor-pointer"
                >
                  <Trash2 size={14} />
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

interface NoticeSettingsViewProps {
  settings: NoticeSettingsConfig;
  isSuperAdmin: boolean;
  onSaveSettings: (next: NoticeSettingsConfig) => Promise<void>;
}

export function NoticeSettingsView({
  settings,
  isSuperAdmin,
  onSaveSettings,
}: NoticeSettingsViewProps) {
  const [form, setForm] = useState<NoticeSettingsConfig>(settings);
  const [saving, setSaving] = useState(false);

  const handleImageUpload = (
    e: React.ChangeEvent<HTMLInputElement>,
    field: "collegeLogoUrl" | "bnccLogoUrl" | "watermarkUrl" | "signatureUrl"
  ) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !file.type.startsWith("image/")) return;
    const reader = new FileReader();
    reader.onload = () => {
      setForm((prev) => ({ ...prev, [field]: String(reader.result || "") }));
    };
    reader.readAsDataURL(file);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSuperAdmin) return;
    setSaving(true);
    try {
      await onSaveSettings(form);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <div className="bg-[#041428] border border-white/10 rounded-2xl p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#C5A059]/20 text-[#C5A059] flex items-center justify-center">
            <Settings size={20} />
          </div>
          <div>
            <h3 className="text-lg font-extrabold text-white">BNCC Official Pad & Notice Settings</h3>
            <p className="text-xs text-slate-300">
              Configure official pad header lines, logos, watermark opacity, PUO signature, footer motto, and memo number prefix.
            </p>
          </div>
        </div>
        {!isSuperAdmin && (
          <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-200 text-xs font-semibold">
            <Lock size={14} /> Only Super Admin can modify Notice Pad settings
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Pad Header & Footer Copy */}
        <div className="bg-[#041428] border border-white/10 rounded-2xl p-5 space-y-4">
          <h4 className="text-xs font-extrabold uppercase tracking-wider text-[#C5A059]">
            Official Pad Header & Footer
          </h4>

          <div className="space-y-3 text-xs">
            <div>
              <label className="block text-slate-300 mb-1">Heading Line 1 (Red Bold)</label>
              <input
                type="text"
                disabled={!isSuperAdmin}
                value={form.organizationLine1}
                onChange={(e) => setForm({ ...form, organizationLine1: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-white disabled:opacity-60"
              />
            </div>
            <div>
              <label className="block text-slate-300 mb-1">Heading Line 2 (Institution)</label>
              <input
                type="text"
                disabled={!isSuperAdmin}
                value={form.organizationLine2}
                onChange={(e) => setForm({ ...form, organizationLine2: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-white disabled:opacity-60"
              />
            </div>
            <div>
              <label className="block text-slate-300 mb-1">Heading Line 3 (Platoon / Wing)</label>
              <input
                type="text"
                disabled={!isSuperAdmin}
                value={form.organizationLine3}
                onChange={(e) => setForm({ ...form, organizationLine3: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-white disabled:opacity-60"
              />
            </div>
            <div>
              <label className="block text-slate-300 mb-1">Heading Line 4 (Location)</label>
              <input
                type="text"
                disabled={!isSuperAdmin}
                value={form.organizationLine4}
                onChange={(e) => setForm({ ...form, organizationLine4: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-white disabled:opacity-60"
              />
            </div>
            <div>
              <label className="block text-slate-300 mb-1">Contact Email Line</label>
              <input
                type="text"
                disabled={!isSuperAdmin}
                value={form.contactEmailLine}
                onChange={(e) => setForm({ ...form, contactEmailLine: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-white disabled:opacity-60"
              />
            </div>
            <div>
              <label className="block text-slate-300 mb-1">Bottom Footer Motto</label>
              <input
                type="text"
                disabled={!isSuperAdmin}
                value={form.footerMotto}
                onChange={(e) => setForm({ ...form, footerMotto: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-white disabled:opacity-60"
              />
            </div>
            <div>
              <label className="block text-slate-300 mb-1">Memo Prefix Base</label>
              <input
                type="text"
                disabled={!isSuperAdmin}
                value={form.memoPrefixBase}
                onChange={(e) => setForm({ ...form, memoPrefixBase: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-white font-mono disabled:opacity-60"
              />
            </div>
          </div>
        </div>

        {/* Signatory, Logos & Watermark */}
        <div className="bg-[#041428] border border-white/10 rounded-2xl p-5 space-y-4">
          <h4 className="text-xs font-extrabold uppercase tracking-wider text-[#C5A059]">
            Logos, Watermark & Signatory Authority
          </h4>

          <div className="grid grid-cols-2 gap-3 text-xs">
            <div>
              <label className="block text-slate-300 mb-1">Title Prefix</label>
              <input
                type="text"
                disabled={!isSuperAdmin}
                value={form.signatoryPrefix}
                onChange={(e) => setForm({ ...form, signatoryPrefix: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-white disabled:opacity-60"
              />
            </div>
            <div>
              <label className="block text-slate-300 mb-1">Signatory Name</label>
              <input
                type="text"
                disabled={!isSuperAdmin}
                value={form.signatoryName}
                onChange={(e) => setForm({ ...form, signatoryName: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-white disabled:opacity-60"
              />
            </div>
            <div>
              <label className="block text-slate-300 mb-1">Designation</label>
              <input
                type="text"
                disabled={!isSuperAdmin}
                value={form.signatoryDesignation}
                onChange={(e) => setForm({ ...form, signatoryDesignation: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-white disabled:opacity-60"
              />
            </div>
            <div>
              <label className="block text-slate-300 mb-1">Unit Line</label>
              <input
                type="text"
                disabled={!isSuperAdmin}
                value={form.signatoryUnit}
                onChange={(e) => setForm({ ...form, signatoryUnit: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-white disabled:opacity-60"
              />
            </div>
          </div>

          <div className="text-xs">
            <label className="block text-slate-300 mb-1">Default Public Issuing Authority Label</label>
            <input
              type="text"
              disabled={!isSuperAdmin}
              value={form.defaultAuthority}
              onChange={(e) => setForm({ ...form, defaultAuthority: e.target.value })}
              className="w-full px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-white disabled:opacity-60"
            />
          </div>

          {/* Image Uploaders */}
          <div className="grid grid-cols-2 gap-3 pt-2 text-xs">
            {(
              [
                { key: "collegeLogoUrl", label: "College Logo" },
                { key: "bnccLogoUrl", label: "BNCC Logo" },
                { key: "watermarkUrl", label: "Watermark Logo" },
                { key: "signatureUrl", label: "Digital Signature (PNG)" },
              ] as const
            ).map((item) => (
              <div key={item.key} className="p-3 rounded-xl bg-[#020B18] border border-white/10 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-200">{item.label}</span>
                  {form[item.key] ? <Check size={13} className="text-emerald-400" /> : null}
                </div>
                {form[item.key] && (
                  <img
                    src={form[item.key]}
                    alt={item.label}
                    className="h-12 w-auto mx-auto object-contain bg-white rounded p-1"
                  />
                )}
                {isSuperAdmin && (
                  <label className="w-full py-1.5 px-2 rounded-lg bg-white/10 hover:bg-white/20 text-white font-semibold flex items-center justify-center gap-1 cursor-pointer">
                    <Upload size={12} /> Upload
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={(e) => handleImageUpload(e, item.key)}
                      className="hidden"
                    />
                  </label>
                )}
              </div>
            ))}
          </div>

          <div className="text-xs pt-1">
            <label className="block text-slate-300 mb-1">
              Watermark Opacity: {Math.round((form.watermarkOpacity || 0.07) * 100)}%
            </label>
            <input
              type="range"
              min={0}
              max={0.25}
              step={0.01}
              disabled={!isSuperAdmin}
              value={form.watermarkOpacity}
              onChange={(e) => setForm({ ...form, watermarkOpacity: Number(e.target.value) })}
              className="w-full accent-[#C5A059]"
            />
          </div>
        </div>
      </div>

      {isSuperAdmin && (
        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="px-6 py-3 rounded-xl bg-[#C5A059] hover:bg-[#d6b36c] text-[#002147] text-xs font-extrabold flex items-center gap-2 cursor-pointer disabled:opacity-50"
          >
            <Save size={15} /> {saving ? "Saving Settings..." : "Save Notice Pad Settings"}
          </button>
        </div>
      )}
    </form>
  );
}
