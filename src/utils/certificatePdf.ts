import * as htmlToImage from "html-to-image";
import html2canvas from "html2canvas";
import jsPDF from "jspdf";
import { handleHtml2CanvasClone } from "../lib/pdfUtils";

const TRANSPARENT_PIXEL =
  "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

const PHOTO_FALLBACK_SVG =
  "data:image/svg+xml;charset=utf-8," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="138" height="168" viewBox="0 0 138 168"><rect width="138" height="168" fill="#E2E8F0"/><text x="69" y="84" text-anchor="middle" font-family="sans-serif" font-size="10" font-weight="700" fill="#475569">CADET PHOTO</text></svg>`
  );

interface InlineResult {
  img: HTMLImageElement;
  originalSrc: string;
  inlined: boolean;
  restore: () => void;
}

async function waitForImageReady(img: HTMLImageElement, timeoutMs = 1800) {
  if (img.complete) return;
  await new Promise<void>((resolve) => {
    const t = setTimeout(() => resolve(), timeoutMs);
    img.onload = () => {
      clearTimeout(t);
      resolve();
    };
    img.onerror = () => {
      clearTimeout(t);
      resolve();
    };
  });
}

async function inlineImageElementAsDataUrl(img: HTMLImageElement): Promise<InlineResult> {
  const originalSrc = img.getAttribute("src") || "";
  if (!originalSrc || originalSrc.startsWith("data:")) {
    return { img, originalSrc, inlined: true, restore: () => {} };
  }

  const isSameOrigin = (() => {
    try {
      const resolved = new URL(originalSrc, window.location.href);
      return resolved.origin === window.location.origin;
    } catch {
      return false;
    }
  })();

  try {
    const response = await fetch(originalSrc, {
      mode: isSameOrigin ? "same-origin" : "cors",
      credentials: isSameOrigin ? "include" : "omit",
    });
    if (!response.ok) {
      return { img, originalSrc, inlined: false, restore: () => {} };
    }
    const blob = await response.blob();
    const dataUrl = await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () =>
        resolve(typeof reader.result === "string" ? reader.result : "");
      reader.onerror = () => resolve("");
      reader.readAsDataURL(blob);
    });
    if (!dataUrl) {
      return { img, originalSrc, inlined: false, restore: () => {} };
    }
    img.setAttribute("src", dataUrl);
    await waitForImageReady(img, 1500);
    return {
      img,
      originalSrc,
      inlined: true,
      restore: () => {
        img.setAttribute("src", originalSrc);
      },
    };
  } catch {
    return { img, originalSrc, inlined: false, restore: () => {} };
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
  await Promise.all(images.map((img) => waitForImageReady(img, 2000)));
  await new Promise((r) => setTimeout(r, 140));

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
        // Fall through to html2canvas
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
      // Strip any untrusted/CORS-blocked external images so canvas is never tainted
    }

    // Safe fallback pass: neutralize non-inlined external images and re-render
    for (const res of inlineResults) {
      if (!res.inlined) {
        const alt = (res.img.getAttribute("alt") || "").toLowerCase();
        res.img.setAttribute(
          "src",
          alt.includes("photo") || alt.includes("cadet")
            ? PHOTO_FALLBACK_SVG
            : TRANSPARENT_PIXEL
        );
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
): Promise<{ pdf: jsPDF; pdfDataUri: string; safeFileName: string }> {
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
  return { pdf, pdfDataUri, safeFileName };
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
