import * as htmlToImage from "html-to-image";
import html2canvas from "html2canvas";
import jsPDF from "jspdf";
import { handleHtml2CanvasClone } from "../lib/pdfUtils";

async function inlineImageElementAsDataUrl(img: HTMLImageElement): Promise<() => void> {
  const originalSrc = img.getAttribute("src") || "";
  if (!originalSrc || originalSrc.startsWith("data:")) {
    return () => {};
  }
  try {
    const response = await fetch(originalSrc, { mode: "cors", credentials: "omit" });
    if (!response.ok) return () => {};
    const blob = await response.blob();
    const dataUrl = await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () =>
        resolve(typeof reader.result === "string" ? reader.result : "");
      reader.onerror = () => resolve("");
      reader.readAsDataURL(blob);
    });
    if (!dataUrl) return () => {};
    img.setAttribute("src", dataUrl);
    await new Promise<void>((resolve) => {
      if (img.complete) return resolve();
      img.onload = () => resolve();
      img.onerror = () => resolve();
      setTimeout(() => resolve(), 1500);
    });
    return () => {
      img.setAttribute("src", originalSrc);
    };
  } catch {
    return () => {};
  }
}

export async function renderCertificateElementToPdf(
  element: HTMLElement,
  fileName: string
): Promise<{ pdf: jsPDF; pdfDataUri: string; safeFileName: string }> {
  if (!element) {
    throw new Error("Certificate element is not ready for PDF generation.");
  }

  if (document.fonts?.ready) {
    try {
      await document.fonts.ready;
    } catch {
      // Continue even if font readiness rejects
    }
  }

  const images = Array.from(element.querySelectorAll("img"));
  const restorers = await Promise.all(images.map((img) => inlineImageElementAsDataUrl(img)));

  await Promise.all(
    images.map((img) => {
      if (img.complete) return Promise.resolve();
      return new Promise<void>((resolve) => {
        img.onload = () => resolve();
        img.onerror = () => resolve();
        setTimeout(() => resolve(), 2500);
      });
    })
  );

  await new Promise((r) => setTimeout(r, 150));

  let imgData = "";
  try {
    imgData = await htmlToImage.toPng(element, {
      pixelRatio: 2.2,
      backgroundColor: "#FFFFFF",
      cacheBust: true,
      style: {
        transform: "none",
        boxShadow: "none",
      },
    });
  } catch {
    const canvas = await html2canvas(element, {
      scale: 2.2,
      useCORS: true,
      backgroundColor: "#FFFFFF",
      logging: false,
      onclone: handleHtml2CanvasClone,
    });
    imgData = canvas.toDataURL("image/png");
  } finally {
    restorers.forEach((restore) => restore());
  }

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
  const images = Array.from(element.querySelectorAll("img"));
  const restorers = await Promise.all(images.map((img) => inlineImageElementAsDataUrl(img)));

  let dataUrl = "";
  try {
    dataUrl = await htmlToImage.toPng(element, {
      pixelRatio: 2.2,
      backgroundColor: "#FFFFFF",
      cacheBust: true,
    });
  } catch {
    const canvas = await html2canvas(element, {
      scale: 2.2,
      useCORS: true,
      backgroundColor: "#FFFFFF",
      onclone: handleHtml2CanvasClone,
    });
    dataUrl = canvas.toDataURL("image/png");
  } finally {
    restorers.forEach((restore) => restore());
  }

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
