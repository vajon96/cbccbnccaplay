import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Award,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  FileCheck2,
  Loader2,
  RotateCcw,
  Send,
  Share2,
  ShieldCheck,
  User,
  XCircle,
} from "lucide-react";
import { ExamNavbar } from "../components/exam/ExamNavbar";
import { useDocumentMeta } from "../hooks/useDocumentMeta";
import { appRouteUrl } from "../lib/api";
import {
  fetchPublicAnsarVdpTestMeta,
  resumePublicAnsarVdpAttempt,
  savePublicAnsarVdpAnswer,
  startPublicAnsarVdpAttempt,
  submitPublicAnsarVdpAttempt,
} from "../services/ansarVdpService";
import {
  AnsarVdpOptionKey,
  AnsarVdpPublicTestMeta,
  AnsarVdpResult,
  AnsarVdpSanitizedQuestion,
} from "../types/ansarVdp";

function formatClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function formatDurationReadable(totalSeconds: number): string {
  const safe = Math.max(1, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  if (mins === 0) return `${secs} সেকেন্ড`;
  return `${mins} মিনিট ${secs} সেকেন্ড`;
}

export function AnsarVdpTestRunner() {
  const { testId: rawTestId } = useParams<{ testId: string }>();
  const [searchParams] = useSearchParams();
  const isPreview = searchParams.get("preview") === "1";
  const testId = (rawTestId || "").trim().toUpperCase();
  const storageKey = `cbcc_ansar_vdp_attempt_${testId}`;

  useDocumentMeta({
    title: `${testId || "Model Test"} — আনসার ও ভিডিপি প্রস্তুতি | CBCC Exam Portal`,
    description:
      "অনলাইনে আনসার ও ভিডিপি উপজেলা প্রশিক্ষক প্রস্তুতির অনুশীলনমূলক MCQ পরীক্ষা ও তাৎক্ষণিক ফলাফল।",
  });

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [testMeta, setTestMeta] = useState<AnsarVdpPublicTestMeta | null>(null);

  // Stage 1: Name Entry
  const [candidateName, setCandidateName] = useState("");
  const [starting, setStarting] = useState(false);

  // Stage 2: Active Attempt
  const [attemptId, setAttemptId] = useState<string | null>(null);
  const [attemptToken, setAttemptToken] = useState<string | null>(null);
  const [questions, setQuestions] = useState<AnsarVdpSanitizedQuestion[]>([]);
  const [answers, setAnswers] = useState<Record<string, AnsarVdpOptionKey>>({});
  const [currentIdx, setCurrentIdx] = useState(0);
  const [remainingSeconds, setRemainingSeconds] = useState<number>(0);
  const [savingAnswer, setSavingAnswer] = useState(false);
  const [confirmSubmitOpen, setConfirmSubmitOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [mobilePaletteOpen, setMobilePaletteOpen] = useState(false);

  // Stage 3: Result
  const [result, setResult] = useState<AnsarVdpResult | null>(null);
  const [showAnswerSheet, setShowAnswerSheet] = useState(false);
  const [reviewFilter, setReviewFilter] = useState<"ALL" | "correct" | "wrong" | "unanswered">("ALL");
  const [copiedResult, setCopiedResult] = useState(false);

  const answersRef = useRef(answers);
  answersRef.current = answers;
  const submittingRef = useRef(false);

  const loadTestMeta = useCallback(async () => {
    if (!testId) {
      setError("Invalid Test ID");
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const meta = await fetchPublicAnsarVdpTestMeta(testId, isPreview);
      setTestMeta(meta);

      // Resume active/completed attempt from localStorage if present
      const savedRaw = localStorage.getItem(storageKey);
      if (savedRaw) {
        try {
          const parsed = JSON.parse(savedRaw);
          if (parsed?.attemptId && parsed?.attemptToken) {
            const resumed = await resumePublicAnsarVdpAttempt(
              parsed.attemptId,
              parsed.attemptToken
            );
            setCandidateName(resumed.candidateName);
            setAttemptId(resumed.attemptId);
            setAttemptToken(resumed.attemptToken);
            setQuestions(resumed.questions || []);
            setAnswers(resumed.answers || {});
            setRemainingSeconds(resumed.remainingSeconds || 0);
            if (resumed.result && resumed.status !== "in_progress") {
              setResult(resumed.result);
            }
          }
        } catch {
          localStorage.removeItem(storageKey);
        }
      }
    } catch (err: any) {
      setError(err?.message || "মডেল টেস্টটি লোড করা যায়নি।");
    } finally {
      setLoading(false);
    }
  }, [testId, isPreview, storageKey]);

  useEffect(() => {
    void loadTestMeta();
  }, [loadTestMeta]);

  const handleSubmit = useCallback(
    async (isAutoSubmit = false) => {
      if (!attemptId || !attemptToken || submittingRef.current) return;
      submittingRef.current = true;
      setSubmitting(true);
      setConfirmSubmitOpen(false);
      try {
        const graded = await submitPublicAnsarVdpAttempt(
          attemptId,
          attemptToken,
          answersRef.current,
          isAutoSubmit
        );
        setResult(graded);
      } catch (err: any) {
        setError(err?.message || "পরীক্ষা জমা দিতে সমস্যা হয়েছে।");
      } finally {
        setSubmitting(false);
        submittingRef.current = false;
      }
    },
    [attemptId, attemptToken]
  );

  // Countdown timer tick
  useEffect(() => {
    if (!attemptId || result) return;
    if (remainingSeconds <= 0) {
      void handleSubmit(true);
      return;
    }
    const timer = window.setInterval(() => {
      setRemainingSeconds((prev) => {
        if (prev <= 1) {
          window.clearInterval(timer);
          void handleSubmit(true);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [attemptId, result, remainingSeconds, handleSubmit]);

  const handleStartExam = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = candidateName.trim();
    if (cleanName.length < 2) {
      setError("অনুগ্রহ করে আপনার পূর্ণ নাম লিখুন।");
      return;
    }
    setStarting(true);
    setError(null);
    try {
      const started = await startPublicAnsarVdpAttempt(
        testId,
        cleanName,
        isPreview
      );
      localStorage.setItem(
        storageKey,
        JSON.stringify({
          attemptId: started.attemptId,
          attemptToken: started.attemptToken,
        })
      );
      setAttemptId(started.attemptId);
      setAttemptToken(started.attemptToken);
      setTestMeta(started.test);
      setQuestions(started.questions);
      setAnswers(started.answers || {});
      setCurrentIdx(0);
      setRemainingSeconds(started.remainingSeconds);
      setResult(null);
      setShowAnswerSheet(false);
    } catch (err: any) {
      setError(err?.message || "পরীক্ষা শুরু করা যায়নি।");
    } finally {
      setStarting(false);
    }
  };

  const handleSelectOption = async (
    questionId: string,
    key: AnsarVdpOptionKey
  ) => {
    if (!attemptId || !attemptToken || result) return;
    setAnswers((prev) => ({ ...prev, [questionId]: key }));
    setSavingAnswer(true);
    try {
      const res = await savePublicAnsarVdpAnswer(
        attemptId,
        attemptToken,
        questionId,
        key
      );
      if (res?.autoSubmitted && res?.result) {
        setResult(res.result);
      }
    } catch {
      // Final submit sends the latest answers snapshot cleanly
    } finally {
      setSavingAnswer(false);
    }
  };

  const handleRetake = () => {
    localStorage.removeItem(storageKey);
    setAttemptId(null);
    setAttemptToken(null);
    setQuestions([]);
    setAnswers({});
    setCurrentIdx(0);
    setResult(null);
    setShowAnswerSheet(false);
    setConfirmSubmitOpen(false);
  };

  const answeredCount = useMemo(
    () => Object.keys(answers).length,
    [answers]
  );

  const filteredReviewItems = useMemo(() => {
    if (!result) return [];
    if (reviewFilter === "ALL") return result.reviewItems;
    return result.reviewItems.filter((item) => item.status === reviewFilter);
  }, [result, reviewFilter]);

  const currentQuestion = questions[currentIdx];

  if (loading) {
    return (
      <div className="min-h-screen bg-[#020B18] text-white flex flex-col">
        <ExamNavbar title="আনসার ও ভিডিপি মডেল টেস্ট" />
        <div className="flex-1 flex flex-col items-center justify-center gap-3">
          <Loader2 className="w-8 h-8 animate-spin text-[#C5A059]" />
          <p className="text-xs font-bold uppercase tracking-widest text-slate-300">
            মডেল টেস্ট প্রস্তুত হচ্ছে...
          </p>
        </div>
      </div>
    );
  }

  if (error && !testMeta) {
    return (
      <div className="min-h-screen bg-[#020B18] text-white flex flex-col">
        <ExamNavbar title="আনসার ও ভিডিপি মডেল টেস্ট" />
        <main className="flex-1 max-w-xl mx-auto w-full px-4 py-16 flex flex-col items-center justify-center text-center space-y-5">
          <div className="w-14 h-14 rounded-2xl bg-rose-500/15 border border-rose-500/35 text-rose-300 flex items-center justify-center">
            <AlertTriangle size={28} />
          </div>
          <h1 className="text-xl font-extrabold text-white">{error}</h1>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => void loadTestMeta()}
              className="px-5 py-3 rounded-xl bg-white/10 hover:bg-white/15 text-white font-black text-xs uppercase tracking-wider inline-flex items-center gap-2 cursor-pointer"
            >
              <RotateCcw size={15} /> পুনরায় চেষ্টা করুন
            </button>
            <Link
              to="/exam/ansar-vdp"
              className="px-6 py-3 rounded-xl bg-[#C5A059] text-[#00152e] font-black text-xs uppercase tracking-wider inline-flex items-center gap-2"
            >
              <ArrowLeft size={15} /> মডেল টেস্ট তালিকায় ফিরে যান
            </Link>
          </div>
        </main>
      </div>
    );
  }

  // =========================================================================
  // STAGE 3: RESULT SHEET & ANSWER EXPLANATION VIEW
  // =========================================================================
  if (result) {
    const shareUrl = appRouteUrl(`/exam/ansar-vdp/test/${result.testId}`);
    const resultShareText = `আমি "${result.testTitle}" (${result.testId}) মডেল টেস্টে ${result.totalQuestions}টির মধ্যে ${result.correctAnswers}টি সঠিক উত্তর দিয়ে ${result.percentage}% নম্বর পেয়েছি! আপনিও অংশ নিন:\n${shareUrl}`;
    const waResultHref = `https://wa.me/?text=${encodeURIComponent(resultShareText)}`;
    const fbResultHref = `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(
      shareUrl
    )}`;

    const handleCopyResult = async () => {
      try {
        await navigator.clipboard.writeText(resultShareText);
        setCopiedResult(true);
        setTimeout(() => setCopiedResult(false), 2200);
      } catch {
        // Ignore clipboard denial
      }
    };

    return (
      <div className="min-h-screen bg-[#020B18] text-white flex flex-col">
        <ExamNavbar title={`${result.testId} — ফলাফল শিট`} />

        <main className="flex-1 max-w-5xl mx-auto w-full px-4 sm:px-6 lg:px-8 py-10 space-y-8">
          <div className="bg-[#061830] border border-[#C5A059]/40 rounded-2xl p-6 sm:p-8 space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-white/10 pb-5">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2 text-xs font-black text-[#C5A059] uppercase tracking-wider">
                  <Award size={15} />
                  <span>{result.testId} · ফলাফল ও মূল্যায়ন বিবরণী</span>
                </div>
                <h1 className="text-xl sm:text-2xl font-extrabold text-white">
                  {result.testTitle}
                </h1>
                <p className="text-xs text-slate-300">
                  পরীক্ষার্থীর নাম:{" "}
                  <strong className="text-white text-sm">{result.candidateName}</strong>
                </p>
              </div>

              <div className="bg-[#020B18] border border-[#C5A059]/35 rounded-2xl px-6 py-4 text-center shrink-0">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  শতকরা হার
                </p>
                <p className="text-3xl font-black text-[#C5A059] tabular-nums">
                  {result.percentage}%
                </p>
              </div>
            </div>

            {/* Required Core Result Metrics */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="bg-[#020B18]/80 border border-white/10 rounded-xl p-4">
                <p className="text-[11px] font-bold text-slate-400">মোট প্রশ্ন</p>
                <p className="text-2xl font-black text-white tabular-nums mt-1">
                  {result.totalQuestions}
                </p>
              </div>
              <div className="bg-[#020B18]/80 border border-emerald-500/30 rounded-xl p-4">
                <p className="text-[11px] font-bold text-emerald-300">সঠিক উত্তর</p>
                <p className="text-2xl font-black text-emerald-300 tabular-nums mt-1">
                  {result.correctAnswers}
                </p>
              </div>
              <div className="bg-[#020B18]/80 border border-rose-500/30 rounded-xl p-4">
                <p className="text-[11px] font-bold text-rose-300">ভুল উত্তর</p>
                <p className="text-2xl font-black text-rose-300 tabular-nums mt-1">
                  {result.incorrectAnswers}
                </p>
              </div>
              <div className="bg-[#020B18]/80 border border-white/10 rounded-xl p-4">
                <p className="text-[11px] font-bold text-slate-400">উত্তরহীন</p>
                <p className="text-2xl font-black text-slate-200 tabular-nums mt-1">
                  {result.unansweredQuestions}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div className="bg-[#020B18]/60 border border-white/10 rounded-xl px-4 py-3 flex items-center justify-between">
                <span className="text-slate-400 font-bold">প্রাপ্ত নম্বর (Obtained Marks)</span>
                <strong className="text-white text-sm font-black tabular-nums">
                  {result.obtainedMarks} / {result.totalMarks}
                </strong>
              </div>
              <div className="bg-[#020B18]/60 border border-white/10 rounded-xl px-4 py-3 flex items-center justify-between">
                <span className="text-slate-400 font-bold">সময় ব্যয় (Time Taken)</span>
                <strong className="text-white text-sm font-black tabular-nums">
                  {formatDurationReadable(result.timeTakenSeconds)}
                </strong>
              </div>
              <div className="bg-[#020B18]/60 border border-white/10 rounded-xl px-4 py-3 flex items-center justify-between">
                <span className="text-slate-400 font-bold">সার্বিক মান (Performance)</span>
                <strong className="text-[#C5A059] text-sm font-black">
                  {result.percentage >= 80
                    ? "অসাধারণ প্রস্তুতি"
                    : result.percentage >= 60
                    ? "ভালো প্রস্তুতি"
                    : result.percentage >= 40
                    ? "আরও অনুশীলন প্রয়োজন"
                    : "প্রাথমিক পর্যায়"}
                </strong>
              </div>
            </div>

            {/* Subject-wise Performance Summary */}
            <div className="space-y-3 pt-2">
              <h2 className="text-xs font-black uppercase tracking-wider text-slate-300">
                বিষয়ভিত্তিক পারফরম্যান্স সারসংক্ষেপ
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {result.subjectBreakdown.map((sb) => (
                  <div
                    key={sb.subject}
                    className="bg-[#020B18]/75 border border-white/10 rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-bold text-white truncate">{sb.subject}</p>
                      <p className="text-[11px] text-slate-400 tabular-nums">
                        সঠিক {sb.correct}/{sb.total} · ভুল {sb.wrong}
                      </p>
                    </div>
                    <span className="font-black text-[#C5A059] tabular-nums">
                      {sb.percentage}%
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* Post-Result Action Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-white/10">
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setShowAnswerSheet((v) => !v)}
                  className="px-4 py-2.5 rounded-xl bg-[#C5A059] hover:bg-[#b59048] text-[#00152e] font-black text-xs uppercase tracking-wider inline-flex items-center gap-2 cursor-pointer whitespace-nowrap"
                >
                  <FileCheck2 size={15} />
                  {showAnswerSheet
                    ? "Hide Answer Sheet"
                    : "View Answer Sheet & Explanations"}
                </button>

                <button
                  type="button"
                  onClick={handleRetake}
                  className="px-4 py-2.5 rounded-xl bg-[#002147] hover:bg-[#003166] border border-white/15 text-white font-bold text-xs inline-flex items-center gap-2 cursor-pointer whitespace-nowrap"
                >
                  <RotateCcw size={14} /> Retake Test
                </button>

                <Link
                  to="/exam/ansar-vdp"
                  className="px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 text-white font-bold text-xs inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <ArrowLeft size={14} /> All Tests
                </Link>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopyResult()}
                  className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <Copy size={13} />
                  {copiedResult ? "Copied" : "Share Result"}
                </button>
                <a
                  href={waResultHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3 py-2 rounded-xl bg-emerald-600/80 hover:bg-emerald-500 text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Share2 size={13} /> WhatsApp
                </a>
                <a
                  href={fbResultHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3 py-2 rounded-xl bg-blue-600/80 hover:bg-blue-500 text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Share2 size={13} /> Facebook
                </a>
              </div>
            </div>
          </div>

          {/* Answer Sheet & Explanations */}
          {showAnswerSheet && (
            <section className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-base font-extrabold text-white">
                  উত্তরপত্র ও ব্যাখ্যা (Answer Sheet)
                </h2>
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  {(
                    [
                      { id: "ALL", label: `সব (${result.reviewItems.length})` },
                      { id: "correct", label: `সঠিক (${result.correctAnswers})` },
                      { id: "wrong", label: `ভুল (${result.incorrectAnswers})` },
                      { id: "unanswered", label: `উত্তরহীন (${result.unansweredQuestions})` },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setReviewFilter(f.id)}
                      className={`px-3 py-1.5 rounded-lg font-bold cursor-pointer ${
                        reviewFilter === f.id
                          ? "bg-[#C5A059] text-[#00152e]"
                          : "bg-[#061830] text-slate-300 border border-white/10"
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-3">
                {filteredReviewItems.map((item) => (
                  <div
                    key={item.questionId}
                    className="bg-[#061830] border border-white/10 rounded-2xl p-5 space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-bold text-[#C5A059]">
                        প্রশ্ন {item.order} · {item.subject} · {item.topic}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md border font-bold ${
                          item.status === "correct"
                            ? "bg-emerald-500/15 border-emerald-500/35 text-emerald-300"
                            : item.status === "wrong"
                            ? "bg-rose-500/15 border-rose-500/35 text-rose-300"
                            : "bg-slate-500/15 border-slate-500/35 text-slate-300"
                        }`}
                      >
                        {item.status === "correct" ? (
                          <CheckCircle2 size={12} />
                        ) : (
                          <XCircle size={12} />
                        )}
                        {item.status === "correct"
                          ? "সঠিক উত্তর"
                          : item.status === "wrong"
                          ? "ভুল উত্তর"
                          : "উত্তর দেওয়া হয়নি"}
                      </span>
                    </div>

                    <p className="text-sm font-bold text-white leading-relaxed">
                      {item.question}
                    </p>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                      {item.options.map((opt) => {
                        const isCorrectOpt = opt.key === item.correctAnswer;
                        const isSelectedWrong =
                          opt.key === item.selectedAnswer && !isCorrectOpt;
                        return (
                          <div
                            key={opt.key}
                            className={`px-3 py-2.5 rounded-xl border flex items-center justify-between gap-2 ${
                              isCorrectOpt
                                ? "bg-emerald-500/15 border-emerald-500/45 text-emerald-200 font-bold"
                                : isSelectedWrong
                                ? "bg-rose-500/15 border-rose-500/45 text-rose-200 font-bold"
                                : "bg-[#020B18]/70 border-white/10 text-slate-300"
                            }`}
                          >
                            <span>
                              <strong className="text-[#C5A059] mr-1.5">
                                {opt.key}.
                              </strong>
                              {opt.text}
                            </span>
                            {isCorrectOpt && (
                              <span className="text-[11px] text-emerald-300 shrink-0">
                                সঠিক
                              </span>
                            )}
                            {isSelectedWrong && (
                              <span className="text-[11px] text-rose-300 shrink-0">
                                আপনার উত্তর
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {item.explanation && (
                      <div className="bg-[#020B18]/80 border border-white/10 rounded-xl px-4 py-2.5 text-xs text-slate-200 leading-relaxed">
                        <strong className="text-[#C5A059]">ব্যাখ্যা:</strong>{" "}
                        {item.explanation}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}
        </main>
      </div>
    );
  }

  // =========================================================================
  // STAGE 1: CANDIDATE NAME ENTRY & START SCREEN
  // =========================================================================
  if (!attemptId && testMeta) {
    return (
      <div className="min-h-screen bg-[#020B18] text-white flex flex-col">
        <ExamNavbar title={`${testMeta.testId} — মডেল টেস্ট`} />

        <main className="flex-1 max-w-2xl mx-auto w-full px-4 py-12 flex flex-col justify-center">
          <div className="bg-[#061830] border border-[#C5A059]/35 rounded-2xl p-6 sm:p-8 space-y-6 shadow-2xl">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="px-2.5 py-1 rounded-md bg-[#C5A059]/20 border border-[#C5A059]/40 text-[#C5A059] text-xs font-black tracking-wider">
                  {testMeta.testId}
                </span>
                {isPreview && (
                  <span className="px-2.5 py-1 rounded-md bg-indigo-500/20 border border-indigo-400/40 text-indigo-200 text-xs font-bold">
                    Admin Preview Mode
                  </span>
                )}
              </div>
              <h1 className="text-xl sm:text-2xl font-extrabold text-white leading-snug">
                {testMeta.title}
              </h1>
              <p className="text-xs text-slate-300 leading-relaxed">
                {testMeta.description}
              </p>
            </div>

            <div className="grid grid-cols-3 gap-3 text-center">
              <div className="bg-[#020B18]/80 border border-white/10 rounded-xl p-3">
                <p className="text-[11px] text-slate-400 font-bold">মোট প্রশ্ন</p>
                <p className="text-lg font-black text-white tabular-nums">
                  {testMeta.questionCount}
                </p>
              </div>
              <div className="bg-[#020B18]/80 border border-white/10 rounded-xl p-3">
                <p className="text-[11px] text-slate-400 font-bold">সময়</p>
                <p className="text-lg font-black text-[#C5A059] tabular-nums">
                  {testMeta.durationMinutes} মিনিট
                </p>
              </div>
              <div className="bg-[#020B18]/80 border border-white/10 rounded-xl p-3">
                <p className="text-[11px] text-slate-400 font-bold">ধরন</p>
                <p className="text-sm font-black text-emerald-300 uppercase pt-1">
                  MCQ
                </p>
              </div>
            </div>

            <div className="bg-[#020B18]/60 border border-white/10 rounded-xl p-4 space-y-1.5 text-xs text-slate-300">
              <p className="font-bold text-white flex items-center gap-1.5">
                <ShieldCheck size={14} className="text-[#C5A059]" />
                নির্দেশনাবলি:
              </p>
              <p>· কোনো লগইন বা পাসওয়ার্ড প্রয়োজন নেই — শুধুমাত্র আপনার নাম লিখুন।</p>
              <p>· আপনার প্রতিটি উত্তর স্বয়ংক্রিয়ভাবে সংরক্ষিত হবে।</p>
              <p>· নির্ধারিত সময় শেষ হলে পরীক্ষাটি স্বয়ংক্রিয়ভাবে জমা হবে।</p>
            </div>

            {error && (
              <div className="px-4 py-2.5 rounded-xl bg-rose-500/15 border border-rose-500/35 text-xs font-bold text-rose-200">
                {error}
              </div>
            )}

            <form onSubmit={handleStartExam} className="space-y-4">
              <div>
                <label
                  htmlFor="candidate-name-input"
                  className="block text-xs font-extrabold text-slate-200 mb-1.5"
                >
                  আপনার পূর্ণ নাম লিখুন *
                </label>
                <div className="relative">
                  <User
                    size={16}
                    className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400"
                  />
                  <input
                    id="candidate-name-input"
                    type="text"
                    required
                    minLength={2}
                    maxLength={120}
                    value={candidateName}
                    onChange={(e) => setCandidateName(e.target.value)}
                    placeholder="যেমন: মো. রাশেদ হাসান"
                    className="w-full pl-10 pr-4 py-3 rounded-xl bg-[#020B18] border border-white/20 text-sm text-white focus:outline-none focus:border-[#C5A059]"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={starting}
                className="w-full py-3.5 rounded-xl bg-[#C5A059] hover:bg-[#b59048] text-[#00152e] font-black text-sm uppercase tracking-wider flex items-center justify-center gap-2 cursor-pointer shadow-xl disabled:opacity-50"
              >
                {starting && <Loader2 size={16} className="animate-spin" />}
                Start Examination
                <ArrowRight size={16} />
              </button>
            </form>
          </div>
        </main>
      </div>
    );
  }

  // =========================================================================
  // STAGE 2: LIVE TIMED MCQ EXAMINATION INTERFACE
  // =========================================================================
  const isUrgent = remainingSeconds <= 60;
  const isWarning = remainingSeconds > 60 && remainingSeconds <= 180;

  return (
    <div className="min-h-screen bg-[#020B18] text-white flex flex-col">
      {/* Top Sticky Exam Bar */}
      <header className="sticky top-0 z-30 bg-[#061830]/95 backdrop-blur-md border-b border-white/10 px-4 sm:px-6 py-3">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs font-black text-[#C5A059]">
              <span>{testMeta?.testId}</span>
              <span className="text-slate-400">·</span>
              <span className="text-white truncate max-w-[200px] sm:max-w-xs">
                {candidateName}
              </span>
            </div>
            <p className="text-[11px] text-slate-400 tabular-nums">
              উত্তর সংরক্ষিত: {answeredCount} / {questions.length}{" "}
              {savingAnswer ? "· সংরক্ষণ হচ্ছে..." : ""}
            </p>
          </div>

          <div className="flex items-center gap-2.5">
            <div
              className={`px-3.5 py-2 rounded-xl border font-black text-sm tabular-nums flex items-center gap-2 ${
                isUrgent
                  ? "bg-rose-500/20 border-rose-500/50 text-rose-200"
                  : isWarning
                  ? "bg-amber-500/20 border-amber-500/50 text-amber-200"
                  : "bg-[#020B18] border-[#C5A059]/40 text-[#C5A059]"
              }`}
            >
              <Clock size={15} />
              <span>{formatClock(remainingSeconds)}</span>
            </div>

            <button
              type="button"
              onClick={() => setConfirmSubmitOpen(true)}
              disabled={submitting}
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs uppercase tracking-wider flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Send size={14} /> Submit
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl mx-auto w-full px-4 sm:px-6 py-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Question Card */}
        <section className="lg:col-span-8 space-y-5">
          {currentQuestion && (
            <div className="bg-[#061830] border border-white/10 rounded-2xl p-6 sm:p-8 space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3 text-xs">
                <span className="px-2.5 py-1 rounded-lg bg-[#002147] text-[#C5A059] border border-[#C5A059]/30 font-bold">
                  প্রশ্ন {currentIdx + 1} / {questions.length}
                </span>
                <div className="flex items-center gap-2 text-slate-300 font-semibold">
                  <span>{currentQuestion.subject}</span>
                  <span>·</span>
                  <span className="text-slate-400">{currentQuestion.topic}</span>
                </div>
              </div>

              <h2 className="text-base sm:text-lg font-extrabold text-white leading-relaxed">
                {currentQuestion.question}
              </h2>

              <div className="space-y-3">
                {currentQuestion.options.map((opt) => {
                  const selected = answers[currentQuestion.id] === opt.key;
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() =>
                        void handleSelectOption(currentQuestion.id, opt.key)
                      }
                      className={`w-full text-left px-4 py-3.5 rounded-xl border transition-all flex items-center gap-3.5 cursor-pointer min-h-[48px] ${
                        selected
                          ? "bg-[#C5A059]/20 border-[#C5A059] text-white font-bold shadow-lg"
                          : "bg-[#020B18]/80 border-white/15 hover:border-white/35 text-slate-200"
                      }`}
                    >
                      <span
                        className={`w-8 h-8 rounded-lg flex items-center justify-center text-xs font-black shrink-0 ${
                          selected
                            ? "bg-[#C5A059] text-[#00152e]"
                            : "bg-[#002147] text-[#C5A059]"
                        }`}
                      >
                        {opt.key}
                      </span>
                      <span className="text-sm leading-snug">{opt.text}</span>
                    </button>
                  );
                })}
              </div>

              {/* Prev / Next Controls */}
              <div className="flex items-center justify-between gap-3 pt-4 border-t border-white/10">
                <button
                  type="button"
                  disabled={currentIdx === 0}
                  onClick={() => setCurrentIdx((i) => Math.max(0, i - 1))}
                  className="px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <ArrowLeft size={14} /> Previous
                </button>

                {currentIdx < questions.length - 1 ? (
                  <button
                    type="button"
                    onClick={() =>
                      setCurrentIdx((i) => Math.min(questions.length - 1, i + 1))
                    }
                    className="px-5 py-2.5 rounded-xl bg-[#C5A059] hover:bg-[#b59048] text-[#00152e] text-xs font-black flex items-center gap-1.5 cursor-pointer"
                  >
                    Next <ArrowRight size={14} />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmSubmitOpen(true)}
                    className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer"
                  >
                    Finish &amp; Submit <Send size={14} />
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Compact Mobile Question Palette Toggle */}
          <div className="lg:hidden bg-[#061830] border border-white/10 rounded-2xl overflow-hidden">
            <button
              type="button"
              onClick={() => setMobilePaletteOpen((v) => !v)}
              className="w-full px-4 py-3 flex items-center justify-between text-xs font-bold text-slate-200 cursor-pointer"
            >
              <span>
                প্রশ্ন তালিকা (Question Palette: {answeredCount}/{questions.length})
              </span>
              {mobilePaletteOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
            </button>
            {mobilePaletteOpen && (
              <div className="p-4 pt-1 grid grid-cols-6 sm:grid-cols-10 gap-2 border-t border-white/10">
                {questions.map((q, idx) => {
                  const isCurrent = idx === currentIdx;
                  const isAnswered = Boolean(answers[q.id]);
                  return (
                    <button
                      key={q.id}
                      type="button"
                      onClick={() => {
                        setCurrentIdx(idx);
                        setMobilePaletteOpen(false);
                      }}
                      className={`h-9 rounded-lg text-xs font-black tabular-nums cursor-pointer ${
                        isCurrent
                          ? "bg-[#C5A059] text-[#00152e] ring-2 ring-white"
                          : isAnswered
                          ? "bg-emerald-600/80 text-white"
                          : "bg-[#020B18] text-slate-300 border border-white/15"
                      }`}
                    >
                      {idx + 1}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        {/* Desktop Sidebar Question Navigator */}
        <aside className="hidden lg:block lg:col-span-4 bg-[#061830] border border-white/10 rounded-2xl p-5 space-y-4 sticky top-24">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-black uppercase tracking-wider text-slate-200">
              Question Navigator
            </h3>
            <span className="text-xs font-bold text-[#C5A059] tabular-nums">
              {answeredCount}/{questions.length}
            </span>
          </div>

          <div className="grid grid-cols-5 gap-2 max-h-[360px] overflow-y-auto pr-1">
            {questions.map((q, idx) => {
              const isCurrent = idx === currentIdx;
              const isAnswered = Boolean(answers[q.id]);
              return (
                <button
                  key={q.id}
                  type="button"
                  onClick={() => setCurrentIdx(idx)}
                  className={`h-9 rounded-lg text-xs font-black tabular-nums cursor-pointer transition-colors ${
                    isCurrent
                      ? "bg-[#C5A059] text-[#00152e] ring-2 ring-white"
                      : isAnswered
                      ? "bg-emerald-600/80 text-white hover:bg-emerald-500"
                      : "bg-[#020B18] text-slate-300 border border-white/15 hover:border-white/35"
                  }`}
                >
                  {idx + 1}
                </button>
              );
            })}
          </div>

          <div className="flex items-center justify-between text-[11px] text-slate-300 pt-2 border-t border-white/10">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-3 rounded bg-emerald-600 inline-block" /> উত্তরিত
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-3 rounded bg-[#020B18] border border-white/25 inline-block" /> বাকি
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-3 rounded bg-[#C5A059] inline-block" /> বর্তমান
            </span>
          </div>

          <button
            type="button"
            onClick={() => setConfirmSubmitOpen(true)}
            disabled={submitting}
            className="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 cursor-pointer"
          >
            <Send size={14} /> পরীক্ষা জমা দিন
          </button>
        </aside>
      </main>

      {/* Submit Confirmation Modal */}
      {confirmSubmitOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#061830] border border-[#C5A059]/40 rounded-2xl max-w-md w-full p-6 space-y-4 text-white">
            <h3 className="text-base font-black">পরীক্ষা জমা দেওয়ার নিশ্চিতকরণ</h3>
            <p className="text-xs text-slate-300 leading-relaxed">
              আপনি মোট <strong className="text-white">{questions.length}</strong>টি প্রশ্নের মধ্যে{" "}
              <strong className="text-emerald-300">{answeredCount}</strong>টি প্রশ্নের উত্তর দিয়েছেন
              {questions.length - answeredCount > 0
                ? ` এবং ${questions.length - answeredCount}টি প্রশ্ন উত্তরহীন রয়েছে`
                : ""}
              । আপনি কি চূড়ান্তভাবে পরীক্ষা জমা দিতে চান?
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmSubmitOpen(false)}
                className="px-4 py-2 rounded-xl bg-white/10 text-xs font-bold cursor-pointer"
              >
                ফিরে যান
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleSubmit(false)}
                className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer"
              >
                {submitting && <Loader2 size={14} className="animate-spin" />}
                হ্যাঁ, জমা দিন
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
