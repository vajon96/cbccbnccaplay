import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Cake, Shield, Sparkles } from "lucide-react";
import { resolveMediaUrl } from "../lib/api";
import {
  OFFICIAL_BIRTHDAY_WISH_PARAGRAPHS,
  type PublicBirthdayCadet,
  formatBirthdayDateDDMonthYYYY,
  getDhakaClockParts,
  getDhakaDateParts,
  isBirthdayOnDhakaDate,
  sanitizeBirthdayPhotoUrl,
} from "../lib/cadetBirthday";
import {
  BIRTHDAY_HTML_EVENT_NAME,
  fetchPublicTodayBirthdays,
} from "../services/birthdayService";

const CONFETTI_PIECES = [
  { left: "6%", delay: "0s", duration: "6.4s", color: "#C5A059" },
  { left: "14%", delay: "1.3s", duration: "7.1s", color: "#E5C784" },
  { left: "23%", delay: "0.7s", duration: "6.8s", color: "#60A5FA" },
  { left: "34%", delay: "2.1s", duration: "7.4s", color: "#F43F5E" },
  { left: "46%", delay: "0.4s", duration: "6.2s", color: "#C5A059" },
  { left: "58%", delay: "1.8s", duration: "6.9s", color: "#34D399" },
  { left: "69%", delay: "0.9s", duration: "7.2s", color: "#E5C784" },
  { left: "79%", delay: "2.4s", duration: "6.6s", color: "#60A5FA" },
  { left: "89%", delay: "1.1s", duration: "7.0s", color: "#C5A059" },
  { left: "94%", delay: "2.8s", duration: "6.3s", color: "#F43F5E" },
] as const;

function BirthdayCakeIllustration() {
  return (
    <svg
      viewBox="0 0 96 96"
      className="w-16 h-16 sm:w-20 sm:h-20 shrink-0 drop-shadow-lg"
      aria-hidden="true"
    >
      {/* Candle flames */}
      <g className="bncc-candle-flame">
        <path d="M34 15 C31.5 20, 31.5 23.5, 34 25 C36.5 23.5, 36.5 20, 34 15 Z" fill="#FDE047" />
        <path d="M48 11 C45 17, 45 21.5, 48 23.5 C51 21.5, 51 17, 48 11 Z" fill="#FBBF24" />
        <path d="M62 15 C59.5 20, 59.5 23.5, 62 25 C64.5 23.5, 64.5 20, 62 15 Z" fill="#FDE047" />
      </g>

      {/* Candles */}
      <rect x="32" y="25" width="4" height="12" rx="1.5" fill="#F8FAFC" />
      <rect x="46" y="23" width="4" height="14" rx="1.5" fill="#E5C784" />
      <rect x="60" y="25" width="4" height="12" rx="1.5" fill="#F8FAFC" />

      {/* Upper tier */}
      <rect x="26" y="37" width="44" height="18" rx="5" fill="#0B3566" stroke="#C5A059" strokeWidth="1.5" />
      <path
        d="M26 42 Q31.5 47 37 42 T48 42 T59 42 T70 42"
        fill="none"
        stroke="#F8FAFC"
        strokeWidth="2.5"
        strokeLinecap="round"
      />

      {/* Lower tier */}
      <rect x="16" y="55" width="64" height="22" rx="6" fill="#062244" stroke="#C5A059" strokeWidth="1.8" />
      <path
        d="M16 61 Q22 66 28 61 T40 61 T52 61 T64 61 T80 61"
        fill="none"
        stroke="#C5A059"
        strokeWidth="2.2"
        strokeLinecap="round"
      />

      {/* Brass emblem star */}
      <circle cx="48" cy="69" r="4.5" fill="#C5A059" />
      <circle cx="48" cy="69" r="2" fill="#00152E" />

      {/* Cake plate */}
      <rect x="10" y="77" width="76" height="5" rx="2.5" fill="#C5A059" />
    </svg>
  );
}

function BalloonCluster({ side }: { side: "left" | "right" }) {
  return (
    <svg
      viewBox="0 0 110 130"
      className={`w-20 h-24 sm:w-24 sm:h-28 pointer-events-none select-none opacity-85 ${
        side === "left" ? "bncc-balloon-float" : "bncc-balloon-float-slow"
      }`}
      aria-hidden="true"
    >
      {/* Strings */}
      <path d="M32 76 Q28 100 35 124" stroke="#C5A059" strokeOpacity="0.55" strokeWidth="1.2" fill="none" />
      <path d="M58 64 Q60 94 55 124" stroke="#E5C784" strokeOpacity="0.65" strokeWidth="1.2" fill="none" />
      <path d="M82 82 Q78 104 75 124" stroke="#C5A059" strokeOpacity="0.55" strokeWidth="1.2" fill="none" />

      {/* Left Navy Balloon */}
      <ellipse cx="32" cy="48" rx="19" ry="24" fill="#0F4482" stroke="#C5A059" strokeWidth="1.2" />
      <ellipse cx="26" cy="40" rx="4.5" ry="8" fill="#FFFFFF" fillOpacity="0.18" transform="rotate(-18 26 40)" />
      <polygon points="32,72 29,76 35,76" fill="#0F4482" />

      {/* Center Gold Balloon */}
      <ellipse cx="58" cy="36" rx="21" ry="26" fill="#C5A059" />
      <ellipse cx="51" cy="28" rx="5" ry="9" fill="#FFFFFF" fillOpacity="0.28" transform="rotate(-18 51 28)" />
      <polygon points="58,62 55,66 61,66" fill="#C5A059" />

      {/* Right Crimson Balloon */}
      <ellipse cx="82" cy="54" rx="17" ry="22" fill="#A62C3C" stroke="#E5C784" strokeWidth="1.1" />
      <ellipse cx="77" cy="46" rx="3.8" ry="7" fill="#FFFFFF" fillOpacity="0.2" transform="rotate(-18 77 46)" />
      <polygon points="82,76 79,80 85,80" fill="#A62C3C" />
    </svg>
  );
}

function CadetPortrait({ cadet }: { cadet: PublicBirthdayCadet }) {
  const [imgFailed, setImgFailed] = useState(false);

  const resolvedSrc = useMemo(() => {
    const safeUrl = sanitizeBirthdayPhotoUrl(cadet.photoUrl);
    return safeUrl ? resolveMediaUrl(safeUrl) : "";
  }, [cadet.photoUrl]);

  const initials = useMemo(() => {
    const parts = String(cadet.fullName || "")
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    if (parts.length === 0) return "BN";
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
  }, [cadet.fullName]);

  if (!resolvedSrc || imgFailed) {
    return (
      <div
        className="w-full h-full flex flex-col items-center justify-center bg-gradient-to-br from-[#0B2E59] to-[#00152E] text-[#E5C784] select-none"
        aria-label={cadet.fullName}
      >
        <Shield className="w-7 h-7 mb-1.5 text-[#C5A059]" />
        <span className="text-xl font-extrabold font-display tracking-wider">{initials}</span>
      </div>
    );
  }

  return (
    <img
      src={resolvedSrc}
      alt={`${cadet.fullName} — Cadet ${cadet.cadetNumber}`}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setImgFailed(true)}
      className="w-full h-full object-cover object-top"
    />
  );
}

export function BirthdayWishesSection() {
  const [birthdays, setBirthdays] = useState<PublicBirthdayCadet[]>([]);
  const [loadedDhakaDate, setLoadedDhakaDate] = useState<string>("");
  const loadingRef = useRef(false);

  const loadTodayBirthdays = useCallback(async () => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    try {
      const data = await fetchPublicTodayBirthdays();
      setLoadedDhakaDate(data.dhakaDate);
      setBirthdays(data.birthdays);
    } finally {
      loadingRef.current = false;
    }
  }, []);

  useEffect(() => {
    void loadTodayBirthdays();
  }, [loadTodayBirthdays]);

  // Automatically re-check on Asia/Dhaka midnight rollover, tab focus, and periodic intervals
  useEffect(() => {
    const clock = getDhakaClockParts();
    const midnightTimeout = window.setTimeout(() => {
      // Immediately clear stale wishes at Dhaka midnight and query the new day
      setBirthdays([]);
      void loadTodayBirthdays();
    }, clock.msUntilMidnight + 1200);

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState && document.visibilityState !== "visible") return;
      const nowDhaka = getDhakaDateParts();
      if (loadedDhakaDate && nowDhaka.isoDate !== loadedDhakaDate) {
        setBirthdays([]);
      }
      void loadTodayBirthdays();
    };

    const periodicTimer = window.setInterval(() => {
      const nowDhaka = getDhakaDateParts();
      if (loadedDhakaDate && nowDhaka.isoDate !== loadedDhakaDate) {
        setBirthdays([]);
        void loadTodayBirthdays();
      }
    }, 60 * 1000);

    const refreshTimer = window.setInterval(() => {
      void loadTodayBirthdays();
    }, 15 * 60 * 1000);

    window.addEventListener("focus", handleVisibilityOrFocus);
    document.addEventListener("visibilitychange", handleVisibilityOrFocus);
    window.addEventListener(BIRTHDAY_HTML_EVENT_NAME, handleVisibilityOrFocus);

    return () => {
      window.clearTimeout(midnightTimeout);
      window.clearInterval(periodicTimer);
      window.clearInterval(refreshTimer);
      window.removeEventListener("focus", handleVisibilityOrFocus);
      document.removeEventListener("visibilitychange", handleVisibilityOrFocus);
      window.removeEventListener(BIRTHDAY_HTML_EVENT_NAME, handleVisibilityOrFocus);
    };
  }, [loadedDhakaDate, loadTodayBirthdays]);

  // Strict render-time guard for Asia/Dhaka date match
  const currentDhaka = getDhakaDateParts();
  const activeBirthdays = useMemo(() => {
    if (loadedDhakaDate && loadedDhakaDate !== currentDhaka.isoDate) {
      return [];
    }
    return birthdays.filter((c) =>
      isBirthdayOnDhakaDate(Number(c.birthMonth), Number(c.birthDay), currentDhaka)
    );
  }, [birthdays, loadedDhakaDate, currentDhaka]);

  // Completely hidden before birthday, after midnight, and on days without cadet birthdays
  if (activeBirthdays.length === 0) {
    return null;
  }

  const formattedToday = formatBirthdayDateDDMonthYYYY(
    currentDhaka.year,
    currentDhaka.month,
    currentDhaka.day
  );

  const isSingle = activeBirthdays.length === 1;
  const gridColsClass =
    activeBirthdays.length === 2
      ? "grid-cols-1 md:grid-cols-2"
      : "grid-cols-1 md:grid-cols-2 lg:grid-cols-3";

  return (
    <section
      aria-labelledby="bncc-birthday-wishes-heading"
      data-testid="birthday-wishes-section"
      className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8"
    >
      <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-[#00152E] via-[#002147] to-[#082B59] text-white border border-[#C5A059]/45 shadow-2xl p-6 sm:p-8 lg:p-10">
        {/* Subtle ceremonial ambient highlights */}
        <div
          className="pointer-events-none absolute -top-24 -left-24 w-72 h-72 rounded-full bg-[#C5A059]/12 blur-3xl"
          aria-hidden="true"
        />
        <div
          className="pointer-events-none absolute -bottom-24 -right-24 w-72 h-72 rounded-full bg-[#38BDF8]/10 blur-3xl"
          aria-hidden="true"
        />

        {/* Lightweight GPU-only CSS confetti */}
        <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
          {CONFETTI_PIECES.map((piece, idx) => (
            <span
              key={idx}
              className="bncc-confetti-piece absolute top-0 w-2 h-3 rounded-[2px]"
              style={{
                left: piece.left,
                backgroundColor: piece.color,
                animationDelay: piece.delay,
                animationDuration: piece.duration,
              }}
            />
          ))}
        </div>

        {/* Balloon decorations in upper corners */}
        <div className="hidden sm:block absolute -top-2 left-3 z-0" aria-hidden="true">
          <BalloonCluster side="left" />
        </div>
        <div className="hidden sm:block absolute -top-2 right-3 z-0" aria-hidden="true">
          <BalloonCluster side="right" />
        </div>

        <div className="relative z-10 space-y-8">
          {/* Celebration Banner Header */}
          <div className="flex flex-col items-center text-center max-w-2xl mx-auto space-y-3 sm:px-20">
            <BirthdayCakeIllustration />

            <div className="flex items-center justify-center gap-2 text-[#E5C784] text-[11px] font-bold uppercase tracking-[0.22em]">
              <Sparkles className="w-3.5 h-3.5 text-[#C5A059]" />
              <span>Cox&apos;s Bazar City College BNCC Platoon</span>
              <Sparkles className="w-3.5 h-3.5 text-[#C5A059]" />
            </div>

            <h2
              id="bncc-birthday-wishes-heading"
              className="text-2xl sm:text-3xl lg:text-4xl font-extrabold text-white font-display tracking-tight text-balance"
            >
              {isSingle
                ? "Happy Birthday, Dear Cadet"
                : `Celebrating ${activeBirthdays.length} Platoon Birthdays Today`}
            </h2>

            <p className="text-xs font-mono uppercase tracking-[0.18em] text-[#E5C784] tabular-nums">
              {formattedToday} · Bangladesh Standard Time
            </p>
          </div>

          {/* Spotlight Single-Cadet Card OR Multi-Cadet Grid */}
          {isSingle ? (
            (() => {
              const cadet = activeBirthdays[0];
              return (
                <article
                  data-testid={`birthday-cadet-card-${cadet.cadetNumber}`}
                  className="max-w-4xl mx-auto rounded-2xl bg-[#041731]/90 border border-[#C5A059]/35 p-6 sm:p-8 shadow-xl grid grid-cols-1 md:grid-cols-12 gap-6 sm:gap-8 items-center"
                >
                  <div className="md:col-span-4 flex justify-center">
                    <div className="relative w-44 h-44 sm:w-52 sm:h-52 rounded-2xl overflow-hidden border-2 border-[#C5A059] shadow-2xl bg-[#00152E]">
                      <CadetPortrait cadet={cadet} />
                    </div>
                  </div>

                  <div className="md:col-span-8 space-y-4 text-center md:text-left">
                    <div className="space-y-1.5">
                      <p className="text-xs font-mono font-bold uppercase tracking-[0.16em] text-[#C5A059] tabular-nums">
                        Cadet No: {cadet.cadetNumber}
                      </p>
                      <h3 className="text-2xl sm:text-3xl font-extrabold text-white font-display">
                        {cadet.fullName}
                      </h3>
                      {cadet.banglaName && (
                        <p className="text-sm font-medium text-slate-300">{cadet.banglaName}</p>
                      )}
                      <p className="text-xs sm:text-sm font-semibold text-[#E5C784] pt-0.5">
                        {cadet.wing} · {cadet.platoon}
                      </p>
                      <p className="text-xs text-slate-300">
                        {cadet.rank} · {cadet.isFormerCadet ? "Ex-Cadet" : "Active Cadet"} ·{" "}
                        {cadet.institution}
                      </p>
                    </div>

                    <div className="rounded-xl bg-white/[0.06] border border-white/10 p-4 sm:p-5 space-y-2 text-xs sm:text-sm text-slate-100 leading-relaxed">
                      <p className="font-extrabold text-[#FDE68A] text-sm sm:text-base flex items-center justify-center md:justify-start gap-2">
                        <Cake className="w-4 h-4 text-[#C5A059] shrink-0" />
                        <span>{OFFICIAL_BIRTHDAY_WISH_PARAGRAPHS[0]}</span>
                      </p>
                      <p className="text-slate-200">{OFFICIAL_BIRTHDAY_WISH_PARAGRAPHS[1]}</p>
                      <p className="font-semibold text-[#E5C784] pt-0.5">
                        {OFFICIAL_BIRTHDAY_WISH_PARAGRAPHS[2]}
                      </p>
                    </div>
                  </div>
                </article>
              );
            })()
          ) : (
            <div className="space-y-6">
              {/* Shared Platoon Wish Banner */}
              <div className="max-w-3xl mx-auto rounded-xl bg-white/[0.06] border border-[#C5A059]/30 p-5 text-center space-y-2">
                <p className="text-base sm:text-lg font-extrabold text-[#FDE68A]">
                  {OFFICIAL_BIRTHDAY_WISH_PARAGRAPHS[0]}
                </p>
                <p className="text-xs sm:text-sm text-slate-200 leading-relaxed">
                  {OFFICIAL_BIRTHDAY_WISH_PARAGRAPHS[1]}
                </p>
                <p className="text-xs sm:text-sm font-semibold text-[#E5C784]">
                  {OFFICIAL_BIRTHDAY_WISH_PARAGRAPHS[2]}
                </p>
              </div>

              {/* All Cadets Sharing Today's Birthday */}
              <div className={`grid ${gridColsClass} gap-5`}>
                {activeBirthdays.map((cadet) => (
                  <article
                    key={cadet.id || cadet.cadetNumber}
                    data-testid={`birthday-cadet-card-${cadet.cadetNumber}`}
                    className="rounded-2xl bg-[#041731]/90 border border-[#C5A059]/35 p-5 shadow-lg flex flex-col items-center text-center space-y-4 hover:border-[#C5A059] transition-colors"
                  >
                    <div className="w-32 h-32 sm:w-36 sm:h-36 rounded-2xl overflow-hidden border-2 border-[#C5A059] shadow-xl bg-[#00152E] shrink-0">
                      <CadetPortrait cadet={cadet} />
                    </div>

                    <div className="space-y-1.5 flex-1">
                      <p className="text-[11px] font-mono font-bold uppercase tracking-[0.16em] text-[#C5A059] tabular-nums">
                        Cadet No: {cadet.cadetNumber}
                      </p>
                      <h3 className="text-lg sm:text-xl font-extrabold text-white font-display leading-snug">
                        {cadet.fullName}
                      </h3>
                      {cadet.banglaName && (
                        <p className="text-xs text-slate-300">{cadet.banglaName}</p>
                      )}
                      <p className="text-xs font-semibold text-[#E5C784] pt-0.5">
                        {cadet.wing} · {cadet.platoon}
                      </p>
                      <p className="text-[11px] text-slate-300">
                        {cadet.rank} · {cadet.isFormerCadet ? "Ex-Cadet" : "Active Cadet"}
                      </p>
                    </div>

                    <div className="w-full pt-3 border-t border-white/10 text-xs text-slate-200 space-y-1">
                      <p className="font-bold text-[#FDE68A]">{OFFICIAL_BIRTHDAY_WISH_PARAGRAPHS[0]}</p>
                      <p className="text-[11px] text-slate-300 leading-relaxed">
                        {OFFICIAL_BIRTHDAY_WISH_PARAGRAPHS[2]}
                      </p>
                    </div>
                  </article>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
