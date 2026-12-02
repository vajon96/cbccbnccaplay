import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  CheckCircle2,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  FileSpreadsheet,
  Filter,
  Loader2,
  Plus,
  Power,
  Search,
  Share2,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  Users,
  Wand2,
  X,
  AlertTriangle,
  Clock,
  BookOpen,
} from "lucide-react";
import { appRouteUrl } from "../../../lib/api";
import {
  ANSAR_VDP_SUBJECTS,
  AnsarVdpAiDraftQuestion,
  AnsarVdpDifficulty,
  AnsarVdpModelTest,
  AnsarVdpOptionKey,
  AnsarVdpQuestion,
  AnsarVdpSubject,
} from "../../../types/ansarVdp";
import {
  AnsarVdpAdminOverview,
  bulkImportAnsarVdpQuestions,
  createAnsarVdpQuestion,
  deleteAnsarVdpModelTest,
  deleteAnsarVdpQuestion,
  fetchAnsarVdpAdminOverview,
  generateAnsarVdpAiDrafts,
  generateAnsarVdpModelTest,
  parseAnsarVdpImportText,
  updateAnsarVdpModelTest,
  updateAnsarVdpQuestion,
} from "../../../services/ansarVdpService";

interface AnsarVdpAdminWorkspaceProps {
  onNotify?: (msg: string, type?: "success" | "error") => void;
}

const QUESTION_COUNTS = [20, 30, 50, 70, 100] as const;
const DURATION_OPTIONS = [15, 20, 30, 45, 60] as const;

const DIFFICULTY_LABEL: Record<AnsarVdpDifficulty | "mixed", string> = {
  easy: "Easy",
  medium: "Medium",
  hard: "Hard",
  mixed: "Mixed",
};

function formatSeconds(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}m ${String(s).padStart(2, "0")}s`;
}

export function AnsarVdpAdminWorkspace({ onNotify }: AnsarVdpAdminWorkspaceProps) {
  const [overview, setOverview] = useState<AnsarVdpAdminOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState<{ text: string; type: "success" | "error" } | null>(null);
  const [subTab, setSubTab] = useState<"tests" | "bank" | "attempts">("tests");

  // Question Bank Filters
  const [searchTerm, setSearchTerm] = useState("");
  const [subjectFilter, setSubjectFilter] = useState<string>("ALL");
  const [difficultyFilter, setDifficultyFilter] = useState<string>("ALL");
  const [verifiedFilter, setVerifiedFilter] = useState<"ALL" | "VERIFIED" | "UNVERIFIED">("ALL");

  // Confirm delete IDs (avoid browser confirm())
  const [confirmDeleteQId, setConfirmDeleteQId] = useState<string | null>(null);
  const [confirmDeleteTestId, setConfirmDeleteTestId] = useState<string | null>(null);
  const [copiedTestId, setCopiedTestId] = useState<string | null>(null);

  // Add/Edit Question Modal
  const [qModalOpen, setQModalOpen] = useState(false);
  const [editingQuestion, setEditingQuestion] = useState<AnsarVdpQuestion | null>(null);
  const [qForm, setQForm] = useState({
    subject: ANSAR_VDP_SUBJECTS[0] as AnsarVdpSubject,
    topic: "",
    difficulty: "medium" as AnsarVdpDifficulty,
    question: "",
    optionA: "",
    optionB: "",
    optionC: "",
    optionD: "",
    correctAnswer: "A" as AnsarVdpOptionKey,
    explanation: "",
    verified: true,
  });
  const [savingQuestion, setSavingQuestion] = useState(false);

  // Bulk Import Modal
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importFormat, setImportFormat] = useState<"csv" | "json">("csv");
  const [importText, setImportText] = useState("");
  const [importing, setImporting] = useState(false);
  const [importSummary, setImportSummary] = useState<string | null>(null);

  // Gemini AI Generator & Review Modal
  const [aiModalOpen, setAiModalOpen] = useState(false);
  const [aiSubjects, setAiSubjects] = useState<AnsarVdpSubject[]>([...ANSAR_VDP_SUBJECTS]);
  const [aiCount, setAiCount] = useState(10);
  const [aiDifficulty, setAiDifficulty] = useState<AnsarVdpDifficulty | "mixed">("mixed");
  const [aiTopicFocus, setAiTopicFocus] = useState("");
  const [generatingAi, setGeneratingAi] = useState(false);
  const [aiDrafts, setAiDrafts] = useState<AnsarVdpAiDraftQuestion[]>([]);
  const [aiNotice, setAiNotice] = useState("");
  const [approvingDrafts, setApprovingDrafts] = useState(false);

  // Automatic Model Test Generator Modal
  const [genModalOpen, setGenModalOpen] = useState(false);
  const [genTitle, setGenTitle] = useState("");
  const [genQuestionCount, setGenQuestionCount] = useState<number>(20);
  const [genDuration, setGenDuration] = useState<number>(20);
  const [genDifficulty, setGenDifficulty] = useState<AnsarVdpDifficulty | "mixed">("mixed");
  const [genSubjects, setGenSubjects] = useState<AnsarVdpSubject[]>([...ANSAR_VDP_SUBJECTS]);
  const [genRandomQuestions, setGenRandomQuestions] = useState(true);
  const [genRandomOptions, setGenRandomOptions] = useState(true);
  const [genEnabled, setGenEnabled] = useState(true);
  const [generatingTest, setGeneratingTest] = useState(false);

  const notify = useCallback(
    (text: string, type: "success" | "error" = "success") => {
      setBanner({ text, type });
      onNotify?.(text, type);
    },
    [onNotify]
  );

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const data = await fetchAnsarVdpAdminOverview();
      setOverview(data);
    } catch (err: any) {
      notify(err?.message || "Could not load Ansar & VDP workspace", "error");
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const filteredQuestions = useMemo(() => {
    const list = overview?.questions || [];
    const term = searchTerm.trim().toLowerCase();
    return list.filter((q) => {
      if (subjectFilter !== "ALL" && q.subject !== subjectFilter) return false;
      if (difficultyFilter !== "ALL" && q.difficulty !== difficultyFilter) return false;
      if (verifiedFilter === "VERIFIED" && !q.verified) return false;
      if (verifiedFilter === "UNVERIFIED" && q.verified) return false;
      if (term) {
        const hay = `${q.question} ${q.topic} ${q.subject} ${q.options.map((o) => o.text).join(" ")}`.toLowerCase();
        if (!hay.includes(term)) return false;
      }
      return true;
    });
  }, [overview?.questions, searchTerm, subjectFilter, difficultyFilter, verifiedFilter]);

  const matchingVerifiedCount = useMemo(() => {
    const list = overview?.questions || [];
    return list.filter((q) => {
      if (!q.verified) return false;
      if (genSubjects.length > 0 && !genSubjects.includes(q.subject)) return false;
      if (genDifficulty !== "mixed" && q.difficulty !== genDifficulty) return false;
      return true;
    }).length;
  }, [overview?.questions, genSubjects, genDifficulty]);

  const openAddQuestion = () => {
    setEditingQuestion(null);
    setQForm({
      subject:
        subjectFilter !== "ALL"
          ? (subjectFilter as AnsarVdpSubject)
          : ANSAR_VDP_SUBJECTS[0],
      topic: "",
      difficulty: "medium",
      question: "",
      optionA: "",
      optionB: "",
      optionC: "",
      optionD: "",
      correctAnswer: "A",
      explanation: "",
      verified: true,
    });
    setQModalOpen(true);
  };

  const openEditQuestion = (q: AnsarVdpQuestion) => {
    setEditingQuestion(q);
    const byKey = new Map(q.options.map((o) => [o.key, o.text]));
    setQForm({
      subject: q.subject,
      topic: q.topic,
      difficulty: q.difficulty,
      question: q.question,
      optionA: byKey.get("A") || "",
      optionB: byKey.get("B") || "",
      optionC: byKey.get("C") || "",
      optionD: byKey.get("D") || "",
      correctAnswer: q.correctAnswer,
      explanation: q.explanation,
      verified: q.verified,
    });
    setQModalOpen(true);
  };

  const handleSaveQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingQuestion(true);
    try {
      if (editingQuestion) {
        await updateAnsarVdpQuestion(editingQuestion.id, qForm);
        notify("প্রশ্নটি সফলভাবে হালনাগাদ করা হয়েছে।");
      } else {
        await createAnsarVdpQuestion({ ...qForm, source: "manual" });
        notify("নতুন প্রশ্ন প্রশ্নব্যাংকে যুক্ত করা হয়েছে।");
      }
      setQModalOpen(false);
      await loadData();
    } catch (err: any) {
      notify(err?.message || "প্রশ্ন সংরক্ষণ করা যায়নি।", "error");
    } finally {
      setSavingQuestion(false);
    }
  };

  const handleToggleVerifyQuestion = async (q: AnsarVdpQuestion) => {
    try {
      await updateAnsarVdpQuestion(q.id, { verified: !q.verified });
      notify(
        !q.verified
          ? "প্রশ্নটি যাচাইকৃত (Verified) হিসেবে চিহ্নিত হয়েছে।"
          : "প্রশ্নটি যাচাই-অপেক্ষমাণ অবস্থায় নেওয়া হয়েছে।"
      );
      await loadData();
    } catch (err: any) {
      notify(err?.message || "স্ট্যাটাস পরিবর্তন করা যায়নি।", "error");
    }
  };

  const handleDeleteQuestion = async (id: string) => {
    try {
      await deleteAnsarVdpQuestion(id);
      setConfirmDeleteQId(null);
      notify("প্রশ্নটি মুছে ফেলা হয়েছে।");
      await loadData();
    } catch (err: any) {
      notify(err?.message || "প্রশ্ন মুছে ফেলা যায়নি।", "error");
    }
  };

  const handleBulkFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    if (file.name.toLowerCase().endsWith(".json")) {
      setImportFormat("json");
    } else if (file.name.toLowerCase().endsWith(".csv")) {
      setImportFormat("csv");
    }
    setImportText(text);
  };

  const downloadSampleTemplate = (fmt: "csv" | "json") => {
    const sample =
      fmt === "csv"
        ? `subject,topic,difficulty,question,optionA,optionB,optionC,optionD,correctAnswer,explanation,verified\n"বাংলা","সন্ধি","easy","‘বিদ্যা + আলয়’ এর সঠিক সন্ধি কোনটি?","বিদ্যালয়","বিদ্যলয়","বিদালয়","বিদ্যালয়ী","A","স্বরসন্ধির নিয়মে অ/আ + আ = আ হয়।","true"\n"আনসার ও ভিডিপি বিষয়াবলি","প্রতিষ্ঠা","medium","আনসার বাহিনী কবে প্রতিষ্ঠিত হয়?","১২ ফেব্রুয়ারি ১৯৪৮","১৬ ডিসেম্বর ১৯৭১","৫ জানুয়ারি ১৯৭৬","২৬ মার্চ ১৯৭১","A","১৯৪৮ সালের ১২ ফেব্রুয়ারি আনসার বাহিনী প্রতিষ্ঠিত হয়।","true"`
        : JSON.stringify(
            [
              {
                subject: "English",
                topic: "Grammar",
                difficulty: "easy",
                question: "He ___ to the academy every morning.",
                optionA: "go",
                optionB: "goes",
                optionC: "going",
                optionD: "gone",
                correctAnswer: "B",
                explanation: "Third-person singular subject 'He' takes 'goes' in present simple tense.",
                verified: true,
              },
            ],
            null,
            2
          );
    const blob = new Blob([sample], {
      type: fmt === "csv" ? "text/csv;charset=utf-8;" : "application/json;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `ansar-vdp-questions-sample.${fmt}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleRunBulkImport = async () => {
    setImporting(true);
    setImportSummary(null);
    try {
      const { rows, source } = parseAnsarVdpImportText(importText, importFormat);
      const res = await bulkImportAnsarVdpQuestions(rows, source);
      setImportSummary(
        `সফলভাবে ${res.insertedCount}টি প্রশ্ন যুক্ত হয়েছে${
          res.skippedCount > 0 ? ` (${res.skippedCount}টি সারি ত্রুটির কারণে বাদ গেছে)` : ""
        }।`
      );
      notify(`${res.insertedCount}টি প্রশ্ন ইমপোর্ট সম্পন্ন হয়েছে।`);
      await loadData();
    } catch (err: any) {
      setImportSummary(err?.message || "ইমপোর্ট ব্যর্থ হয়েছে।");
      notify(err?.message || "ইমপোর্ট ব্যর্থ হয়েছে।", "error");
    } finally {
      setImporting(false);
    }
  };

  const handleGenerateAiDrafts = async () => {
    setGeneratingAi(true);
    setAiDrafts([]);
    setAiNotice("");
    try {
      const data = await generateAnsarVdpAiDrafts({
        subjects: aiSubjects.length > 0 ? aiSubjects : [...ANSAR_VDP_SUBJECTS],
        count: aiCount,
        difficulty: aiDifficulty,
        topicFocus: aiTopicFocus,
      });
      setAiDrafts(data.drafts);
      setAiNotice(data.notice);
    } catch (err: any) {
      notify(err?.message || "AI প্রশ্ন তৈরি করতে ব্যর্থ হয়েছে।", "error");
    } finally {
      setGeneratingAi(false);
    }
  };

  const handleApproveAiDrafts = async (markVerified: boolean) => {
    if (aiDrafts.length === 0) return;
    setApprovingDrafts(true);
    try {
      const payload = aiDrafts.map((d) => ({
        subject: d.subject,
        topic: d.topic,
        difficulty: d.difficulty,
        question: d.question,
        options: d.options,
        correctAnswer: d.correctAnswer,
        explanation: d.explanation,
        verified: markVerified,
        source: "gemini_ai",
      }));
      const res = await bulkImportAnsarVdpQuestions(payload, "gemini_ai");
      notify(
        markVerified
          ? `${res.insertedCount}টি AI প্রশ্ন যাচাই ও অনুমোদন করে প্রশ্নব্যাংকে যুক্ত করা হয়েছে।`
          : `${res.insertedCount}টি AI প্রশ্ন খসড়া (Unverified) হিসেবে সংরক্ষণ করা হয়েছে।`
      );
      setAiDrafts([]);
      setAiModalOpen(false);
      await loadData();
    } catch (err: any) {
      notify(err?.message || "AI প্রশ্ন যুক্ত করা যায়নি।", "error");
    } finally {
      setApprovingDrafts(false);
    }
  };

  const handleGenerateModelTest = async (e: React.FormEvent) => {
    e.preventDefault();
    setGeneratingTest(true);
    try {
      const created = await generateAnsarVdpModelTest({
        title: genTitle.trim() || undefined,
        questionCount: genQuestionCount,
        durationMinutes: genDuration,
        difficulty: genDifficulty,
        subjects: genSubjects.length > 0 ? genSubjects : [...ANSAR_VDP_SUBJECTS],
        randomizeQuestions: genRandomQuestions,
        randomizeOptions: genRandomOptions,
        isEnabled: genEnabled,
      });
      notify(`মডেল টেস্ট ${created.testId} (${created.questionCount}টি প্রশ্ন) সফলভাবে তৈরি হয়েছে।`);
      setGenModalOpen(false);
      setGenTitle("");
      setSubTab("tests");
      await loadData();
    } catch (err: any) {
      notify(err?.message || "মডেল টেস্ট তৈরি করা যায়নি।", "error");
    } finally {
      setGeneratingTest(false);
    }
  };

  const handleToggleTestEnabled = async (test: AnsarVdpModelTest) => {
    try {
      await updateAnsarVdpModelTest(test.testId, { isEnabled: !test.isEnabled });
      notify(
        !test.isEnabled
          ? `${test.testId} এখন পরীক্ষার্থীদের জন্য সক্রিয় করা হয়েছে।`
          : `${test.testId} সাময়িকভাবে বন্ধ করা হয়েছে।`
      );
      await loadData();
    } catch (err: any) {
      notify(err?.message || "টেস্ট স্ট্যাটাস পরিবর্তন করা যায়নি।", "error");
    }
  };

  const handleDeleteTest = async (testId: string) => {
    try {
      await deleteAnsarVdpModelTest(testId);
      setConfirmDeleteTestId(null);
      notify(`মডেল টেস্ট ${testId} মুছে ফেলা হয়েছে।`);
      await loadData();
    } catch (err: any) {
      notify(err?.message || "মডেল টেস্ট মুছে ফেলা যায়নি।", "error");
    }
  };

  const copyTestLink = async (testId: string) => {
    const shareUrl = appRouteUrl(`/exam/ansar-vdp/test/${testId}`);
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedTestId(testId);
      setTimeout(() => setCopiedTestId((cur) => (cur === testId ? null : cur)), 2000);
      notify(`লিংক কপি হয়েছে: ${shareUrl}`);
    } catch {
      notify(shareUrl);
    }
  };

  const openAiToFillShortage = () => {
    const shortage = Math.max(1, genQuestionCount - matchingVerifiedCount);
    setAiSubjects(genSubjects.length > 0 ? genSubjects : [...ANSAR_VDP_SUBJECTS]);
    setAiCount(Math.min(30, shortage));
    setAiDifficulty(genDifficulty);
    setGenModalOpen(false);
    setAiModalOpen(true);
  };

  if (loading && !overview) {
    return (
      <div className="py-16 flex flex-col items-center justify-center gap-3 text-slate-300">
        <Loader2 className="w-8 h-8 animate-spin text-[#C5A059]" />
        <p className="text-xs font-bold uppercase tracking-widest">
          Loading Ansar &amp; VDP Question Bank...
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {banner && (
        <div
          className={`px-4 py-3 rounded-xl border text-xs font-bold flex items-center justify-between gap-3 ${
            banner.type === "error"
              ? "bg-rose-500/15 border-rose-500/40 text-rose-200"
              : "bg-emerald-500/15 border-emerald-500/40 text-emerald-200"
          }`}
        >
          <span>{banner.text}</span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="text-current opacity-70 hover:opacity-100 cursor-pointer"
          >
            <X size={15} />
          </button>
        </div>
      )}

      {/* Header + Primary Actions */}
      <div className="bg-[#061830] border border-[#C5A059]/30 rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <ShieldCheck size={18} className="text-[#C5A059]" />
            <h3 className="text-base font-black text-white tracking-tight">
              আনসার ও ভিডিপি – উপজেলা প্রশিক্ষক প্রস্তুতি (Model Test &amp; Bank)
            </h3>
          </div>
          <p className="text-xs text-slate-300">
            Generate shareable preliminary MCQ model tests, curate the 9-subject question bank, or import via CSV/JSON &amp; Gemini AI review.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setGenModalOpen(true)}
            className="px-4 py-2.5 rounded-xl bg-[#C5A059] hover:bg-[#b59048] text-[#00152e] font-black text-xs uppercase tracking-wider flex items-center gap-1.5 cursor-pointer whitespace-nowrap shadow-lg"
          >
            <Wand2 size={15} /> Generate New Model Test
          </button>

          <button
            type="button"
            onClick={openAddQuestion}
            className="px-3.5 py-2.5 rounded-xl bg-[#002147] hover:bg-[#003166] text-white border border-white/15 font-bold text-xs flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Plus size={14} /> Add Question
          </button>

          <button
            type="button"
            onClick={() => {
              setImportSummary(null);
              setImportModalOpen(true);
            }}
            className="px-3.5 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 text-white border border-white/15 font-bold text-xs flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Upload size={14} /> Import CSV / JSON
          </button>

          <button
            type="button"
            onClick={() => setAiModalOpen(true)}
            className="px-3.5 py-2.5 rounded-xl bg-indigo-600/80 hover:bg-indigo-500 text-white border border-indigo-400/30 font-bold text-xs flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Sparkles size={14} /> AI Draft Generator
          </button>
        </div>
      </div>

      {/* KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-[#061830] border border-white/10 rounded-xl p-4">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
            Total Bank Questions
          </p>
          <p className="text-2xl font-black text-white tabular-nums mt-1">
            {overview?.totalQuestions ?? 0}
          </p>
        </div>
        <div className="bg-[#061830] border border-white/10 rounded-xl p-4">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
            Verified Questions
          </p>
          <p className="text-2xl font-black text-emerald-300 tabular-nums mt-1">
            {overview?.verifiedQuestions ?? 0}
          </p>
        </div>
        <div className="bg-[#061830] border border-white/10 rounded-xl p-4">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
            Generated Model Tests
          </p>
          <p className="text-2xl font-black text-[#C5A059] tabular-nums mt-1">
            {overview?.tests.length ?? 0}
          </p>
        </div>
        <div className="bg-[#061830] border border-white/10 rounded-xl p-4">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
            Public Attempts
          </p>
          <p className="text-2xl font-black text-sky-300 tabular-nums mt-1">
            {overview?.attempts.length ?? 0}
          </p>
        </div>
      </div>

      {/* 9-Subject Question Distribution Strip */}
      <div className="bg-[#061830] border border-white/10 rounded-2xl p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
            <BookOpen size={14} className="text-[#C5A059]" />
            বিষয়ভিত্তিক প্রশ্ন পরিসংখ্যান (৯টি নির্ধারিত বিষয়)
          </h4>
          {subjectFilter !== "ALL" && (
            <button
              type="button"
              onClick={() => setSubjectFilter("ALL")}
              className="text-xs font-bold text-[#C5A059] hover:underline cursor-pointer"
            >
              Show All Subjects
            </button>
          )}
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-9 gap-2">
          {(overview?.subjectCounts || []).map((sc) => {
            const active = subjectFilter === sc.subject && subTab === "bank";
            return (
              <button
                key={sc.subject}
                type="button"
                onClick={() => {
                  setSubjectFilter(sc.subject);
                  setSubTab("bank");
                }}
                className={`text-left p-2.5 rounded-xl border transition-colors cursor-pointer ${
                  active
                    ? "bg-[#C5A059]/20 border-[#C5A059] text-white"
                    : "bg-[#020B18]/70 border-white/10 hover:border-white/25 text-slate-200"
                }`}
              >
                <p className="text-[11px] font-bold truncate" title={sc.subject}>
                  {sc.subject}
                </p>
                <p className="text-sm font-black text-[#C5A059] tabular-nums mt-0.5">
                  {sc.verified}
                  <span className="text-[11px] text-slate-400 font-semibold">
                    /{sc.total}
                  </span>
                </p>
              </button>
            );
          })}
        </div>
      </div>

      {/* Sub-navigation Tabs */}
      <div className="flex items-center gap-2 border-b border-white/10 pb-2 overflow-x-auto">
        <button
          type="button"
          onClick={() => setSubTab("tests")}
          className={`px-4 py-2 rounded-xl text-xs font-bold uppercase tracking-wider cursor-pointer whitespace-nowrap ${
            subTab === "tests"
              ? "bg-[#C5A059] text-[#00152e] font-black"
              : "bg-white/5 text-slate-300 hover:text-white"
          }`}
        >
          Model Tests ({overview?.tests.length ?? 0})
        </button>
        <button
          type="button"
          onClick={() => setSubTab("bank")}
          className={`px-4 py-2 rounded-xl text-xs font-bold uppercase tracking-wider cursor-pointer whitespace-nowrap ${
            subTab === "bank"
              ? "bg-[#C5A059] text-[#00152e] font-black"
              : "bg-white/5 text-slate-300 hover:text-white"
          }`}
        >
          Question Bank ({overview?.totalQuestions ?? 0})
        </button>
        <button
          type="button"
          onClick={() => setSubTab("attempts")}
          className={`px-4 py-2 rounded-xl text-xs font-bold uppercase tracking-wider cursor-pointer whitespace-nowrap flex items-center gap-1.5 ${
            subTab === "attempts"
              ? "bg-[#C5A059] text-[#00152e] font-black"
              : "bg-white/5 text-slate-300 hover:text-white"
          }`}
        >
          <Users size={14} /> Public Attempts ({overview?.attempts.length ?? 0})
        </button>
      </div>

      {/* TAB 1: GENERATED MODEL TESTS */}
      {subTab === "tests" && (
        <div className="space-y-4">
          {(overview?.tests || []).length === 0 ? (
            <div className="bg-[#061830] border border-white/10 rounded-2xl p-10 text-center space-y-3">
              <p className="text-sm font-bold text-slate-300">
                এখনো কোনো মডেল টেস্ট তৈরি করা হয়নি।
              </p>
              <button
                type="button"
                onClick={() => setGenModalOpen(true)}
                className="px-5 py-2.5 rounded-xl bg-[#C5A059] text-[#00152e] font-black text-xs uppercase cursor-pointer"
              >
                Generate New Model Test
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4">
              {(overview?.tests || []).map((test) => {
                const shareUrl = appRouteUrl(`/exam/ansar-vdp/test/${test.testId}`);
                const waText = encodeURIComponent(
                  `${test.title}\nপরীক্ষা কোড: ${test.testId} | প্রশ্ন: ${test.questionCount}টি | সময়: ${test.durationMinutes} মিনিট\nমডেল টেস্টে অংশ নিন:\n${shareUrl}`
                );
                const fbHref = `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(
                  shareUrl
                )}`;
                const waHref = `https://wa.me/?text=${waText}`;

                return (
                  <div
                    key={test.testId}
                    className="bg-[#061830] border border-white/10 rounded-2xl p-5 flex flex-col xl:flex-row xl:items-center justify-between gap-4"
                  >
                    <div className="space-y-2 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="px-2.5 py-0.5 rounded-md bg-[#C5A059]/20 border border-[#C5A059]/40 text-[#C5A059] text-xs font-black tracking-wider">
                          {test.testId}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md border text-[11px] font-bold ${
                            test.isEnabled
                              ? "bg-emerald-500/15 border-emerald-500/35 text-emerald-300"
                              : "bg-rose-500/15 border-rose-500/35 text-rose-300"
                          }`}
                        >
                          <Power size={11} />
                          {test.isEnabled ? "Enabled (Public)" : "Disabled"}
                        </span>
                        <span className="text-xs text-slate-400 tabular-nums">
                          {test.questionCount} MCQs · {test.durationMinutes} Min ·{" "}
                          {DIFFICULTY_LABEL[test.difficulty]} · {test.attemptCount || 0} Attempts
                        </span>
                      </div>

                      <h4 className="text-base font-extrabold text-white leading-snug">
                        {test.title}
                      </h4>

                      <div className="text-xs text-slate-400 flex flex-wrap items-center gap-x-3 gap-y-1">
                        <span className="truncate max-w-full font-mono text-[11px] text-sky-300">
                          {shareUrl}
                        </span>
                        <span>· Random Q: {test.randomizeQuestions ? "Yes" : "No"}</span>
                        <span>· Shuffle Options: {test.randomizeOptions ? "Yes" : "No"}</span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => void copyTestLink(test.testId)}
                        className="px-3 py-2 rounded-lg bg-white/10 hover:bg-white/15 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                      >
                        <Copy size={13} />
                        {copiedTestId === test.testId ? "Copied" : "Copy Link"}
                      </button>

                      <a
                        href={waHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-3 py-2 rounded-lg bg-emerald-600/80 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <Share2 size={13} /> WhatsApp
                      </a>

                      <a
                        href={fbHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-3 py-2 rounded-lg bg-blue-600/80 hover:bg-blue-500 text-white text-xs font-bold flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <Share2 size={13} /> Facebook
                      </a>

                      <Link
                        to={`/exam/ansar-vdp/test/${test.testId}?preview=1`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-3 py-2 rounded-lg bg-[#002147] hover:bg-[#003166] border border-white/15 text-white text-xs font-bold flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <ExternalLink size={13} /> Preview Test
                      </Link>

                      <button
                        type="button"
                        onClick={() => void handleToggleTestEnabled(test)}
                        className={`px-3 py-2 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                          test.isEnabled
                            ? "bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border border-amber-500/30"
                            : "bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200 border border-emerald-500/30"
                        }`}
                      >
                        <Power size={13} />
                        {test.isEnabled ? "Disable" : "Enable"}
                      </button>

                      {confirmDeleteTestId === test.testId ? (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => void handleDeleteTest(test.testId)}
                            className="px-2.5 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-black cursor-pointer"
                          >
                            Confirm
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteTestId(null)}
                            className="px-2 py-2 rounded-lg bg-white/10 text-slate-200 text-xs font-bold cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteTestId(test.testId)}
                          className="p-2 rounded-lg bg-rose-500/15 hover:bg-rose-500/30 text-rose-300 cursor-pointer"
                          title="Delete Test"
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: QUESTION BANK */}
      {subTab === "bank" && (
        <div className="space-y-4">
          <div className="bg-[#061830] border border-white/10 rounded-2xl p-4 grid grid-cols-1 md:grid-cols-4 gap-3">
            <div className="relative">
              <Search
                size={15}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
              />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="প্রশ্ন বা টপিক খুঁজুন..."
                className="w-full pl-9 pr-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-xs text-white focus:outline-none focus:border-[#C5A059]"
              />
            </div>

            <select
              value={subjectFilter}
              onChange={(e) => setSubjectFilter(e.target.value)}
              className="px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-xs text-white focus:outline-none focus:border-[#C5A059]"
            >
              <option value="ALL">All 9 Subjects</option>
              {ANSAR_VDP_SUBJECTS.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>

            <select
              value={difficultyFilter}
              onChange={(e) => setDifficultyFilter(e.target.value)}
              className="px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-xs text-white focus:outline-none focus:border-[#C5A059]"
            >
              <option value="ALL">All Difficulties</option>
              <option value="easy">Easy</option>
              <option value="medium">Medium</option>
              <option value="hard">Hard</option>
            </select>

            <select
              value={verifiedFilter}
              onChange={(e) => setVerifiedFilter(e.target.value as any)}
              className="px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-xs text-white focus:outline-none focus:border-[#C5A059]"
            >
              <option value="ALL">All Verification States</option>
              <option value="VERIFIED">Verified Only</option>
              <option value="UNVERIFIED">Pending Verification</option>
            </select>
          </div>

          <div className="text-xs text-slate-400 flex items-center gap-2">
            <Filter size={13} />
            Showing <strong className="text-white tabular-nums">{filteredQuestions.length}</strong>{" "}
            questions
          </div>

          <div className="space-y-3">
            {filteredQuestions.map((q) => (
              <div
                key={q.id}
                className="bg-[#061830] border border-white/10 rounded-xl p-4 space-y-3"
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold">
                      <span className="px-2 py-0.5 rounded bg-[#002147] text-[#C5A059] border border-[#C5A059]/30">
                        {q.subject}
                      </span>
                      <span className="text-slate-400">{q.topic}</span>
                      <span className="uppercase text-slate-400">· {q.difficulty}</span>
                      <span className="text-slate-400">· Source: {q.source}</span>
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border ${
                          q.verified
                            ? "bg-emerald-500/15 border-emerald-500/35 text-emerald-300"
                            : "bg-amber-500/15 border-amber-500/35 text-amber-300"
                        }`}
                      >
                        <CheckCircle2 size={11} />
                        {q.verified ? "Verified" : "Unverified"}
                      </span>
                    </div>
                    <p className="text-sm font-bold text-white leading-relaxed">
                      {q.question}
                    </p>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleToggleVerifyQuestion(q)}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-bold cursor-pointer whitespace-nowrap ${
                        q.verified
                          ? "bg-amber-500/15 text-amber-200 hover:bg-amber-500/25"
                          : "bg-emerald-500/20 text-emerald-200 hover:bg-emerald-500/30"
                      }`}
                    >
                      {q.verified ? "Unverify" : "Mark Verified"}
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditQuestion(q)}
                      className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                      title="Edit Question"
                    >
                      <Edit3 size={14} />
                    </button>
                    {confirmDeleteQId === q.id ? (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => void handleDeleteQuestion(q.id)}
                          className="px-2 py-1 rounded bg-rose-600 text-white text-[11px] font-black cursor-pointer"
                        >
                          Delete
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteQId(null)}
                          className="px-2 py-1 rounded bg-white/10 text-slate-200 text-[11px] cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteQId(q.id)}
                        className="p-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/30 text-rose-300 cursor-pointer"
                        title="Delete Question"
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                  {q.options.map((opt) => {
                    const isAns = opt.key === q.correctAnswer;
                    return (
                      <div
                        key={opt.key}
                        className={`px-3 py-2 rounded-lg border flex items-center gap-2 ${
                          isAns
                            ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-200 font-bold"
                            : "bg-[#020B18]/70 border-white/10 text-slate-300"
                        }`}
                      >
                        <span className="font-black text-[#C5A059]">{opt.key}.</span>
                        <span>{opt.text}</span>
                      </div>
                    );
                  })}
                </div>

                {q.explanation && (
                  <p className="text-xs text-slate-300 bg-[#020B18]/60 border border-white/10 rounded-lg px-3 py-2">
                    <strong className="text-[#C5A059]">ব্যাখ্যা:</strong> {q.explanation}
                  </p>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 3: PUBLIC CANDIDATE ATTEMPTS */}
      {subTab === "attempts" && (
        <div className="bg-[#061830] border border-white/10 rounded-2xl overflow-hidden">
          {(overview?.attempts || []).length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-400">
              এখনো কোনো পরীক্ষার্থী মডেল টেস্টে অংশগ্রহণ করেননি।
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#020B18] text-slate-300 uppercase tracking-wider border-b border-white/10">
                  <tr>
                    <th className="px-4 py-3">Candidate Name</th>
                    <th className="px-4 py-3">Test ID</th>
                    <th className="px-4 py-3">Score</th>
                    <th className="px-4 py-3">Percentage</th>
                    <th className="px-4 py-3">Correct / Wrong / Blank</th>
                    <th className="px-4 py-3">Time Taken</th>
                    <th className="px-4 py-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/10 text-slate-200">
                  {(overview?.attempts || []).map((att) => (
                    <tr key={att.attemptId} className="hover:bg-white/5">
                      <td className="px-4 py-3 font-bold text-white">{att.candidateName}</td>
                      <td className="px-4 py-3 font-mono text-[#C5A059]">{att.testId}</td>
                      <td className="px-4 py-3 font-black tabular-nums">
                        {att.obtainedMarks} / {att.totalQuestions}
                      </td>
                      <td className="px-4 py-3 font-bold tabular-nums text-emerald-300">
                        {att.percentage}%
                      </td>
                      <td className="px-4 py-3 tabular-nums">
                        {att.correctAnswers} / {att.incorrectAnswers} / {att.unansweredQuestions}
                      </td>
                      <td className="px-4 py-3 tabular-nums">
                        {att.timeTakenSeconds > 0 ? formatSeconds(att.timeTakenSeconds) : "—"}
                      </td>
                      <td className="px-4 py-3 uppercase text-[11px] font-bold">
                        {att.status}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* MODAL 1: ADD / EDIT MANUAL QUESTION */}
      {qModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveQuestion}
            className="bg-[#061830] border border-[#C5A059]/35 rounded-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-4 text-white"
          >
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <h3 className="text-base font-black">
                {editingQuestion ? "Edit MCQ Question" : "Add New MCQ Question"}
              </h3>
              <button
                type="button"
                onClick={() => setQModalOpen(false)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-300 mb-1">
                  Subject
                </label>
                <select
                  value={qForm.subject}
                  onChange={(e) =>
                    setQForm((f) => ({ ...f, subject: e.target.value as AnsarVdpSubject }))
                  }
                  className="w-full px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-xs text-white"
                >
                  {ANSAR_VDP_SUBJECTS.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-300 mb-1">
                  Topic
                </label>
                <input
                  type="text"
                  value={qForm.topic}
                  onChange={(e) => setQForm((f) => ({ ...f, topic: e.target.value }))}
                  placeholder="যেমন: সংবিধান / সন্ধি"
                  className="w-full px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-xs text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-300 mb-1">
                  Difficulty
                </label>
                <select
                  value={qForm.difficulty}
                  onChange={(e) =>
                    setQForm((f) => ({
                      ...f,
                      difficulty: e.target.value as AnsarVdpDifficulty,
                    }))
                  }
                  className="w-full px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-xs text-white"
                >
                  <option value="easy">Easy</option>
                  <option value="medium">Medium</option>
                  <option value="hard">Hard</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-300 mb-1">
                Question Stem *
              </label>
              <textarea
                rows={3}
                required
                value={qForm.question}
                onChange={(e) => setQForm((f) => ({ ...f, question: e.target.value }))}
                placeholder="প্রশ্নটি এখানে লিখুন..."
                className="w-full px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-xs text-white"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {(["A", "B", "C", "D"] as AnsarVdpOptionKey[]).map((key) => {
                const field = `option${key}` as
                  | "optionA"
                  | "optionB"
                  | "optionC"
                  | "optionD";
                return (
                  <div key={key}>
                    <label className="block text-[11px] font-bold text-slate-300 mb-1">
                      Option {key} *
                    </label>
                    <input
                      type="text"
                      required
                      value={qForm[field]}
                      onChange={(e) =>
                        setQForm((f) => ({ ...f, [field]: e.target.value }))
                      }
                      className="w-full px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-xs text-white"
                    />
                  </div>
                );
              })}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
              <div>
                <label className="block text-[11px] font-bold text-slate-300 mb-1">
                  Correct Answer *
                </label>
                <select
                  value={qForm.correctAnswer}
                  onChange={(e) =>
                    setQForm((f) => ({
                      ...f,
                      correctAnswer: e.target.value as AnsarVdpOptionKey,
                    }))
                  }
                  className="w-full px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-xs text-white"
                >
                  <option value="A">Option A</option>
                  <option value="B">Option B</option>
                  <option value="C">Option C</option>
                  <option value="D">Option D</option>
                </select>
              </div>

              <label className="flex items-center gap-2 text-xs font-bold text-slate-200 cursor-pointer pb-2">
                <input
                  type="checkbox"
                  checked={qForm.verified}
                  onChange={(e) =>
                    setQForm((f) => ({ ...f, verified: e.target.checked }))
                  }
                  className="rounded accent-[#C5A059]"
                />
                Mark as Verified (Eligible for Model Tests)
              </label>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-300 mb-1">
                Explanation
              </label>
              <textarea
                rows={2}
                value={qForm.explanation}
                onChange={(e) =>
                  setQForm((f) => ({ ...f, explanation: e.target.value }))
                }
                placeholder="সঠিক উত্তরের সংক্ষিপ্ত ব্যাখ্যা..."
                className="w-full px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-xs text-white"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-white/10">
              <button
                type="button"
                onClick={() => setQModalOpen(false)}
                className="px-4 py-2 rounded-xl bg-white/10 text-xs font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingQuestion}
                className="px-5 py-2 rounded-xl bg-[#C5A059] text-[#00152e] text-xs font-black cursor-pointer flex items-center gap-1.5"
              >
                {savingQuestion && <Loader2 size={14} className="animate-spin" />}
                Save Question
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL 2: BULK CSV / JSON IMPORT */}
      {importModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#061830] border border-[#C5A059]/35 rounded-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-4 text-white">
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <h3 className="text-base font-black flex items-center gap-2">
                <FileSpreadsheet size={18} className="text-[#C5A059]" />
                Bulk Import Questions (CSV / JSON)
              </h3>
              <button
                type="button"
                onClick={() => setImportModalOpen(false)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setImportFormat("csv")}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                    importFormat === "csv"
                      ? "bg-[#C5A059] text-[#00152e]"
                      : "bg-white/10 text-slate-300"
                  }`}
                >
                  CSV Format
                </button>
                <button
                  type="button"
                  onClick={() => setImportFormat("json")}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                    importFormat === "json"
                      ? "bg-[#C5A059] text-[#00152e]"
                      : "bg-white/10 text-slate-300"
                  }`}
                >
                  JSON Format
                </button>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => downloadSampleTemplate("csv")}
                  className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-bold flex items-center gap-1 cursor-pointer"
                >
                  <Download size={13} /> Sample CSV
                </button>
                <button
                  type="button"
                  onClick={() => downloadSampleTemplate("json")}
                  className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-bold flex items-center gap-1 cursor-pointer"
                >
                  <Download size={13} /> Sample JSON
                </button>
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-300 mb-1.5">
                Upload .csv or .json file
              </label>
              <input
                type="file"
                accept=".csv,.json,text/csv,application/json"
                onChange={handleBulkFileChange}
                className="block w-full text-xs text-slate-300 file:mr-3 file:py-2 file:px-4 file:rounded-lg file:border-0 file:bg-[#002147] file:text-white file:font-bold hover:file:bg-[#003166] cursor-pointer"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-300 mb-1">
                Or paste {importFormat.toUpperCase()} content directly
              </label>
              <textarea
                rows={8}
                value={importText}
                onChange={(e) => setImportText(e.target.value)}
                placeholder={
                  importFormat === "csv"
                    ? "subject,topic,difficulty,question,optionA,optionB,optionC,optionD,correctAnswer,explanation,verified"
                    : '[{"subject":"বাংলা","topic":"...","difficulty":"medium","question":"...","optionA":"...","optionB":"...","optionC":"...","optionD":"...","correctAnswer":"A","explanation":"...","verified":true}]'
                }
                className="w-full px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-xs font-mono text-white"
              />
            </div>

            {importSummary && (
              <div className="px-3 py-2 rounded-lg bg-white/10 border border-white/15 text-xs font-bold">
                {importSummary}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-white/10">
              <button
                type="button"
                onClick={() => setImportModalOpen(false)}
                className="px-4 py-2 rounded-xl bg-white/10 text-xs font-bold cursor-pointer"
              >
                Close
              </button>
              <button
                type="button"
                disabled={importing || !importText.trim()}
                onClick={() => void handleRunBulkImport()}
                className="px-5 py-2 rounded-xl bg-[#C5A059] text-[#00152e] text-xs font-black cursor-pointer flex items-center gap-1.5 disabled:opacity-45"
              >
                {importing && <Loader2 size={14} className="animate-spin" />}
                Import Questions
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 3: GEMINI AI QUESTION GENERATOR & REVIEW QUEUE */}
      {aiModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#061830] border border-indigo-400/35 rounded-2xl max-w-3xl w-full max-h-[92vh] overflow-y-auto p-6 space-y-4 text-white">
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <h3 className="text-base font-black flex items-center gap-2">
                <Sparkles size={18} className="text-indigo-300" />
                AI Practice Question Generator (Admin Review Required)
              </h3>
              <button
                type="button"
                onClick={() => setAiModalOpen(false)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div className="px-3.5 py-2.5 rounded-xl bg-amber-500/15 border border-amber-500/35 text-xs text-amber-100 flex items-start gap-2">
              <AlertTriangle size={15} className="shrink-0 mt-0.5 text-amber-300" />
              <span>
                AI কেবল অনুশীলনমূলক প্রশ্ন (Practice MCQs) তৈরি করে — এগুলো কখনোই বিগত বছরের প্রশ্ন হিসেবে গণ্য নয়। প্রশ্নব্যাংকে যুক্ত করার আগে নিচে প্রতিটি প্রশ্ন ও ব্যাখ্যা যাচাই করুন।
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-300 mb-1">
                  Quantity (1–30)
                </label>
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={aiCount}
                  onChange={(e) => setAiCount(Number(e.target.value) || 5)}
                  className="w-full px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-xs text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-300 mb-1">
                  Difficulty
                </label>
                <select
                  value={aiDifficulty}
                  onChange={(e) => setAiDifficulty(e.target.value as any)}
                  className="w-full px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-xs text-white"
                >
                  <option value="mixed">Mixed</option>
                  <option value="easy">Easy</option>
                  <option value="medium">Medium</option>
                  <option value="hard">Hard</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-300 mb-1">
                  Optional Topic Focus
                </label>
                <input
                  type="text"
                  value={aiTopicFocus}
                  onChange={(e) => setAiTopicFocus(e.target.value)}
                  placeholder="যেমন: বাংলাদেশ সংবিধান"
                  className="w-full px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-xs text-white"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-[11px] font-bold text-slate-300">
                  Target Subjects
                </label>
                <button
                  type="button"
                  onClick={() => setAiSubjects([...ANSAR_VDP_SUBJECTS])}
                  className="text-[11px] font-bold text-[#C5A059] hover:underline cursor-pointer"
                >
                  Select All
                </button>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {ANSAR_VDP_SUBJECTS.map((subj) => {
                  const checked = aiSubjects.includes(subj);
                  return (
                    <label
                      key={subj}
                      className={`px-2.5 py-1.5 rounded-lg border text-xs flex items-center gap-2 cursor-pointer ${
                        checked
                          ? "bg-indigo-500/20 border-indigo-400/50 text-white"
                          : "bg-[#020B18] border-white/10 text-slate-400"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          setAiSubjects((prev) =>
                            e.target.checked
                              ? [...prev, subj]
                              : prev.filter((x) => x !== subj)
                          );
                        }}
                        className="accent-indigo-400"
                      />
                      <span className="truncate">{subj}</span>
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                disabled={generatingAi}
                onClick={() => void handleGenerateAiDrafts()}
                className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-black flex items-center gap-2 cursor-pointer disabled:opacity-50"
              >
                {generatingAi ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <Sparkles size={14} />
                )}
                Generate Draft MCQs for Review
              </button>
            </div>

            {aiNotice && (
              <p className="text-xs text-indigo-200 bg-indigo-500/15 border border-indigo-400/30 rounded-lg px-3 py-2">
                {aiNotice}
              </p>
            )}

            {aiDrafts.length > 0 && (
              <div className="space-y-3 border-t border-white/10 pt-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-xs font-black uppercase tracking-wider text-slate-200">
                    Review Queue ({aiDrafts.length} Drafts)
                  </h4>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={approvingDrafts}
                      onClick={() => void handleApproveAiDrafts(false)}
                      className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-bold cursor-pointer"
                    >
                      Save as Unverified
                    </button>
                    <button
                      type="button"
                      disabled={approvingDrafts}
                      onClick={() => void handleApproveAiDrafts(true)}
                      className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer"
                    >
                      {approvingDrafts && <Loader2 size={13} className="animate-spin" />}
                      Approve &amp; Add All as Verified
                    </button>
                  </div>
                </div>

                <div className="space-y-2.5 max-h-[340px] overflow-y-auto pr-1">
                  {aiDrafts.map((d, idx) => (
                    <div
                      key={d.tempId}
                      className="bg-[#020B18] border border-white/10 rounded-xl p-3.5 space-y-2 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-[#C5A059]">
                          #{idx + 1} · {d.subject} · {d.difficulty}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setAiDrafts((prev) =>
                              prev.filter((item) => item.tempId !== d.tempId)
                            )
                          }
                          className="text-rose-300 hover:text-rose-200 text-xs font-bold cursor-pointer"
                        >
                          Remove
                        </button>
                      </div>
                      <p className="font-bold text-white">{d.question}</p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                        {d.options.map((opt) => (
                          <div
                            key={opt.key}
                            className={`px-2.5 py-1.5 rounded border ${
                              opt.key === d.correctAnswer
                                ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-200 font-bold"
                                : "border-white/10 text-slate-300"
                            }`}
                          >
                            {opt.key}. {opt.text}
                          </div>
                        ))}
                      </div>
                      {d.explanation && (
                        <p className="text-slate-400">
                          <strong>ব্যাখ্যা:</strong> {d.explanation}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* MODAL 4: AUTOMATIC MODEL TEST GENERATOR */}
      {genModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleGenerateModelTest}
            className="bg-[#061830] border border-[#C5A059]/40 rounded-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-4 text-white"
          >
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <h3 className="text-base font-black flex items-center gap-2">
                <Wand2 size={18} className="text-[#C5A059]" />
                Automatic Model Test Generator
              </h3>
              <button
                type="button"
                onClick={() => setGenModalOpen(false)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-300 mb-1">
                Model Test Title (Optional — auto-numbered AVD-000X)
              </label>
              <input
                type="text"
                value={genTitle}
                onChange={(e) => setGenTitle(e.target.value)}
                placeholder="যেমন: আনসার ও ভিডিপি উপজেলা প্রশিক্ষক প্রস্তুতি — মডেল টেস্ট ০২"
                className="w-full px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-xs text-white"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-300 mb-1">
                  Question Count
                </label>
                <select
                  value={genQuestionCount}
                  onChange={(e) => setGenQuestionCount(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-xs text-white"
                >
                  {QUESTION_COUNTS.map((n) => (
                    <option key={n} value={n}>
                      {n} Questions
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-300 mb-1">
                  Duration
                </label>
                <select
                  value={genDuration}
                  onChange={(e) => setGenDuration(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-xs text-white"
                >
                  {DURATION_OPTIONS.map((m) => (
                    <option key={m} value={m}>
                      {m} Minutes
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-300 mb-1">
                  Difficulty
                </label>
                <select
                  value={genDifficulty}
                  onChange={(e) => setGenDifficulty(e.target.value as any)}
                  className="w-full px-3 py-2 rounded-xl bg-[#020B18] border border-white/15 text-xs text-white"
                >
                  <option value="mixed">Mixed</option>
                  <option value="easy">Easy</option>
                  <option value="medium">Medium</option>
                  <option value="hard">Hard</option>
                </select>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-[11px] font-bold text-slate-300">
                  Subject Selection
                </label>
                <button
                  type="button"
                  onClick={() => setGenSubjects([...ANSAR_VDP_SUBJECTS])}
                  className="text-[11px] font-bold text-[#C5A059] hover:underline cursor-pointer"
                >
                  Select All 9 Subjects
                </button>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {ANSAR_VDP_SUBJECTS.map((subj) => {
                  const checked = genSubjects.includes(subj);
                  return (
                    <label
                      key={subj}
                      className={`px-2.5 py-1.5 rounded-lg border text-xs flex items-center gap-2 cursor-pointer ${
                        checked
                          ? "bg-[#C5A059]/20 border-[#C5A059]/60 text-white"
                          : "bg-[#020B18] border-white/10 text-slate-400"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          setGenSubjects((prev) =>
                            e.target.checked
                              ? [...prev, subj]
                              : prev.filter((x) => x !== subj)
                          );
                        }}
                        className="accent-[#C5A059]"
                      />
                      <span className="truncate">{subj}</span>
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs pt-1">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={genRandomQuestions}
                  onChange={(e) => setGenRandomQuestions(e.target.checked)}
                  className="accent-[#C5A059]"
                />
                <span>Random question order</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={genRandomOptions}
                  onChange={(e) => setGenRandomOptions(e.target.checked)}
                  className="accent-[#C5A059]"
                />
                <span>Random option order</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={genEnabled}
                  onChange={(e) => setGenEnabled(e.target.checked)}
                  className="accent-[#C5A059]"
                />
                <span>Enable public access</span>
              </label>
            </div>

            {/* Verified Pool Readiness Indicator */}
            <div
              className={`px-4 py-3 rounded-xl border text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                matchingVerifiedCount >= genQuestionCount
                  ? "bg-emerald-500/15 border-emerald-500/35 text-emerald-200"
                  : "bg-amber-500/15 border-amber-500/35 text-amber-200"
              }`}
            >
              <div className="flex items-center gap-2">
                <Clock size={15} />
                <span>
                  Matching Verified Questions:{" "}
                  <strong className="tabular-nums">{matchingVerifiedCount}</strong> /{" "}
                  <strong className="tabular-nums">{genQuestionCount}</strong> required
                </span>
              </div>
              {matchingVerifiedCount < genQuestionCount && (
                <button
                  type="button"
                  onClick={openAiToFillShortage}
                  className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-bold flex items-center gap-1 cursor-pointer whitespace-nowrap"
                >
                  <Sparkles size={13} /> Generate Missing with AI for Review
                </button>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-white/10">
              <button
                type="button"
                onClick={() => setGenModalOpen(false)}
                className="px-4 py-2 rounded-xl bg-white/10 text-xs font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={
                  generatingTest || matchingVerifiedCount < genQuestionCount
                }
                className="px-5 py-2 rounded-xl bg-[#C5A059] text-[#00152e] text-xs font-black cursor-pointer flex items-center gap-1.5 disabled:opacity-45"
              >
                {generatingTest && <Loader2 size={14} className="animate-spin" />}
                Create &amp; Publish Model Test
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
