import React, { useEffect, useRef, useState } from "react";
import { Camera, CheckCircle2, ImagePlus, Move, RotateCcw, Trash2, Upload, X, ZoomIn, ZoomOut } from "lucide-react";
import { resolveMediaUrl } from "../../lib/api";

interface ProfilePhotoCropModalProps {
  open: boolean;
  onClose: () => void;
  currentPhotoUrl?: string;
  originalPhotoUrl?: string;
  hasPersonalPhoto?: boolean;
  subjectName: string;
  title?: string;
  subtitle?: string;
  onSaveCroppedPhoto: (payload: {
    fileName: string;
    mimeType: string;
    dataBase64: string;
  }) => Promise<void>;
  onRemovePersonalPhoto?: () => Promise<void>;
}

const PREVIEW_SIZE = 280;
const EXPORT_SIZE = 640;

export function ProfilePhotoCropModal({
  open,
  onClose,
  currentPhotoUrl,
  originalPhotoUrl,
  hasPersonalPhoto = false,
  subjectName,
  title = "Change Profile Photo",
  subtitle = "Upload a clear photograph for your personal profile. Central Database photos remain preserved separately.",
  onSaveCroppedPhoto,
  onRemovePersonalPhoto,
}: ProfilePhotoCropModalProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);

  const [selectedFileName, setSelectedFileName] = useState("profile-photo.jpg");
  const [selectedMimeType, setSelectedMimeType] = useState<"image/jpeg" | "image/png" | "image/webp">("image/jpeg");
  const [imageReady, setImageReady] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const dragStartRef = useRef<{ x: number; y: number; startX: number; startY: number } | null>(null);
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      imageRef.current = null;
      setImageReady(false);
      setZoom(1);
      setOffset({ x: 0, y: 0 });
      setError(null);
      setSaving(false);
    }
  }, [open]);

  const drawCanvas = () => {
    const canvas = canvasRef.current;
    const img = imageRef.current;
    if (!canvas || !img) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.clearRect(0, 0, PREVIEW_SIZE, PREVIEW_SIZE);
    ctx.fillStyle = "#0f172a";
    ctx.fillRect(0, 0, PREVIEW_SIZE, PREVIEW_SIZE);

    const coverScale = Math.max(PREVIEW_SIZE / img.naturalWidth, PREVIEW_SIZE / img.naturalHeight);
    const drawScale = coverScale * zoom;
    const drawW = img.naturalWidth * drawScale;
    const drawH = img.naturalHeight * drawScale;

    const maxPanX = Math.max(0, (drawW - PREVIEW_SIZE) / 2);
    const maxPanY = Math.max(0, (drawH - PREVIEW_SIZE) / 2);
    const clampedX = Math.max(-maxPanX, Math.min(maxPanX, offset.x));
    const clampedY = Math.max(-maxPanY, Math.min(maxPanY, offset.y));

    const dx = (PREVIEW_SIZE - drawW) / 2 + clampedX;
    const dy = (PREVIEW_SIZE - drawH) / 2 + clampedY;

    ctx.drawImage(img, dx, dy, drawW, drawH);

    // Subtle square/rule-of-thirds frame overlay
    ctx.strokeStyle = "rgba(255, 255, 255, 0.25)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(PREVIEW_SIZE / 3, 0);
    ctx.lineTo(PREVIEW_SIZE / 3, PREVIEW_SIZE);
    ctx.moveTo((PREVIEW_SIZE * 2) / 3, 0);
    ctx.lineTo((PREVIEW_SIZE * 2) / 3, PREVIEW_SIZE);
    ctx.moveTo(0, PREVIEW_SIZE / 3);
    ctx.lineTo(PREVIEW_SIZE, PREVIEW_SIZE / 3);
    ctx.moveTo(0, (PREVIEW_SIZE * 2) / 3);
    ctx.lineTo(PREVIEW_SIZE, (PREVIEW_SIZE * 2) / 3);
    ctx.stroke();

    ctx.strokeStyle = "rgba(197, 160, 89, 0.9)";
    ctx.lineWidth = 2;
    ctx.strokeRect(2, 2, PREVIEW_SIZE - 4, PREVIEW_SIZE - 4);
  };

  useEffect(() => {
    if (imageReady) {
      drawCanvas();
    }
  });

  if (!open) return null;

  const handleFilePicked = (file?: File | null) => {
    if (!file) return;
    setError(null);
    const cleanType = file.type.toLowerCase();
    if (!["image/jpeg", "image/jpg", "image/png", "image/webp"].includes(cleanType)) {
      setError("অনুগ্রহ করে JPG, PNG অথবা WEBP ফরম্যাটের ছবি নির্বাচন করুন।");
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setError("ছবির আকার সর্বোচ্চ ১০ মেগাবাইটের মধ্যে হতে হবে।");
      return;
    }

    const outMime: "image/jpeg" | "image/png" | "image/webp" =
      cleanType === "image/png" ? "image/png" : cleanType === "image/webp" ? "image/webp" : "image/jpeg";
    setSelectedFileName(file.name || "profile-photo.jpg");
    setSelectedMimeType(outMime);

    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || "");
      const img = new Image();
      img.onload = () => {
        imageRef.current = img;
        setZoom(1);
        setOffset({ x: 0, y: 0 });
        setImageReady(true);
      };
      img.onerror = () => {
        setError("নির্বাচিত ছবিটি পড়া যায়নি। অনুগ্রহ করে অন্য একটি ছবি দিন।");
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!imageReady) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
    dragStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      startX: offset.x,
      startY: offset.y,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragging || !dragStartRef.current || !imageRef.current) return;
    const img = imageRef.current;
    const coverScale = Math.max(PREVIEW_SIZE / img.naturalWidth, PREVIEW_SIZE / img.naturalHeight);
    const drawScale = coverScale * zoom;
    const maxPanX = Math.max(0, (img.naturalWidth * drawScale - PREVIEW_SIZE) / 2);
    const maxPanY = Math.max(0, (img.naturalHeight * drawScale - PREVIEW_SIZE) / 2);
    const nextX = Math.max(-maxPanX, Math.min(maxPanX, dragStartRef.current.startX + (e.clientX - dragStartRef.current.x)));
    const nextY = Math.max(-maxPanY, Math.min(maxPanY, dragStartRef.current.startY + (e.clientY - dragStartRef.current.y)));
    setOffset({ x: nextX, y: nextY });
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (dragging) {
      setDragging(false);
      dragStartRef.current = null;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
    }
  };

  const handleSave = async () => {
    const img = imageRef.current;
    if (!img || !imageReady) {
      setError("প্রথমে একটি নতুন ছবি নির্বাচন করুন।");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const exportCanvas = document.createElement("canvas");
      exportCanvas.width = EXPORT_SIZE;
      exportCanvas.height = EXPORT_SIZE;
      const ctx = exportCanvas.getContext("2d");
      if (!ctx) throw new Error("Canvas context unavailable");

      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, EXPORT_SIZE, EXPORT_SIZE);

      const coverScale = Math.max(PREVIEW_SIZE / img.naturalWidth, PREVIEW_SIZE / img.naturalHeight);
      const drawScale = coverScale * zoom;
      const drawW = img.naturalWidth * drawScale;
      const drawH = img.naturalHeight * drawScale;
      const maxPanX = Math.max(0, (drawW - PREVIEW_SIZE) / 2);
      const maxPanY = Math.max(0, (drawH - PREVIEW_SIZE) / 2);
      const clampedX = Math.max(-maxPanX, Math.min(maxPanX, offset.x));
      const clampedY = Math.max(-maxPanY, Math.min(maxPanY, offset.y));
      const ratio = EXPORT_SIZE / PREVIEW_SIZE;

      const dx = ((PREVIEW_SIZE - drawW) / 2 + clampedX) * ratio;
      const dy = ((PREVIEW_SIZE - drawH) / 2 + clampedY) * ratio;

      ctx.drawImage(img, dx, dy, drawW * ratio, drawH * ratio);

      const exportMime = selectedMimeType === "image/png" ? "image/png" : "image/jpeg";
      const dataBase64 = exportCanvas.toDataURL(exportMime, 0.9);
      await onSaveCroppedPhoto({
        fileName: selectedFileName,
        mimeType: exportMime,
        dataBase64,
      });
      onClose();
    } catch (err: any) {
      setError(err?.message || "ছবি আপলোড সম্পন্ন হয়নি। অনুগ্রহ করে আবার চেষ্টা করুন।");
    } finally {
      setSaving(false);
    }
  };

  const handleRemove = async () => {
    if (!onRemovePersonalPhoto) return;
    setRemoving(true);
    setError(null);
    try {
      await onRemovePersonalPhoto();
      onClose();
    } catch (err: any) {
      setError(err?.message || "ছবি মুছে ফেলা সম্ভব হয়নি।");
    } finally {
      setRemoving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[80] bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white rounded-3xl max-w-xl w-full shadow-2xl border border-slate-200 overflow-hidden my-auto">
        <div className="bg-[#002147] text-white px-6 py-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-white/10 text-[#C5A059] flex items-center justify-center shrink-0">
              <Camera size={20} />
            </div>
            <div className="min-w-0">
              <h3 className="font-bold text-base truncate">{title}</h3>
              <p className="text-[11px] text-slate-300 truncate">{subjectName}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl hover:bg-white/10 text-slate-300 hover:text-white cursor-pointer"
            aria-label="Close modal"
          >
            <X size={18} />
          </button>
        </div>

        <div className="p-6 space-y-5">
          <p className="text-xs text-slate-600 leading-relaxed">{subtitle}</p>

          {originalPhotoUrl && (
            <div className="flex items-center gap-3 p-3 rounded-2xl bg-amber-50 border border-amber-200">
              <img
                src={resolveMediaUrl(originalPhotoUrl)}
                alt="Original historical record photo"
                className="w-11 h-11 rounded-xl object-cover border border-amber-300 shrink-0"
                referrerPolicy="no-referrer"
              />
              <div className="text-[11px] text-amber-900">
                <span className="font-bold block">Original Historical Photo Preserved</span>
                Replacing your active profile photograph will never overwrite or delete your original central database record photograph.
              </div>
            </div>
          )}

          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
            className="hidden"
            onChange={(e) => handleFilePicked(e.target.files?.[0])}
          />

          <div className="flex flex-col sm:flex-row items-center gap-6">
            <div className="flex flex-col items-center gap-2 shrink-0">
              {imageReady ? (
                <canvas
                  ref={canvasRef}
                  width={PREVIEW_SIZE}
                  height={PREVIEW_SIZE}
                  onPointerDown={handlePointerDown}
                  onPointerMove={handlePointerMove}
                  onPointerUp={handlePointerUp}
                  onPointerCancel={handlePointerUp}
                  className={`rounded-2xl border-2 border-[#002147]/20 shadow-md touch-none ${
                    dragging ? "cursor-grabbing" : "cursor-grab"
                  }`}
                />
              ) : (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="w-[260px] h-[260px] rounded-2xl border-2 border-dashed border-slate-300 hover:border-[#002147] bg-slate-50 flex flex-col items-center justify-center p-5 text-center transition-colors cursor-pointer group"
                >
                  {currentPhotoUrl ? (
                    <img
                      src={resolveMediaUrl(currentPhotoUrl)}
                      alt={subjectName}
                      className="w-24 h-24 rounded-2xl object-cover border border-slate-200 mb-3 shadow-sm"
                      referrerPolicy="no-referrer"
                    />
                  ) : (
                    <div className="w-16 h-16 rounded-2xl bg-[#002147]/5 text-[#002147] flex items-center justify-center mb-3 group-hover:bg-[#002147] group-hover:text-white transition-colors">
                      <ImagePlus size={28} />
                    </div>
                  )}
                  <span className="text-sm font-bold text-[#002147]">Choose Photo to Crop</span>
                  <span className="text-[11px] text-slate-500 mt-1">
                    Supports JPG, PNG, or WEBP
                  </span>
                </button>
              )}
              {imageReady && (
                <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
                  <Move size={12} /> Drag image to reposition crop area
                </div>
              )}
            </div>

            <div className="flex-1 w-full space-y-4">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="w-full py-2.5 px-4 rounded-xl border border-slate-200 hover:border-[#002147] hover:bg-slate-50 text-xs font-bold text-slate-800 flex items-center justify-center gap-2 cursor-pointer"
              >
                <Upload size={14} className="text-[#002147]" />
                {imageReady ? "Select Different Image" : "Browse File (JPG / PNG / WEBP)"}
              </button>

              {imageReady && (
                <>
                  <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-2.5">
                    <div className="flex items-center justify-between text-xs font-bold text-slate-700">
                      <span className="flex items-center gap-1.5">
                        <ZoomIn size={14} className="text-[#002147]" /> Zoom Level
                      </span>
                      <span className="font-mono text-[#002147]">{zoom.toFixed(2)}x</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <ZoomOut size={14} className="text-slate-400 shrink-0" />
                      <input
                        type="range"
                        min={1}
                        max={3}
                        step={0.05}
                        value={zoom}
                        onChange={(e) => setZoom(parseFloat(e.target.value))}
                        className="w-full accent-[#002147]"
                      />
                      <ZoomIn size={14} className="text-slate-400 shrink-0" />
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setZoom(1);
                        setOffset({ x: 0, y: 0 });
                      }}
                      className="text-[11px] font-bold text-slate-600 hover:text-[#002147] inline-flex items-center gap-1 cursor-pointer"
                    >
                      <RotateCcw size={12} /> Reset Crop & Position
                    </button>
                  </div>

                  <div className="text-[11px] text-slate-500 bg-slate-50 rounded-xl p-3 border border-slate-200">
                    Output resolution: <span className="font-bold text-slate-700">640 × 640 px</span> · File:{" "}
                    <span className="font-mono text-slate-700">{selectedFileName}</span>
                  </div>
                </>
              )}
            </div>
          </div>

          {error && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-semibold text-red-700">
              {error}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
            <div>
              {hasPersonalPhoto && onRemovePersonalPhoto && (
                <button
                  type="button"
                  onClick={handleRemove}
                  disabled={saving || removing}
                  className="px-4 py-2.5 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-xs font-bold text-rose-700 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Trash2 size={14} />
                  {removing ? "Removing..." : "Remove Personal Photo"}
                </button>
              )}
            </div>
            <div className="flex items-center gap-3 ml-auto">
              <button
                type="button"
                onClick={onClose}
                disabled={saving || removing}
                className="px-4 py-2.5 rounded-xl border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!imageReady || saving || removing}
                onClick={handleSave}
                className="px-5 py-2.5 rounded-xl bg-[#002147] hover:bg-[#003366] text-white text-xs font-bold inline-flex items-center gap-2 disabled:opacity-50 cursor-pointer shadow-sm"
              >
                <CheckCircle2 size={14} />
                {saving ? "Uploading Photo..." : "Save Profile Photo"}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
