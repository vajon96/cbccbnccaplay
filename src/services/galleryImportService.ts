/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { apiFetch } from "../lib/api";
import { getServerAuthHeaders } from "../lib/auth";
import { auth, db, doc, writeBatch, deleteDoc } from "../firebase";
import {
  CMSGalleryMediaItem,
  GalleryExcelPreviewRow,
  GalleryImportBatchRecord,
  GalleryImportBatchRowReport,
  GalleryVisibility,
} from "../types/cms";
import { sanitizeCmsDocId } from "./cmsService";

export interface GalleryExcelParseResponse {
  fileName: string;
  fileHash: string;
  sheetNames: string[];
  selectedSheet: string;
  duplicateFileWarning: {
    importBatchId: string;
    fileName: string;
    importDate: string;
    exactHashMatch: boolean;
  } | null;
  rows: GalleryExcelPreviewRow[];
  summary: {
    totalRows: number;
    validCount: number;
    invalidCount: number;
    duplicateCount: number;
    readyCount: number;
  };
}

export interface GalleryBulkImportFinalReport {
  importBatchId: string;
  batchRecord: GalleryImportBatchRecord;
  importedCount: number;
  failedCount: number;
  skippedCount: number;
  duplicateCount: number;
  totalProcessed: number;
  importedItems: CMSGalleryMediaItem[];
  rowReports: GalleryImportBatchRowReport[];
  gallery: CMSGalleryMediaItem[];
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export async function downloadDemoGalleryExcelTemplate(): Promise<void> {
  const headers = await getServerAuthHeaders();
  const res = await apiFetch("/api/admin/gallery/excel-template", {
    method: "GET",
    headers,
    credentials: "include",
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error || "Demo Excel template download failed.");
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "CBCC_BNCC_Gallery_Demo_Template.xlsx";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export async function fetchAdminGalleryState(): Promise<{
  gallery: CMSGalleryMediaItem[];
  importHistory: GalleryImportBatchRecord[];
}> {
  const headers = await getServerAuthHeaders();
  const res = await apiFetch("/api/admin/gallery/state", {
    method: "GET",
    headers,
    credentials: "include",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || "Failed to fetch gallery management state.");
  }
  return {
    gallery: Array.isArray(data.gallery) ? data.gallery : [],
    importHistory: Array.isArray(data.importHistory) ? data.importHistory : [],
  };
}

export async function fetchGalleryImportHistory(): Promise<GalleryImportBatchRecord[]> {
  const headers = await getServerAuthHeaders();
  const res = await apiFetch("/api/admin/gallery/import-history", {
    method: "GET",
    headers,
    credentials: "include",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || "Failed to load import history.");
  }
  return Array.isArray(data.history) ? data.history : [];
}

export async function parseGalleryExcelFile(
  file: File,
  sheetName?: string
): Promise<GalleryExcelParseResponse> {
  const buf = await file.arrayBuffer();
  const fileBase64 = arrayBufferToBase64(buf);
  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const res = await apiFetch("/api/admin/gallery/excel-parse", {
    method: "POST",
    headers,
    credentials: "include",
    body: JSON.stringify({
      fileName: file.name,
      fileBase64,
      sheetName: sheetName || undefined,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || "Failed to parse Excel file.");
  }
  return data as GalleryExcelParseResponse;
}

export async function revalidateGalleryExcelRows(
  rows: GalleryExcelPreviewRow[]
): Promise<{
  rows: GalleryExcelPreviewRow[];
  summary: GalleryExcelParseResponse["summary"];
}> {
  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const res = await apiFetch("/api/admin/gallery/revalidate-rows", {
    method: "POST",
    headers,
    credentials: "include",
    body: JSON.stringify({ rows }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || "Failed to re-validate rows.");
  }
  return data;
}

async function bestEffortSyncGalleryToFirestore(
  items: CMSGalleryMediaItem[],
  batchRecord?: GalleryImportBatchRecord
): Promise<void> {
  if (!auth.currentUser) return;
  try {
    const CHUNK = 300;
    for (let i = 0; i < items.length; i += CHUNK) {
      const batch = writeBatch(db);
      const chunk = items.slice(i, i + CHUNK);
      chunk.forEach((item) => {
        const safeId = sanitizeCmsDocId(item.id, "gallery");
        batch.set(doc(db, "cms_gallery", safeId), item, { merge: true });
      });
      if (i === 0 && batchRecord) {
        const safeBatchId = sanitizeCmsDocId(batchRecord.importBatchId, "batch");
        const compactBatch = {
          importBatchId: batchRecord.importBatchId,
          fileName: batchRecord.fileName,
          fileHash: batchRecord.fileHash || "",
          importedBy: batchRecord.importedBy,
          importedByUid: batchRecord.importedByUid || "",
          importDate: batchRecord.importDate,
          totalRows: batchRecord.totalRows,
          successfulImports: batchRecord.successfulImports,
          failedImports: batchRecord.failedImports,
          skippedRows: batchRecord.skippedRows,
          duplicateCount: batchRecord.duplicateCount,
        };
        batch.set(doc(db, "cms_gallery_import_batches", safeBatchId), compactBatch, {
          merge: true,
        });
      }
      await batch.commit();
    }
  } catch {
    // Non-blocking best-effort Firestore sync; server CMS store remains authoritative
  }
}

export async function importGalleryExcelInChunks(params: {
  fileName: string;
  fileHash?: string;
  allRows: GalleryExcelPreviewRow[];
  skipInvalid?: boolean;
  onProgress?: (processed: number, totalToImport: number) => void;
}): Promise<GalleryBulkImportFinalReport> {
  const { fileName, fileHash, allRows, skipInvalid = true, onProgress } = params;

  const validRows = allRows.filter((r) => r.status === "Valid");
  const duplicateRows = allRows.filter((r) => r.status === "Duplicate Image");
  const invalidRows = allRows.filter(
    (r) => r.status !== "Valid" && r.status !== "Duplicate Image"
  );

  const rowsToSend = skipInvalid
    ? validRows
    : allRows.filter((r) => r.status !== "Duplicate Image");

  if (rowsToSend.length === 0) {
    throw new Error("No valid images available to import.");
  }

  const skippedCount = skipInvalid ? invalidRows.length : 0;
  const duplicateCount = duplicateRows.length;
  const CHUNK_SIZE = 40;
  const importBatchId = `gal_batch_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  let processed = 0;
  let totalImported = 0;
  let totalFailed = 0;
  let totalDupFromServer = duplicateCount;
  let latestBatchRecord: GalleryImportBatchRecord | null = null;
  let latestGallery: CMSGalleryMediaItem[] = [];
  const allImportedItems: CMSGalleryMediaItem[] = [];
  const allRowReports: GalleryImportBatchRowReport[] = [];

  for (let i = 0; i < rowsToSend.length; i += CHUNK_SIZE) {
    const chunk = rowsToSend.slice(i, i + CHUNK_SIZE);
    const isLast = i + CHUNK_SIZE >= rowsToSend.length;

    const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
    const res = await apiFetch("/api/admin/gallery/bulk-import", {
      method: "POST",
      headers,
      credentials: "include",
      body: JSON.stringify({
        importBatchId,
        fileName,
        fileHash,
        rows: chunk,
        totalExcelRows: allRows.length,
        skippedCount,
        duplicateCount,
        finalizeBatch: isLast,
      }),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.error || "Bulk import chunk failed.");
    }

    totalImported += Number(data.importedCount || 0);
    totalFailed += Number(data.failedCount || 0);
    if (typeof data.batchRecord?.duplicateCount === "number") {
      totalDupFromServer = data.batchRecord.duplicateCount;
    }
    if (Array.isArray(data.importedItems)) {
      allImportedItems.push(...data.importedItems);
    }
    if (Array.isArray(data.rowReports)) {
      allRowReports.push(...data.rowReports);
    }
    if (data.batchRecord) {
      latestBatchRecord = data.batchRecord;
    }
    if (Array.isArray(data.gallery)) {
      latestGallery = data.gallery;
    }

    processed += chunk.length;
    onProgress?.(processed, rowsToSend.length);
  }

  if (latestGallery.length > 0) {
    localStorage.setItem("cbcc_cms_gallery", JSON.stringify(latestGallery));
  }

  await bestEffortSyncGalleryToFirestore(allImportedItems, latestBatchRecord || undefined);

  const batchRecord: GalleryImportBatchRecord = latestBatchRecord || {
    importBatchId,
    fileName,
    fileHash,
    importedBy: "Administrator",
    importDate: new Date().toISOString(),
    totalRows: allRows.length,
    successfulImports: totalImported,
    failedImports: totalFailed,
    skippedRows: skippedCount,
    duplicateCount: totalDupFromServer,
    importedImageIds: allImportedItems.map((it) => it.id),
    rowReports: allRowReports,
  };

  return {
    importBatchId,
    batchRecord,
    importedCount: totalImported,
    failedCount: totalFailed,
    skippedCount,
    duplicateCount: totalDupFromServer,
    totalProcessed: allRows.length,
    importedItems: allImportedItems,
    rowReports: allRowReports,
    gallery: latestGallery,
  };
}

export async function bulkManageGalleryItems(params: {
  action: "delete" | "set_visibility" | "set_category";
  ids: string[];
  visibility?: GalleryVisibility;
  category?: string;
}): Promise<CMSGalleryMediaItem[]> {
  const headers = await getServerAuthHeaders({ "Content-Type": "application/json" });
  const res = await apiFetch("/api/admin/gallery/items/bulk-action", {
    method: "POST",
    headers,
    credentials: "include",
    body: JSON.stringify(params),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || "Bulk gallery update failed.");
  }
  const updatedGallery: CMSGalleryMediaItem[] = Array.isArray(data.gallery) ? data.gallery : [];
  localStorage.setItem("cbcc_cms_gallery", JSON.stringify(updatedGallery));

  if (auth.currentUser) {
    try {
      if (params.action === "delete") {
        await Promise.all(
          params.ids.map((id) =>
            deleteDoc(doc(db, "cms_gallery", sanitizeCmsDocId(id, "gallery"))).catch(() => {})
          )
        );
      } else {
        const affected = updatedGallery.filter((g) => params.ids.includes(g.id));
        await bestEffortSyncGalleryToFirestore(affected);
      }
    } catch {
      // ignore non-blocking Firestore error
    }
  }

  return updatedGallery;
}
