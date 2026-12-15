import html2canvas from "html2canvas";
import { jsPDF } from "jspdf";
import { getPageDimensionsMm } from "./noticePagination";
import type { PageOrientation, PageSizeOption } from "../types/noticeStudio";

export interface GeneratedNoticePdfResult {
  pdfBlob: Blob;
  pdfDataUri: string;
  pdfSizeBytes: number;
  pageCount: number;
}

async function waitForFontsAndImages(root: HTMLElement): Promise<void> {
  if (typeof document !== "undefined" && document.fonts?.ready) {
    try {
      await document.fonts.ready;
    } catch {
      // Continue cleanly
    }
  }

  const images = Array.from(root.querySelectorAll("img"));
  await Promise.all(
    images.map(
      (img) =>
        new Promise<void>((resolve) => {
          if (img.complete && img.naturalWidth > 0) {
            resolve();
            return;
          }
          const done = () => resolve();
          img.addEventListener("load", done, { once: true });
          img.addEventListener("error", done, { once: true });
          setTimeout(done, 3500);
        })
    )
  );
  await new Promise((r) => setTimeout(r, 80));
}

export async function blobToDataUri(blob: Blob): Promise<string> {
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Failed to encode PDF buffer"));
    reader.readAsDataURL(blob);
  });
}

/**
 * Generates an exact WYSIWYG high-DPI Bengali-capable multi-page PDF directly
 * from the rendered `.studio-page-sheet` page containers inside `containerEl`.
 */
export async function generateNoticePdfFromSheets(params: {
  containerEl: HTMLElement;
  pageSize: PageSizeOption;
  orientation: PageOrientation;
  fileName?: string;
  downloadImmediately?: boolean;
}): Promise<GeneratedNoticePdfResult> {
  const { containerEl, pageSize, orientation, fileName = "BNCC_Notice.pdf", downloadImmediately } = params;
  const sheetEls = Array.from(
    containerEl.querySelectorAll<HTMLElement>("[data-studio-sheet='true']")
  );
  if (sheetEls.length === 0) {
    throw new Error("No rendered document pages found for PDF export.");
  }

  await waitForFontsAndImages(containerEl);

  const dims = getPageDimensionsMm(pageSize, orientation);
  const pdf = new jsPDF({
    orientation: orientation === "Landscape" ? "landscape" : "portrait",
    unit: "mm",
    format: [dims.widthMm, dims.heightMm],
    compress: true,
  });

  for (let i = 0; i < sheetEls.length; i++) {
    const sheet = sheetEls[i];
    if (i > 0) {
      pdf.addPage([dims.widthMm, dims.heightMm], orientation === "Landscape" ? "landscape" : "portrait");
    }

    // Clone off-screen without preview zoom transforms so capture matches exact mm aspect ratio
    const clone = sheet.cloneNode(true) as HTMLElement;
    clone.style.transform = "none";
    clone.style.margin = "0";
    clone.style.boxShadow = "none";
    const wrapper = document.createElement("div");
    wrapper.style.position = "fixed";
    wrapper.style.left = "-100000px";
    wrapper.style.top = "0";
    wrapper.style.width = `${dims.widthMm}mm`;
    wrapper.style.height = `${dims.heightMm}mm`;
    wrapper.style.background = "#ffffff";
    wrapper.appendChild(clone);
    document.body.appendChild(wrapper);

    try {
      const canvas = await html2canvas(clone, {
        scale: 2.5,
        useCORS: true,
        allowTaint: true,
        backgroundColor: "#ffffff",
        logging: false,
        width: clone.offsetWidth,
        height: clone.offsetHeight,
      });

      const imgData = canvas.toDataURL("image/jpeg", 0.94);
      pdf.addImage(imgData, "JPEG", 0, 0, dims.widthMm, dims.heightMm, undefined, "FAST");
    } finally {
      wrapper.remove();
    }
  }

  if (downloadImmediately) {
    pdf.save(fileName.endsWith(".pdf") ? fileName : `${fileName}.pdf`);
  }

  const pdfBlob = pdf.output("blob");
  const pdfDataUri = await blobToDataUri(pdfBlob);
  return {
    pdfBlob,
    pdfDataUri,
    pdfSizeBytes: pdfBlob.size,
    pageCount: sheetEls.length,
  };
}
