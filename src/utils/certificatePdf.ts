import * as htmlToImage from "html-to-image";
import html2canvas from "html2canvas";
import jsPDF from "jspdf";
import { handleHtml2CanvasClone } from "../lib/pdfUtils";

const TRANSPARENT_PIXEL =
  "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

export class CandidatePhotoLoadError extends Error {
  public readonly sourceUrl: string;
  constructor(message: string, sourceUrl: string) {
    super(message);
    this.name = "CandidatePhotoLoadError";
    this.sourceUrl = sourceUrl;
  }
}

interface InlineResult {
  img: HTMLImageElement;
  originalSrc: string;
  inlined: boolean;
  role: string;
  error?: string;
  restore: () => void;
}

async function waitForImageReady(img: HTMLImageElement, timeoutMs = 4500): Promise<boolean> {
  if (img.complete && img.naturalWidth > 0) return true;
  if (img.complete && img.naturalWidth === 0) return false;
  return new Promise<boolean>((resolve) => {
    const t = setTimeout(() => resolve(img.complete && img.naturalWidth > 0), timeoutMs);
    img.onload = () => {
      clearTimeout(t);
      resolve(img.naturalWidth > 0);
    };
    img.onerror = () => {
      clearTimeout(t);
      resolve(false);
    };
  });
}

async function normalizeBlobToPngDataUrl(blob: Blob): Promise<string> {
  if (!blob || blob.size === 0) {
    throw new Error("EMPTY_IMAGE_BLOB");
  }
  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.crossOrigin = "anonymous";
    const loaded = await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), 6000);
      img.onload = () => {
        clearTimeout(timer);
        resolve(img.naturalWidth > 0 && img.naturalHeight > 0);
      };
      img.onerror = () => {
        clearTimeout(timer);
        resolve(false);
      };
      img.src = objectUrl;
    });

    if (!loaded) {
      throw new Error("IMAGE_DECODE_FAILED");
    }

    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, img.naturalWidth || 400);
    canvas.height = Math.max(1, img.naturalHeight || 480);
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("CANVAS_CONTEXT_UNAVAILABLE");
    }
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const pngDataUrl = canvas.toDataURL("image/png");
    if (!pngDataUrl || !pngDataUrl.startsWith("data:image/png")) {
      throw new Error("PNG_SERIALIZATION_FAILED");
    }
    return pngDataUrl;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function resolveImageToSafePngDataUrl(rawUrl: string): Promise<string> {
  const src = String(rawUrl || "").trim();
  if (!src) {
    throw new CandidatePhotoLoadError("Candidate photo URL is empty.", src);
  }

  if (src.startsWith("data:image/")) {
    const resp = await fetch(src);
    if (!resp.ok) {
      throw new CandidatePhotoLoadError("Unable to decode embedded candidate photo data URL.", src);
    }
    const blob = await resp.blob();
    return normalizeBlobToPngDataUrl(blob);
  }

  const isSameOrigin = (() => {
    try {
      const resolved = new URL(src, window.location.href);
      return resolved.origin === window.location.origin;
    } catch {
      return false;
    }
  })();

  // Attempt 1: Direct fetch (same-origin with credentials or CORS for public storage URLs)
  try {
    const response = await fetch(src, {
      mode: isSameOrigin ? "same-origin" : "cors",
      credentials: isSameOrigin ? "include" : "omit",
      cache: "no-store",
    });
    if (response.ok) {
      const blob = await response.blob();
      if (blob.type.startsWith("image/") || blob.size > 0) {
        return await normalizeBlobToPngDataUrl(blob);
      }
    }
  } catch {
    // Fall through to authenticated server image proxy for cross-origin URLs
  }

  // Attempt 2: Server-side authenticated SSRF-protected image proxy
  if (!isSameOrigin && /^https?:\/\//i.test(src)) {
    const proxyUrl = `/api/media/image-proxy?url=${encodeURIComponent(src)}`;
    const proxyResp = await fetch(proxyUrl, {
      method: "GET",
      credentials: "include",
      cache: "no-store",
    });
    if (!proxyResp.ok) {
      const errJson = (await proxyResp.json().catch(() => null)) as { error?: string } | null;
      throw new CandidatePhotoLoadError(
        errJson?.error || `Failed to load candidate photo via secure proxy (HTTP ${proxyResp.status}).`,
        src
      );
    }
    const proxyBlob = await proxyResp.blob();
    return normalizeBlobToPngDataUrl(proxyBlob);
  }

  throw new CandidatePhotoLoadError(
    "Candidate photo could not be fetched cleanly due to network, permissions, or CORS restrictions.",
    src
  );
}

async function inlineImageElementAsDataUrl(img: HTMLImageElement): Promise<InlineResult> {
  const originalSrc = img.getAttribute("src") || "";
  const role = img.getAttribute("data-cert-role") || "";

  if (!originalSrc) {
    return { img, originalSrc, inlined: true, role, restore: () => {} };
  }

  try {
    const cleanPngDataUrl = await resolveImageToSafePngDataUrl(originalSrc);
    img.setAttribute("src", cleanPngDataUrl);
    const decoded = await waitForImageReady(img, 3000);
    if (!decoded) {
      return {
        img,
        originalSrc,
        inlined: false,
        role,
        error: "Image failed to decode after conversion.",
        restore: () => {
          img.setAttribute("src", originalSrc);
        },
      };
    }
    return {
      img,
      originalSrc,
      inlined: true,
      role,
      restore: () => {
        img.setAttribute("src", originalSrc);
      },
    };
  } catch (err: any) {
    return {
      img,
      originalSrc,
      inlined: false,
      role,
      error: err?.message || "Failed to load image for PDF rendering.",
      restore: () => {
        img.setAttribute("src", originalSrc);
      },
    };
  }
}

async function captureElementAsPngDataUrl(element: HTMLElement): Promise<string> {
  if (document.fonts?.ready) {
    try {
      await document.fonts.ready;
    } catch {
      // Continue even if font readiness rejects
    }
  }

  const images = Array.from(element.querySelectorAll("img"));
  const inlineResults = await Promise.all(images.map((img) => inlineImageElementAsDataUrl(img)));
  await Promise.all(images.map((img) => waitForImageReady(img, 3000)));
  await new Promise((r) => setTimeout(r, 140));

  const failedCandidatePhoto = inlineResults.find(
    (r) =>
      !r.inlined &&
      r.originalSrc &&
      (r.role === "cadet-photo" ||
        (r.img.getAttribute("alt") || "").toLowerCase().includes("cadet"))
  );
  if (failedCandidatePhoto) {
    for (const res of inlineResults) {
      res.restore();
    }
    throw new CandidatePhotoLoadError(
      failedCandidatePhoto.error ||
        "Candidate photo failed to load cleanly for PDF generation. Retry loading the photo before finalizing.",
      failedCandidatePhoto.originalSrc
    );
  }

  const allInlined = inlineResults.every((r) => r.inlined);

  try {
    if (allInlined) {
      try {
        const png = await htmlToImage.toPng(element, {
          pixelRatio: 2.2,
          backgroundColor: "#FFFFFF",
          cacheBust: true,
          style: {
            transform: "none",
            boxShadow: "none",
          },
        });
        if (png && png.length > 1000) return png;
      } catch {
        // Fall through to html2canvas with fully inlined clean PNGs
      }
    }

    try {
      const canvas = await html2canvas(element, {
        scale: 2.2,
        useCORS: true,
        backgroundColor: "#FFFFFF",
        logging: false,
        onclone: handleHtml2CanvasClone,
      });
      const dataUrl = canvas.toDataURL("image/png");
      if (dataUrl && dataUrl.length > 1000) return dataUrl;
    } catch {
      // Fall through to strip only non-candidate decorative images if any failed
    }

    for (const res of inlineResults) {
      if (!res.inlined) {
        res.img.setAttribute("src", TRANSPARENT_PIXEL);
      }
    }
    await new Promise((r) => setTimeout(r, 80));
    const safeCanvas = await html2canvas(element, {
      scale: 2.2,
      useCORS: true,
      backgroundColor: "#FFFFFF",
      logging: false,
      onclone: handleHtml2CanvasClone,
    });
    return safeCanvas.toDataURL("image/png");
  } finally {
    for (const res of inlineResults) {
      if (res.originalSrc) {
        res.img.setAttribute("src", res.originalSrc);
      }
      res.restore();
    }
  }
}

export async function renderCertificateElementToPdf(
  element: HTMLElement,
  fileName: string
): Promise<{ pdf: jsPDF; pdfDataUri: string; pdfBlob: Blob; safeFileName: string }> {
  if (!element) {
    throw new Error("Certificate element is not ready for PDF generation.");
  }

  const imgData = await captureElementAsPngDataUrl(element);

  const pdf = new jsPDF({
    orientation: "landscape",
    unit: "mm",
    format: "a4",
  });
  const pdfWidth = pdf.internal.pageSize.getWidth();
  const pdfHeight = pdf.internal.pageSize.getHeight();
  pdf.addImage(imgData, "PNG", 0, 0, pdfWidth, pdfHeight, undefined, "FAST");

  const safeFileName = fileName.endsWith(".pdf") ? fileName : `${fileName}.pdf`;
  const pdfDataUri = pdf.output("datauristring");
  const pdfBlob = pdf.output("blob");
  return { pdf, pdfDataUri, pdfBlob, safeFileName };
}

export function triggerBlobDownload(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName.endsWith(".pdf") ? fileName : `${fileName}.pdf`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/**
 * Clean iframe-based print routine (avoids popup blockers & window.open).
 */
export async function printCertificateElement(element: HTMLElement, title = "BNCC Certificate") {
  if (!element) return;
  const dataUrl = await captureElementAsPngDataUrl(element);

  const iframe = document.createElement("iframe");
  iframe.style.position = "fixed";
  iframe.style.right = "0";
  iframe.style.bottom = "0";
  iframe.style.width = "0";
  iframe.style.height = "0";
  iframe.style.border = "0";
  document.body.appendChild(iframe);

  const doc = iframe.contentWindow?.document;
  if (!doc) {
    document.body.removeChild(iframe);
    return;
  }

  doc.open();
  doc.write(`<!doctype html>
<html>
<head>
  <title>${title.replace(/</g, "&lt;")}</title>
  <style>
    @page { size: A4 landscape; margin: 0; }
    html, body { margin: 0; padding: 0; background: #fff; width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; }
    img { width: 100%; height: 100%; max-width: 297mm; max-height: 210mm; object-fit: contain; display: block; }
  </style>
</head>
<body>
  <img src="${dataUrl}" />
</body>
</html>`);
  doc.close();

  setTimeout(() => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } finally {
      setTimeout(() => {
        if (iframe.parentNode) document.body.removeChild(iframe);
      }, 2500);
    }
  }, 350);
}
