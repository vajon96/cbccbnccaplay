export const ANSAR_VDP_SUBJECTS = [
  "বাংলা",
  "English",
  "গণিত",
  "সাধারণ জ্ঞান",
  "বাংলাদেশ বিষয়াবলি",
  "আন্তর্জাতিক বিষয়াবলি",
  "ICT",
  "আনসার ও ভিডিপি বিষয়াবলি",
  "মানসিক দক্ষতা",
] as const;

export type AnsarVdpSubject = (typeof ANSAR_VDP_SUBJECTS)[number];

export type AnsarVdpDifficulty = "easy" | "medium" | "hard";
export type AnsarVdpOptionKey = "A" | "B" | "C" | "D";
export type AnsarVdpQuestionSource =
  | "manual"
  | "csv"
  | "json"
  | "gemini_ai"
  | "curated_seed";

export interface AnsarVdpOptionItem {
  key: AnsarVdpOptionKey;
  text: string;
}

export interface AnsarVdpQuestion {
  id: string;
  subject: AnsarVdpSubject;
  topic: string;
  difficulty: AnsarVdpDifficulty;
  question: string;
  options: AnsarVdpOptionItem[];
  correctAnswer: AnsarVdpOptionKey;
  explanation: string;
  verified: boolean;
  source: AnsarVdpQuestionSource;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface AnsarVdpSanitizedQuestion {
  id: string;
  order: number;
  subject: AnsarVdpSubject;
  topic: string;
  difficulty: AnsarVdpDifficulty;
  question: string;
  options: AnsarVdpOptionItem[];
}

export interface AnsarVdpAiDraftQuestion {
  tempId: string;
  subject: AnsarVdpSubject;
  topic: string;
  difficulty: AnsarVdpDifficulty;
  question: string;
  options: AnsarVdpOptionItem[];
  correctAnswer: AnsarVdpOptionKey;
  explanation: string;
  verified: false;
  source: "gemini_ai";
}

export interface AnsarVdpModelTest {
  testId: string;
  title: string;
  subtitle?: string;
  description?: string;
  questionCount: number;
  durationMinutes: number;
  difficulty: AnsarVdpDifficulty | "mixed";
  subjects: AnsarVdpSubject[];
  randomizeQuestions: boolean;
  randomizeOptions: boolean;
  isEnabled: boolean;
  questionIds: string[];
  questionSnapshots?: AnsarVdpSanitizedQuestion[];
  attemptCount?: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface AnsarVdpPublicTestMeta {
  testId: string;
  title: string;
  subtitle?: string;
  description?: string;
  questionCount: number;
  durationMinutes: number;
  difficulty: AnsarVdpDifficulty | "mixed";
  subjects: AnsarVdpSubject[];
  randomizeQuestions: boolean;
  randomizeOptions: boolean;
  isEnabled: boolean;
  createdAt: string;
}

export interface AnsarVdpSubjectBreakdown {
  subject: AnsarVdpSubject;
  total: number;
  correct: number;
  wrong: number;
  unanswered: number;
  percentage: number;
}

export interface AnsarVdpReviewItem {
  questionId: string;
  order: number;
  subject: AnsarVdpSubject;
  topic: string;
  difficulty: AnsarVdpDifficulty;
  question: string;
  options: AnsarVdpOptionItem[];
  selectedAnswer: AnsarVdpOptionKey | "";
  correctAnswer: AnsarVdpOptionKey;
  isCorrect: boolean;
  status: "correct" | "wrong" | "unanswered";
  explanation: string;
}

export interface AnsarVdpResult {
  attemptId: string;
  testId: string;
  testTitle: string;
  candidateName: string;
  status: "submitted" | "auto_submitted";
  totalQuestions: number;
  correctAnswers: number;
  incorrectAnswers: number;
  unansweredQuestions: number;
  obtainedMarks: number;
  totalMarks: number;
  percentage: number;
  timeTakenSeconds: number;
  startedAt: string;
  submittedAt: string;
  subjectBreakdown: AnsarVdpSubjectBreakdown[];
  reviewItems: AnsarVdpReviewItem[];
}

export interface AnsarVdpAttemptSummary {
  attemptId: string;
  testId: string;
  testTitle: string;
  candidateName: string;
  status: "in_progress" | "submitted" | "auto_submitted";
  totalQuestions: number;
  correctAnswers: number;
  incorrectAnswers: number;
  unansweredQuestions: number;
  obtainedMarks: number;
  percentage: number;
  timeTakenSeconds: number;
  startedAt: string;
  submittedAt?: string;
}

export interface AnsarVdpStartedAttempt {
  attemptId: string;
  attemptToken: string;
  test: AnsarVdpPublicTestMeta;
  candidateName: string;
  status: "in_progress" | "submitted" | "auto_submitted";
  startedAt: string;
  expiresAt: string;
  remainingSeconds: number;
  questions: AnsarVdpSanitizedQuestion[];
  answers: Record<string, AnsarVdpOptionKey>;
  result?: AnsarVdpResult;
}
