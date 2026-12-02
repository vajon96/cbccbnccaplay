import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowLeft,
  ArrowRight,
  Award,
  BookOpen,
  Clock,
  Copy,
  FileText,
  Loader2,
  RotateCcw,
  Search,
  Share2,
  ShieldCheck,
} from "lucide-react";
import { ExamNavbar } from "../components/exam/ExamNavbar";
import { useDocumentMeta } from "../hooks/useDocumentMeta";
import { appRouteUrl } from "../lib/api";
import { fetchPublicAnsarVdpTests } from "../services/ansarVdpService";
import { ANSAR_VDP_SUBJECTS, AnsarVdpPublicTestMeta } from "../types/ansarVdp";

export function AnsarVdpHub() {
  useDocumentMeta({
    title: "আনসার ও ভিডিপি – উপজেলা প্রশিক্ষক প্রস্তুতি | CBCC BNCC Exam Portal",
    description:
      "Ansar & VDP Upazila Instructor Preliminary Model Test — অনুশীলনমূলক অনলাইন MCQ মডেল টেস্ট।",
  });

  const [tests, setTests] = useState<AnsarVdpPublicTestMeta[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const loadTests = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await fetchPublicAnsarVdpTests();
      setTests(list);
    } catch (err: any) {
      setError(err?.message || "মডেল টেস্ট তালিকা লোড করা যায়নি।");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadTests();
  }, [loadTests]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return tests;
    return tests.filter(
      (t) =>
        t.testId.toLowerCase().includes(q) ||
        t.title.toLowerCase().includes(q) ||
        (t.description || "").toLowerCase().includes(q)
    );
  }, [tests, search]);

  const handleCopy = async (testId: string) => {
    const url = appRouteUrl(`/exam/ansar-vdp/test/${testId}`);
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(testId);
      setTimeout(() => setCopiedId((cur) => (cur === testId ? null : cur)), 2000);
    } catch {
      // Clipboard blocked in restricted browser contexts
    }
  };

  return (
    <div className="min-h-screen bg-[#020B18] text-white font-sans flex flex-col">
      <ExamNavbar title="আনসার ও ভিডিপি প্রশিক্ষক প্রস্তুতি" />

      <main className="flex-1 max-w-6xl mx-auto w-full px-4 sm:px-6 lg:px-8 py-10 space-y-10">
        <div className="flex items-center justify-between gap-4">
          <Link
            to="/exam"
            className="inline-flex items-center gap-2 text-xs font-bold text-slate-300 hover:text-[#C5A059] transition-colors"
          >
            <ArrowLeft size={15} /> Exam Portal-এ ফিরে যান
          </Link>
        </div>

        {/* Hero */}
        <section className="bg-[#061830] border border-[#C5A059]/35 rounded-2xl p-6 sm:p-8 space-y-5">
          <div className="inline-flex items-center gap-2 text-[#C5A059] text-xs font-extrabold uppercase tracking-[0.18em]">
            <ShieldCheck size={15} />
            Preliminary Model Test Series
          </div>

          <div className="space-y-2">
            <h1 className="text-2xl sm:text-4xl font-extrabold tracking-tight text-white font-display">
              আনসার ও ভিডিপি – উপজেলা প্রশিক্ষক প্রস্তুতি
            </h1>
            <p className="text-sm sm:text-base text-slate-300 max-w-3xl leading-relaxed">
              বাংলাদেশ আনসার ও গ্রাম প্রতিরক্ষা বাহিনীর উপজেলা/থানা প্রশিক্ষক পদের প্রাথমিক প্রস্তুতির জন্য অনুশীলনমূলক অনলাইন MCQ মডেল টেস্ট। কোনো লগইন ছাড়াই শুধুমাত্র আপনার নাম লিখে সরাসরি পরীক্ষায় অংশগ্রহণ করুন।
            </p>
          </div>

          <div className="pt-2">
            <p className="text-xs font-bold text-slate-400 mb-2 flex items-center gap-1.5">
              <BookOpen size={13} className="text-[#C5A059]" /> অন্তর্ভুক্ত ৯টি বিষয়:
            </p>
            <div className="flex flex-wrap gap-2">
              {ANSAR_VDP_SUBJECTS.map((subj) => (
                <span
                  key={subj}
                  className="px-2.5 py-1 rounded-lg bg-[#020B18] border border-white/10 text-xs font-semibold text-slate-200"
                >
                  {subj}
                </span>
              ))}
            </div>
          </div>
        </section>

        {/* Search & Test List */}
        <section className="space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <h2 className="text-lg font-extrabold text-white flex items-center gap-2">
              <Award size={18} className="text-[#C5A059]" />
              সক্রিয় মডেল টেস্টসমূহ ({filtered.length})
            </h2>

            <div className="relative w-full sm:w-72">
              <Search
                size={15}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
              />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="টেস্ট কোড (AVD-0001) বা নাম লিখুন..."
                className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-[#061830] border border-white/15 text-xs text-white focus:outline-none focus:border-[#C5A059]"
              />
            </div>
          </div>

          {loading ? (
            <div className="py-16 flex flex-col items-center justify-center gap-3 text-slate-300">
              <Loader2 className="w-8 h-8 animate-spin text-[#C5A059]" />
              <p className="text-xs font-bold uppercase tracking-widest">
                মডেল টেস্ট লোড হচ্ছে...
              </p>
            </div>
          ) : error ? (
            <div className="bg-rose-500/15 border border-rose-500/35 rounded-2xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <p className="text-sm font-bold text-rose-200">{error}</p>
              <button
                type="button"
                onClick={() => void loadTests()}
                className="px-4 py-2 rounded-xl bg-[#C5A059] hover:bg-[#b59048] text-[#00152e] font-black text-xs uppercase tracking-wider inline-flex items-center gap-2 shrink-0 cursor-pointer"
              >
                <RotateCcw size={14} /> পুনরায় চেষ্টা করুন
              </button>
            </div>
          ) : filtered.length === 0 ? (
            <div className="bg-[#061830] border border-white/10 rounded-2xl p-10 text-center space-y-2">
              <p className="text-sm font-bold text-slate-300">
                বর্তমানে কোনো সক্রিয় মডেল টেস্ট পাওয়া যায়নি।
              </p>
              <p className="text-xs text-slate-400">
                অ্যাডমিন প্যানেল থেকে মডেল টেস্ট সক্রিয় করার পর এখানে প্রদর্শিত হবে।
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {filtered.map((test) => {
                const shareUrl = appRouteUrl(`/exam/ansar-vdp/test/${test.testId}`);
                const waHref = `https://wa.me/?text=${encodeURIComponent(
                  `${test.title}\nপরীক্ষা কোড: ${test.testId} | প্রশ্ন: ${test.questionCount}টি | সময়: ${test.durationMinutes} মিনিট\nঅংশ নিন: ${shareUrl}`
                )}`;

                return (
                  <div
                    key={test.testId}
                    className="bg-[#061830] border border-white/10 hover:border-[#C5A059]/50 transition-colors rounded-2xl p-6 flex flex-col justify-between gap-5"
                  >
                    <div className="space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="px-2.5 py-0.5 rounded-md bg-[#C5A059]/20 border border-[#C5A059]/40 text-[#C5A059] text-xs font-black tracking-wider">
                          {test.testId}
                        </span>
                        <span className="text-xs font-bold text-slate-300 uppercase">
                          {test.difficulty}
                        </span>
                      </div>

                      <h3 className="text-lg font-extrabold text-white leading-snug">
                        {test.title}
                      </h3>

                      <p className="text-xs text-slate-300 leading-relaxed">
                        {test.description ||
                          "অনলাইনে অনুশীলনমূলক MCQ পরীক্ষায় অংশগ্রহণ করুন।"}
                      </p>

                      <div className="flex flex-wrap items-center gap-4 text-xs text-slate-300 pt-1">
                        <span className="inline-flex items-center gap-1.5 font-semibold tabular-nums">
                          <FileText size={14} className="text-[#C5A059]" />
                          {test.questionCount}টি MCQ
                        </span>
                        <span className="inline-flex items-center gap-1.5 font-semibold tabular-nums">
                          <Clock size={14} className="text-[#C5A059]" />
                          {test.durationMinutes} মিনিট
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-white/10">
                      <Link
                        to={`/exam/ansar-vdp/test/${test.testId}`}
                        className="px-5 py-2.5 rounded-xl bg-[#C5A059] hover:bg-[#b59048] text-[#00152e] font-black text-xs uppercase tracking-wider inline-flex items-center gap-2 whitespace-nowrap"
                      >
                        মডেল টেস্ট শুরু করুন
                        <ArrowRight size={15} />
                      </Link>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void handleCopy(test.testId)}
                          className="p-2 rounded-lg bg-white/10 hover:bg-white/15 text-white cursor-pointer"
                          title="Copy Shareable Link"
                        >
                          <Copy size={14} />
                        </button>
                        {copiedId === test.testId && (
                          <span className="text-[11px] font-bold text-emerald-300">
                            Copied
                          </span>
                        )}
                        <a
                          href={waHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="p-2 rounded-lg bg-emerald-600/80 hover:bg-emerald-500 text-white"
                          title="Share on WhatsApp"
                        >
                          <Share2 size={14} />
                        </a>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
