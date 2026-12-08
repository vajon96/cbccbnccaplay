/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  CheckSquare,
  Download,
  Edit3,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FolderInput,
  History,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  Plus,
  Save,
  Search,
  Square,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useCMS } from "../../context/CMSContext";
import { resolveMediaUrl } from "../../lib/api";
import {
  bulkManageGalleryItems,
  downloadDemoGalleryExcelTemplate,
  fetchAdminGalleryState,
} from "../../services/galleryImportService";
import {
  CMSGalleryMediaItem,
  GalleryImportBatchRecord,
  GalleryVisibility,
} from "../../types/cms";
import { GalleryExcelImportModal } from "./GalleryExcelImportModal";

interface CMSGalleryManagementPanelProps {
  showNotification: (msg: string, type?: "success" | "error" | "info") => void;
}

const DEFAULT_CATEGORIES = [
  "Parade",
  "Training",
  "Social",
  "Ceremony",
  "Cadets",
  "National Day",
  "BNCC Activities",
  "College Events",
];

export const CMSGalleryManagementPanel: React.FC<CMSGalleryManagementPanelProps> = ({
  showNotification,
}) => {
  const cms = useCMS();
  const [subView, setSubView] = useState<"images" | "history">("images");
  const [excelModalOpen, setExcelModalOpen] = useState(false);
  const [downloadingTemplate, setDownloadingTemplate] = useState(false);

  const [editingImage, setEditingImage] = useState<CMSGalleryMediaItem | null>(null);
  const [previewImage, setPreviewImage] = useState<CMSGalleryMediaItem | null>(null);

  const [searchTerm, setSearchTerm] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("All");
  const [visibilityFilter, setVisibilityFilter] = useState<"All" | GalleryVisibility>("All");

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkCategoryInput, setBulkCategoryInput] = useState("");
  const [bulkLoading, setBulkLoading] = useState(false);

  const [importHistory, setImportHistory] = useState<GalleryImportBatchRecord[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [inspectingBatch, setInspectingBatch] = useState<GalleryImportBatchRecord | null>(null);

  const loadAdminGalleryAndHistory = useCallback(async () => {
    setHistoryLoading(true);
    try {
      const state = await fetchAdminGalleryState();
      if (state.gallery.length > 0) {
        cms.setGalleryItems(state.gallery);
      }
      setImportHistory(state.importHistory);
    } catch {
      // Fallback to existing CMSContext gallery if admin endpoint unavailable
    } finally {
      setHistoryLoading(false);
    }
  }, [cms]);

  useEffect(() => {
    void loadAdminGalleryAndHistory();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const allCategories = useMemo(() => {
    const set = new Set<string>(["All", ...DEFAULT_CATEGORIES]);
    cms.gallery.forEach((g) => {
      if (g.category?.trim()) set.add(g.category.trim());
    });
    return Array.from(set);
  }, [cms.gallery]);

  const sortedAndFilteredGallery = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    return [...cms.gallery]
      .sort((a, b) => {
        const oa = typeof a.displayOrder === "number" ? a.displayOrder : Number.MAX_SAFE_INTEGER;
        const ob = typeof b.displayOrder === "number" ? b.displayOrder : Number.MAX_SAFE_INTEGER;
        if (oa !== ob) return oa - ob;
        const ta = Date.parse(a.createdAt || a.date || "") || 0;
        const tb = Date.parse(b.createdAt || b.date || "") || 0;
        return tb - ta;
      })
      .filter((item) => {
        const vis: GalleryVisibility = item.visibility === "Private" ? "Private" : "Public";
        if (visibilityFilter !== "All" && vis !== visibilityFilter) return false;
        if (categoryFilter !== "All" && item.category !== categoryFilter) return false;
        if (term) {
          const hay = [
            item.title,
            item.description,
            item.category,
            item.location,
            item.url,
            item.imageUrl,
            item.eventDate,
            item.date,
          ]
            .filter(Boolean)
            .join(" ")
            .toLowerCase();
          if (!hay.includes(term)) return false;
        }
        return true;
      });
  }, [cms.gallery, searchTerm, categoryFilter, visibilityFilter]);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const toggleSelectId = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const toggleSelectAllVisible = () => {
    const visibleIds = sortedAndFilteredGallery.map((g) => g.id);
    const allSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedSet.has(id));
    if (allSelected) {
      setSelectedIds([]);
    } else {
      setSelectedIds(visibleIds);
    }
  };

  const handleDownloadTemplate = async () => {
    setDownloadingTemplate(true);
    try {
      await downloadDemoGalleryExcelTemplate();
      showNotification("Demo Excel Template (.xlsx) ডাউনলোড হয়েছে!", "success");
    } catch (err: any) {
      showNotification(err?.message || "Excel টেমপ্লেট ডাউনলোড করা যায়নি", "error");
    } finally {
      setDownloadingTemplate(false);
    }
  };

  const handleAddNew = () => {
    const nowDate = new Date().toISOString().slice(0, 10);
    const id = `g-${Date.now()}`;
    const newItem: CMSGalleryMediaItem = {
      id,
      imageId: id,
      url: "/assets/aistudio/dddf__1__7ebcab35.jpg",
      imageUrl: "/assets/aistudio/dddf__1__7ebcab35.jpg",
      title: "নতুন আলোকচিত্র",
      description: "",
      category: "Parade",
      tags: ["BNCC", "Parade"],
      date: nowDate,
      eventDate: nowDate,
      altText: "BNCC gallery photo",
      displayOrder: cms.gallery.length + 1,
      visibility: "Public",
      location: "কক্সবাজার সিটি কলেজ",
      isFeatured: true,
      source: "manual",
    };
    setEditingImage(newItem);
  };

  const handleSaveImage = async () => {
    if (!editingImage) return;
    const finalUrl = (editingImage.imageUrl || editingImage.url || "").trim();
    if (!finalUrl) {
      showNotification("ইমেজ URL আবশ্যক", "error");
      return;
    }
    const payload: CMSGalleryMediaItem = {
      ...editingImage,
      imageId: editingImage.imageId || editingImage.id,
      url: finalUrl,
      imageUrl: finalUrl,
      date: editingImage.eventDate || editingImage.date || new Date().toISOString().slice(0, 10),
      eventDate: editingImage.eventDate || editingImage.date || new Date().toISOString().slice(0, 10),
      altText: editingImage.altText || editingImage.title,
      visibility: editingImage.visibility === "Private" ? "Private" : "Public",
      updatedAt: new Date().toISOString(),
    };
    try {
      await cms.saveGalleryItem(payload);
      showNotification("গ্যালারি ছবি সংরক্ষিত হয়েছে!", "success");
      setEditingImage(null);
    } catch {
      showNotification("ছবি সংরক্ষণ ব্যর্থ হয়েছে", "error");
    }
  };

  const handleDeleteImage = async (id: string) => {
    await cms.deleteGalleryItem(id);
    setSelectedIds((prev) => prev.filter((item) => item !== id));
    showNotification("ছবিটি গ্যালারি থেকে মুছে ফেলা হয়েছে", "info");
  };

  const handleBulkAction = async (
    action: "delete" | "set_visibility" | "set_category",
    opts?: { visibility?: GalleryVisibility; category?: string }
  ) => {
    if (selectedIds.length === 0) return;
    if (action === "set_category" && !opts?.category?.trim()) {
      showNotification("ক্যাটাগরি বা অ্যালবামের নাম লিখুন", "error");
      return;
    }
    setBulkLoading(true);
    try {
      const updated = await bulkManageGalleryItems({
        action,
        ids: selectedIds,
        visibility: opts?.visibility,
        category: opts?.category?.trim(),
      });
      cms.setGalleryItems(updated);
      setSelectedIds([]);
      if (action === "set_category") setBulkCategoryInput("");
      showNotification(
        action === "delete"
          ? "নির্বাচিত ছবিসমূহ মুছে ফেলা হয়েছে"
          : "নির্বাচিত ছবিসমূহ সফলভাবে আপডেট হয়েছে",
        "success"
      );
    } catch (err: any) {
      showNotification(err?.message || "বাল্ক আপডেট ব্যর্থ হয়েছে", "error");
    } finally {
      setBulkLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Main Action Toolbar */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-white flex items-center gap-2">
            <ImageIcon size={20} className="text-amber-400" />
            <span>মিডিয়া ও ফটো গ্যালারি ম্যানেজমেন্ট</span>
          </h2>
          <p className="text-xs text-slate-400">
            ম্যানুয়াল আপলোড অথবা Excel (.xlsx / .xls) থেকে একসাথে শত শত গ্যালারি ছবির লিংক ইমপোর্ট ও ম্যানেজ করুন।
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => void handleDownloadTemplate()}
            disabled={downloadingTemplate}
            className="px-3.5 py-2 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-amber-300 font-bold rounded-xl text-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            {downloadingTemplate ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <Download size={14} />
            )}
            <span>DOWNLOAD DEMO EXCEL TEMPLATE</span>
          </button>

          <button
            type="button"
            onClick={() => setExcelModalOpen(true)}
            className="px-4 py-2 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black rounded-xl text-xs inline-flex items-center gap-1.5 shadow-lg shadow-emerald-500/20 cursor-pointer"
          >
            <FileSpreadsheet size={15} />
            <span>IMPORT IMAGES FROM EXCEL</span>
          </button>

          <button
            type="button"
            onClick={handleAddNew}
            className="px-4 py-2 bg-amber-400 hover:bg-amber-300 text-slate-950 font-black rounded-xl text-xs inline-flex items-center gap-1.5 shadow-lg shadow-amber-400/20 cursor-pointer"
          >
            <Plus size={15} />
            <span>নতুন ছবি যোগ করুন</span>
          </button>
        </div>
      </div>

      {/* Sub-tabs: Gallery Images vs Import History */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setSubView("images")}
            className={`px-4 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer ${
              subView === "images"
                ? "bg-amber-400 text-slate-950"
                : "bg-slate-950 text-slate-300 border border-slate-800 hover:text-white"
            }`}
          >
            <ImageIcon size={14} />
            <span>Gallery Images ({cms.gallery.length})</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setSubView("history");
              void loadAdminGalleryAndHistory();
            }}
            className={`px-4 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer ${
              subView === "history"
                ? "bg-amber-400 text-slate-950"
                : "bg-slate-950 text-slate-300 border border-slate-800 hover:text-white"
            }`}
          >
            <History size={14} />
            <span>Import History ({importHistory.length})</span>
          </button>
        </div>

        {subView === "images" && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <div className="relative">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search title, category, URL..."
                className="pl-8 pr-3 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-white placeholder-slate-500 text-xs"
              />
            </div>

            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="px-3 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 text-xs"
            >
              {allCategories.map((cat) => (
                <option key={cat} value={cat}>
                  {cat === "All" ? "All Categories" : cat}
                </option>
              ))}
            </select>

            <select
              value={visibilityFilter}
              onChange={(e) => setVisibilityFilter(e.target.value as any)}
              className="px-3 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 text-xs"
            >
              <option value="All">All Visibility</option>
              <option value="Public">Public Only</option>
              <option value="Private">Private Only</option>
            </select>
          </div>
        )}
      </div>

      {/* VIEW 1: GALLERY IMAGES + BULK ACTIONS */}
      {subView === "images" && (
        <div className="space-y-4">
          {/* Bulk Selection Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-2xl bg-slate-950 border border-slate-800 text-xs">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={toggleSelectAllVisible}
                className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                {sortedAndFilteredGallery.length > 0 &&
                sortedAndFilteredGallery.every((g) => selectedSet.has(g.id)) ? (
                  <CheckSquare size={14} className="text-amber-400" />
                ) : (
                  <Square size={14} className="text-slate-400" />
                )}
                <span>Select All ({sortedAndFilteredGallery.length})</span>
              </button>

              {selectedIds.length > 0 && (
                <span className="text-amber-300 font-bold">
                  {selectedIds.length} image(s) selected
                </span>
              )}
            </div>

            {selectedIds.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={bulkLoading}
                  onClick={() => void handleBulkAction("set_visibility", { visibility: "Public" })}
                  className="px-2.5 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-emerald-300 font-bold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Eye size={13} />
                  <span>Make Public</span>
                </button>
                <button
                  type="button"
                  disabled={bulkLoading}
                  onClick={() => void handleBulkAction("set_visibility", { visibility: "Private" })}
                  className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-bold inline-flex items-center gap-1 cursor-pointer"
                >
                  <EyeOff size={13} />
                  <span>Make Private</span>
                </button>

                <div className="flex items-center gap-1">
                  <input
                    type="text"
                    value={bulkCategoryInput}
                    onChange={(e) => setBulkCategoryInput(e.target.value)}
                    placeholder="New Category..."
                    className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 text-white text-xs w-32"
                  />
                  <button
                    type="button"
                    disabled={bulkLoading || !bulkCategoryInput.trim()}
                    onClick={() =>
                      void handleBulkAction("set_category", { category: bulkCategoryInput })
                    }
                    className="px-2.5 py-1.5 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/35 text-sky-300 font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
                  >
                    <FolderInput size={13} />
                    <span>Move</span>
                  </button>
                </div>

                <button
                  type="button"
                  disabled={bulkLoading}
                  onClick={() => void handleBulkAction("delete")}
                  className="px-2.5 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 text-rose-300 font-bold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 size={13} />
                  <span>Delete Selected</span>
                </button>
              </div>
            )}
          </div>

          {sortedAndFilteredGallery.length === 0 ? (
            <div className="p-10 rounded-2xl bg-slate-950 border border-slate-800 text-center space-y-2 text-xs text-slate-400">
              <ImageIcon size={28} className="mx-auto text-slate-600" />
              <p className="font-bold text-slate-200">No gallery images match your current filter.</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
              {sortedAndFilteredGallery.map((g) => {
                const isSelected = selectedSet.has(g.id);
                const imgSrc = resolveMediaUrl(
                  g.imageUrl || g.url || "/assets/aistudio/dddf__1__7ebcab35.jpg"
                );
                const vis: GalleryVisibility = g.visibility === "Private" ? "Private" : "Public";
                return (
                  <div
                    key={g.id}
                    className={`rounded-2xl bg-slate-950 border overflow-hidden transition-all flex flex-col justify-between ${
                      isSelected
                        ? "border-amber-400 ring-1 ring-amber-400/50"
                        : "border-slate-800 hover:border-slate-700"
                    }`}
                  >
                    <div className="relative aspect-video bg-slate-900">
                      <img
                        src={imgSrc}
                        alt={g.altText || g.title || "Gallery image"}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                        onError={(e) => {
                          (e.target as HTMLImageElement).src = resolveMediaUrl(
                            "/assets/aistudio/dddf__1__7ebcab35.jpg"
                          );
                        }}
                      />

                      <button
                        type="button"
                        onClick={() => toggleSelectId(g.id)}
                        aria-label={`Select ${g.title}`}
                        className="absolute top-2 left-2 p-1 rounded-md bg-slate-950/85 text-white hover:text-amber-300 cursor-pointer"
                      >
                        {isSelected ? (
                          <CheckSquare size={15} className="text-amber-400" />
                        ) : (
                          <Square size={15} />
                        )}
                      </button>

                      <div className="absolute top-2 right-2 flex items-center gap-1">
                        {g.source === "excel" && (
                          <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-emerald-950/90 text-emerald-300 border border-emerald-500/40">
                            Excel
                          </span>
                        )}
                        <span
                          className={`px-1.5 py-0.5 rounded text-[9px] font-bold border ${
                            vis === "Private"
                              ? "bg-rose-950/90 text-rose-300 border-rose-500/40"
                              : "bg-slate-950/85 text-sky-300 border-sky-500/35"
                          }`}
                        >
                          {vis}
                        </span>
                      </div>

                      <span className="absolute bottom-2 left-2 px-2 py-0.5 rounded text-[9px] font-bold bg-slate-950/85 text-amber-300">
                        {g.category}
                      </span>
                      {typeof g.displayOrder === "number" && (
                        <span className="absolute bottom-2 right-2 px-1.5 py-0.5 rounded text-[9px] font-mono bg-slate-950/85 text-slate-300">
                          #{g.displayOrder}
                        </span>
                      )}
                    </div>

                    <div className="p-3 space-y-1">
                      <h4 className="text-xs font-bold text-white line-clamp-1">{g.title}</h4>
                      {g.description && (
                        <p className="text-[11px] text-slate-400 line-clamp-1">{g.description}</p>
                      )}
                      <p className="text-[10px] text-slate-500">
                        {g.eventDate || g.date} • {g.location}
                      </p>
                    </div>

                    <div className="p-3 pt-2 flex items-center justify-between gap-1.5 border-t border-slate-900">
                      <button
                        type="button"
                        onClick={() => setPreviewImage(g)}
                        className="px-2 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-300 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Maximize2 size={12} />
                        <span>Preview</span>
                      </button>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            setEditingImage({
                              ...g,
                              imageUrl: g.imageUrl || g.url,
                              eventDate: g.eventDate || g.date,
                              visibility: g.visibility === "Private" ? "Private" : "Public",
                            })
                          }
                          className="p-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg text-xs cursor-pointer"
                          aria-label={`Edit ${g.title}`}
                        >
                          <Edit3 size={13} />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteImage(g.id)}
                          className="p-1.5 text-rose-400 hover:bg-rose-950/60 rounded-lg text-xs cursor-pointer"
                          aria-label={`Delete ${g.title}`}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* VIEW 2: IMPORT HISTORY */}
      {subView === "history" && (
        <div className="space-y-4">
          {historyLoading ? (
            <div className="p-10 rounded-2xl bg-slate-950 border border-slate-800 text-center text-xs text-slate-400">
              <Loader2 size={22} className="mx-auto animate-spin text-amber-400 mb-2" />
              Loading import batch history...
            </div>
          ) : importHistory.length === 0 ? (
            <div className="p-10 rounded-2xl bg-slate-950 border border-slate-800 text-center space-y-2 text-xs text-slate-400">
              <History size={28} className="mx-auto text-slate-600" />
              <p className="font-bold text-slate-200">No Excel bulk imports recorded yet.</p>
              <button
                type="button"
                onClick={() => setExcelModalOpen(true)}
                className="px-4 py-2 rounded-xl bg-emerald-500 text-slate-950 font-black inline-flex items-center gap-1.5 cursor-pointer mt-2"
              >
                <Upload size={14} />
                <span>Start First Excel Import</span>
              </button>
            </div>
          ) : (
            <div className="border border-slate-800 rounded-2xl overflow-hidden bg-slate-950 overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs min-w-[820px]">
                <thead className="bg-slate-900 text-slate-400 uppercase text-[11px] border-b border-slate-800">
                  <tr>
                    <th className="p-3">Import Batch ID</th>
                    <th className="p-3">Excel Filename</th>
                    <th className="p-3">Imported By</th>
                    <th className="p-3">Import Date</th>
                    <th className="p-3">Total Rows</th>
                    <th className="p-3">Successful</th>
                    <th className="p-3">Failed / Dup</th>
                    <th className="p-3">Skipped</th>
                    <th className="p-3 text-right">Report</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-900">
                  {importHistory.map((batch) => (
                    <tr key={batch.importBatchId} className="hover:bg-slate-900/50">
                      <td className="p-3 font-mono text-[11px] text-amber-300">
                        {batch.importBatchId}
                      </td>
                      <td className="p-3 font-bold text-white">{batch.fileName}</td>
                      <td className="p-3 text-slate-300">{batch.importedBy}</td>
                      <td className="p-3 text-slate-400 font-mono text-[11px]">
                        {new Date(batch.importDate).toLocaleString()}
                      </td>
                      <td className="p-3 font-bold text-slate-200">{batch.totalRows}</td>
                      <td className="p-3 font-bold text-emerald-300">{batch.successfulImports}</td>
                      <td className="p-3 font-bold text-rose-300">
                        {batch.failedImports} / {batch.duplicateCount || 0} dup
                      </td>
                      <td className="p-3 font-bold text-slate-300">{batch.skippedRows}</td>
                      <td className="p-3 text-right">
                        <button
                          type="button"
                          onClick={() => setInspectingBatch(batch)}
                          className="px-3 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold cursor-pointer"
                        >
                          View Report
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Excel Bulk Import Modal */}
      <GalleryExcelImportModal
        open={excelModalOpen}
        onClose={() => setExcelModalOpen(false)}
        onImportCompleted={(updatedGallery, report) => {
          if (updatedGallery.length > 0) {
            cms.setGalleryItems(updatedGallery);
          }
          setImportHistory((prev) => {
            const without = prev.filter(
              (b) => b.importBatchId !== report.batchRecord.importBatchId
            );
            return [report.batchRecord, ...without];
          });
        }}
        showNotification={showNotification}
      />

      {/* Edit Single Image Modal (Full Fields + URL Replace) */}
      <AnimatePresence>
        {editingImage && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="bg-slate-900 border border-slate-700 rounded-3xl max-w-lg w-full max-h-[90vh] overflow-y-auto shadow-2xl p-6 space-y-4"
            >
              <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                <h3 className="text-base font-bold text-white">ছবি তথ্য সম্পাদনা</h3>
                <button
                  type="button"
                  onClick={() => setEditingImage(null)}
                  className="text-slate-400 hover:text-white cursor-pointer"
                >
                  <X size={18} />
                </button>
              </div>

              <div className="space-y-3 text-xs">
                <div>
                  <label className="block text-slate-300 font-bold mb-1">ছবির শিরোনাম (Title)</label>
                  <input
                    type="text"
                    value={editingImage.title}
                    onChange={(e) => setEditingImage({ ...editingImage, title: e.target.value })}
                    className="w-full p-2.5 bg-slate-950 border border-slate-700 rounded-xl text-white"
                  />
                </div>

                <div>
                  <label className="block text-slate-300 font-bold mb-1">ইমেজ URL (Replace URL)</label>
                  <input
                    type="text"
                    value={editingImage.imageUrl || editingImage.url}
                    onChange={(e) =>
                      setEditingImage({
                        ...editingImage,
                        url: e.target.value,
                        imageUrl: e.target.value,
                      })
                    }
                    className="w-full p-2.5 bg-slate-950 border border-slate-700 rounded-xl text-white font-mono text-[11px]"
                  />
                </div>

                <div>
                  <label className="block text-slate-300 font-bold mb-1">বিবরণ (Description)</label>
                  <textarea
                    rows={2}
                    value={editingImage.description || ""}
                    onChange={(e) =>
                      setEditingImage({ ...editingImage, description: e.target.value })
                    }
                    className="w-full p-2.5 bg-slate-950 border border-slate-700 rounded-xl text-white"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-slate-300 font-bold mb-1">Category / Album</label>
                    <input
                      type="text"
                      list="gallery-category-suggestions"
                      value={editingImage.category}
                      onChange={(e) =>
                        setEditingImage({ ...editingImage, category: e.target.value })
                      }
                      className="w-full p-2.5 bg-slate-950 border border-slate-700 rounded-xl text-white"
                    />
                    <datalist id="gallery-category-suggestions">
                      {DEFAULT_CATEGORIES.map((c) => (
                        <option key={c} value={c} />
                      ))}
                    </datalist>
                  </div>

                  <div>
                    <label className="block text-slate-300 font-bold mb-1">Event Date</label>
                    <input
                      type="text"
                      placeholder="YYYY-MM-DD"
                      value={editingImage.eventDate || editingImage.date}
                      onChange={(e) =>
                        setEditingImage({
                          ...editingImage,
                          eventDate: e.target.value,
                          date: e.target.value,
                        })
                      }
                      className="w-full p-2.5 bg-slate-950 border border-slate-700 rounded-xl text-white font-mono"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-3">
                  <div className="col-span-1">
                    <label className="block text-slate-300 font-bold mb-1">Display Order</label>
                    <input
                      type="number"
                      min={0}
                      value={editingImage.displayOrder ?? 1}
                      onChange={(e) =>
                        setEditingImage({
                          ...editingImage,
                          displayOrder: Number(e.target.value) || 0,
                        })
                      }
                      className="w-full p-2.5 bg-slate-950 border border-slate-700 rounded-xl text-white font-mono"
                    />
                  </div>

                  <div className="col-span-2">
                    <label className="block text-slate-300 font-bold mb-1">Visibility</label>
                    <select
                      value={editingImage.visibility === "Private" ? "Private" : "Public"}
                      onChange={(e) =>
                        setEditingImage({
                          ...editingImage,
                          visibility: e.target.value as GalleryVisibility,
                        })
                      }
                      className="w-full p-2.5 bg-slate-950 border border-slate-700 rounded-xl text-white"
                    >
                      <option value="Public">Public (Visible on Website Gallery)</option>
                      <option value="Private">Private (Hidden from Public Gallery)</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-slate-300 font-bold mb-1">Alt Text & Location</label>
                  <div className="grid grid-cols-2 gap-3">
                    <input
                      type="text"
                      placeholder="Alt Text"
                      value={editingImage.altText || ""}
                      onChange={(e) =>
                        setEditingImage({ ...editingImage, altText: e.target.value })
                      }
                      className="w-full p-2.5 bg-slate-950 border border-slate-700 rounded-xl text-white"
                    />
                    <input
                      type="text"
                      placeholder="Location"
                      value={editingImage.location}
                      onChange={(e) =>
                        setEditingImage({ ...editingImage, location: e.target.value })
                      }
                      className="w-full p-2.5 bg-slate-950 border border-slate-700 rounded-xl text-white"
                    />
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setEditingImage(null)}
                  className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-xs font-bold cursor-pointer"
                >
                  বাতিল
                </button>
                <button
                  type="button"
                  onClick={() => void handleSaveImage()}
                  className="px-5 py-2 bg-amber-400 hover:bg-amber-300 text-slate-950 font-black rounded-xl text-xs flex items-center gap-1.5 shadow-lg shadow-amber-400/20 cursor-pointer"
                >
                  <Save size={14} />
                  <span>সংরক্ষণ করুন</span>
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Admin Preview Lightbox Modal */}
      <AnimatePresence>
        {previewImage && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-sm">
            <motion.div
              initial={{ scale: 0.96, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.96, opacity: 0 }}
              className="bg-slate-900 border border-slate-700 rounded-3xl max-w-2xl w-full overflow-hidden shadow-2xl p-5 space-y-4"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-white">{previewImage.title}</h3>
                <button
                  type="button"
                  onClick={() => setPreviewImage(null)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-white cursor-pointer"
                >
                  <X size={18} />
                </button>
              </div>
              <div className="rounded-2xl overflow-hidden bg-slate-950 border border-slate-800 max-h-[60vh] flex items-center justify-center">
                <img
                  src={resolveMediaUrl(previewImage.imageUrl || previewImage.url)}
                  alt={previewImage.altText || previewImage.title}
                  referrerPolicy="no-referrer"
                  className="max-h-[60vh] w-auto object-contain"
                />
              </div>
              <div className="text-xs text-slate-300 space-y-1">
                {previewImage.description && <p>{previewImage.description}</p>}
                <p className="text-slate-400">
                  Category: {previewImage.category} · Event Date:{" "}
                  {previewImage.eventDate || previewImage.date} · Visibility:{" "}
                  {previewImage.visibility || "Public"}
                </p>
                <p className="font-mono text-[10px] text-slate-500 break-all">
                  {previewImage.imageUrl || previewImage.url}
                </p>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Past Import Batch Report Modal */}
      <AnimatePresence>
        {inspectingBatch && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
            <motion.div
              initial={{ scale: 0.96, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.96, opacity: 0 }}
              className="bg-slate-900 border border-slate-700 rounded-3xl max-w-3xl w-full max-h-[85vh] flex flex-col overflow-hidden shadow-2xl"
            >
              <div className="p-5 border-b border-slate-800 flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-extrabold text-white">
                    Import Report — {inspectingBatch.fileName}
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    Batch {inspectingBatch.importBatchId} · {inspectingBatch.importedBy} ·{" "}
                    {new Date(inspectingBatch.importDate).toLocaleString()}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setInspectingBatch(null)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-white cursor-pointer"
                >
                  <X size={18} />
                </button>
              </div>
              <div className="p-5 overflow-y-auto space-y-4 text-xs">
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                  <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
                    <div className="text-slate-400">Total Rows</div>
                    <div className="text-lg font-black text-white">{inspectingBatch.totalRows}</div>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-950 border border-emerald-500/30">
                    <div className="text-slate-400">Imported</div>
                    <div className="text-lg font-black text-emerald-300">
                      {inspectingBatch.successfulImports}
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-950 border border-rose-500/30">
                    <div className="text-slate-400">Failed</div>
                    <div className="text-lg font-black text-rose-300">
                      {inspectingBatch.failedImports}
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-950 border border-amber-500/30">
                    <div className="text-slate-400">Duplicates</div>
                    <div className="text-lg font-black text-amber-300">
                      {inspectingBatch.duplicateCount}
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-950 border border-slate-700">
                    <div className="text-slate-400">Skipped</div>
                    <div className="text-lg font-black text-slate-200">
                      {inspectingBatch.skippedRows}
                    </div>
                  </div>
                </div>

                {inspectingBatch.rowReports && inspectingBatch.rowReports.length > 0 && (
                  <div className="border border-slate-800 rounded-2xl overflow-hidden bg-slate-950">
                    <table className="w-full text-left border-collapse">
                      <thead className="bg-slate-900 text-slate-400 border-b border-slate-800">
                        <tr>
                          <th className="p-2.5">Row #</th>
                          <th className="p-2.5">Title</th>
                          <th className="p-2.5">URL</th>
                          <th className="p-2.5">Status</th>
                          <th className="p-2.5">Note</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-900">
                        {inspectingBatch.rowReports.map((rep, idx) => (
                          <tr key={`${rep.rowNumber}_${idx}`}>
                            <td className="p-2.5 font-mono text-slate-500">{rep.rowNumber}</td>
                            <td className="p-2.5 text-white font-semibold">{rep.title}</td>
                            <td className="p-2.5 font-mono text-[10px] text-slate-400 max-w-[200px] truncate">
                              {rep.imageUrl || "—"}
                            </td>
                            <td className="p-2.5">
                              <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-200 font-bold text-[10px] uppercase">
                                {rep.status}
                              </span>
                            </td>
                            <td className="p-2.5 text-slate-400">{rep.reason || "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
};
