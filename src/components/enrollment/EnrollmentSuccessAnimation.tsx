import { useEffect, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { ArrowRight, FileCheck } from "lucide-react";

interface EnrollmentSuccessAnimationProps {
  applicationId: string;
  applicantName: string;
  sessionLabel?: string;
  onContinue: () => void;
  autoRedirectMs?: number;
}

const BURST_RAYS = [
  { angle: 0, distance: 66, color: "#C5A059", length: 12 },
  { angle: 45, distance: 62, color: "#16865A", length: 9 },
  { angle: 90, distance: 66, color: "#C5A059", length: 12 },
  { angle: 135, distance: 62, color: "#16865A", length: 9 },
  { angle: 180, distance: 66, color: "#C5A059", length: 12 },
  { angle: 225, distance: 62, color: "#16865A", length: 9 },
  { angle: 270, distance: 66, color: "#C5A059", length: 12 },
  { angle: 315, distance: 62, color: "#16865A", length: 9 },
];

export function EnrollmentSuccessAnimation({
  applicationId,
  applicantName,
  sessionLabel,
  onContinue,
  autoRedirectMs = 2400,
}: EnrollmentSuccessAnimationProps) {
  const prefersReducedMotion = useReducedMotion();
  const [secondsLeft, setSecondsLeft] = useState(() => Math.ceil(autoRedirectMs / 1000));

  useEffect(() => {
    const redirectTimer = window.setTimeout(() => {
      onContinue();
    }, autoRedirectMs);

    const interval = window.setInterval(() => {
      setSecondsLeft((prev) => (prev > 1 ? prev - 1 : 1));
    }, 1000);

    return () => {
      window.clearTimeout(redirectTimer);
      window.clearInterval(interval);
    };
  }, [autoRedirectMs, onContinue]);

  return (
    <motion.div
      role="status"
      aria-live="polite"
      initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
      className="py-8 md:py-12 px-4 flex flex-col items-center text-center max-w-xl mx-auto"
    >
      {/* Animated Seal & Checkmark Crest */}
      <div className="relative w-40 h-40 flex items-center justify-center mb-8">
        {/* Expanding Emerald Halo */}
        {!prefersReducedMotion && (
          <>
            <motion.div
              initial={{ scale: 0.65, opacity: 0.55 }}
              animate={{ scale: 1.55, opacity: 0 }}
              transition={{ duration: 1.15, ease: [0.16, 1, 0.3, 1] }}
              className="absolute inset-4 rounded-full border-2 border-[#16865A]/45 pointer-events-none"
            />
            <motion.div
              initial={{ scale: 0.75, opacity: 0.45 }}
              animate={{ scale: 1.85, opacity: 0 }}
              transition={{ duration: 1.4, delay: 0.12, ease: [0.16, 1, 0.3, 1] }}
              className="absolute inset-4 rounded-full border border-[#C5A059]/50 pointer-events-none"
            />
          </>
        )}

        {/* Geometric Burst Rays */}
        {!prefersReducedMotion &&
          BURST_RAYS.map((ray, index) => {
            const rad = (ray.angle * Math.PI) / 180;
            const tx = Math.cos(rad) * ray.distance;
            const ty = Math.sin(rad) * ray.distance;
            return (
              <motion.span
                key={ray.angle}
                initial={{ opacity: 0, scale: 0.4, x: 0, y: 0, rotate: ray.angle + 90 }}
                animate={{
                  opacity: [0, 1, 0],
                  scale: [0.5, 1.1, 0.8],
                  x: [0, tx * 0.72, tx],
                  y: [0, ty * 0.72, ty],
                }}
                transition={{
                  duration: 0.85,
                  delay: 0.22 + index * 0.02,
                  ease: [0.16, 1, 0.3, 1],
                }}
                style={{
                  backgroundColor: ray.color,
                  height: `${ray.length}px`,
                }}
                className="absolute w-1 rounded-full pointer-events-none"
              />
            );
          })}

        {/* Rotating Outer Brass Crest Ring */}
        <motion.svg
          viewBox="0 0 120 120"
          className="absolute inset-0 w-full h-full"
          initial={prefersReducedMotion ? false : { rotate: -35, scale: 0.82, opacity: 0 }}
          animate={{ rotate: 0, scale: 1, opacity: 1 }}
          transition={{ duration: 0.65, ease: [0.16, 1, 0.3, 1] }}
          aria-hidden="true"
        >
          <circle
            cx="60"
            cy="60"
            r="54"
            fill="none"
            stroke="#C5A059"
            strokeWidth="2"
            strokeDasharray="6 5"
          />
          <circle
            cx="60"
            cy="60"
            r="46"
            fill="none"
            stroke="#002147"
            strokeOpacity="0.14"
            strokeWidth="1.5"
          />
        </motion.svg>

        {/* Core Emerald Emblem & Animated Checkmark Path */}
        <motion.div
          initial={prefersReducedMotion ? false : { scale: 0.55, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{
            type: "spring",
            stiffness: 280,
            damping: 20,
            delay: prefersReducedMotion ? 0 : 0.06,
          }}
          className="relative w-24 h-24 rounded-full bg-[#16865A] shadow-[0_18px_40px_-10px_rgba(22,134,90,0.48)] flex items-center justify-center ring-4 ring-white"
        >
          <svg
            viewBox="0 0 52 52"
            className="w-12 h-12 text-white"
            fill="none"
            aria-hidden="true"
          >
            <motion.path
              d="M14 27.5L22.5 36L38.5 18"
              stroke="currentColor"
              strokeWidth="4.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              initial={prefersReducedMotion ? { pathLength: 1 } : { pathLength: 0 }}
              animate={{ pathLength: 1 }}
              transition={{
                duration: 0.48,
                delay: prefersReducedMotion ? 0 : 0.24,
                ease: [0.16, 1, 0.3, 1],
              }}
            />
          </svg>
        </motion.div>
      </div>

      {/* Confirmation Typography */}
      <motion.div
        initial={prefersReducedMotion ? false : { opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4, delay: prefersReducedMotion ? 0 : 0.25 }}
        className="space-y-3"
      >
        <p className="text-xs font-bold uppercase tracking-[0.2em] text-[#16865A]">
          Enrollment Confirmed
        </p>
        <h2 className="text-2xl md:text-3xl font-extrabold text-[#002147] font-display text-balance">
          আবেদন সফলভাবে সম্পন্ন হয়েছে!
        </h2>
        <p className="text-sm md:text-base text-slate-600 leading-relaxed max-w-md mx-auto">
          অভিনন্দন{applicantName ? `, ${applicantName}` : ""}। আপনার ক্যাডেট ভর্তি আবেদনটি সফলভাবে প্লাটুন ডেটাবেজে সংরক্ষিত হয়েছে।
        </p>
      </motion.div>

      {/* Clean Hairline Metadata Summary (Unboxed) */}
      <motion.div
        initial={prefersReducedMotion ? false : { opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4, delay: prefersReducedMotion ? 0 : 0.35 }}
        className="w-full mt-7 pt-6 pb-6 border-y border-slate-200 flex flex-wrap items-center justify-center gap-x-4 gap-y-2 text-sm"
      >
        <div className="flex items-center gap-2">
          <span className="text-slate-500 font-medium">আবেদন আইডি:</span>
          <span className="font-mono font-extrabold text-[#002147] tabular-nums">
            {applicationId}
          </span>
        </div>
        <span className="text-slate-300" aria-hidden="true">
          ·
        </span>
        <div className="flex items-center gap-2">
          <span className="text-slate-500 font-medium">অবস্থা:</span>
          <span className="font-bold text-[#16865A]">Pending Verification</span>
        </div>
        {sessionLabel && (
          <>
            <span className="text-slate-300" aria-hidden="true">
              ·
            </span>
            <div className="flex items-center gap-2">
              <span className="text-slate-500 font-medium">সেশন:</span>
              <span className="font-semibold text-slate-800 tabular-nums">{sessionLabel}</span>
            </div>
          </>
        )}
      </motion.div>

      {/* Auto-Redirect Progress & Primary Action */}
      <motion.div
        initial={prefersReducedMotion ? false : { opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4, delay: prefersReducedMotion ? 0 : 0.45 }}
        className="w-full max-w-sm mt-7 space-y-5"
      >
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
            <span className="inline-flex items-center gap-1.5">
              <FileCheck className="w-3.5 h-3.5 text-[#C5A059]" />
              প্রবেশপত্র তৈরি হচ্ছে...
            </span>
            <span className="tabular-nums font-mono">{secondsLeft}s</span>
          </div>
          <div className="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
            <motion.div
              initial={{ scaleX: prefersReducedMotion ? 1 : 0 }}
              animate={{ scaleX: 1 }}
              transition={{
                duration: prefersReducedMotion ? 0 : autoRedirectMs / 1000,
                ease: "linear",
              }}
              style={{ transformOrigin: "left" }}
              className="h-full bg-gradient-to-r from-[#002147] via-[#16865A] to-[#C5A059]"
            />
          </div>
        </div>

        <button
          type="button"
          onClick={onContinue}
          className="w-full inline-flex items-center justify-center gap-2.5 px-8 py-4 bg-[#002147] text-white rounded-2xl font-bold text-sm hover:bg-[#0B2545] transition-colors shadow-lg shadow-[#002147]/20 active:scale-[0.98] cursor-pointer whitespace-nowrap"
        >
          <span>এখনই প্রবেশপত্র দেখুন (View Admit Card)</span>
          <ArrowRight className="w-4 h-4 shrink-0" />
        </button>
      </motion.div>
    </motion.div>
  );
}
