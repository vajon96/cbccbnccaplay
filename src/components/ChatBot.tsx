import { useState, useRef, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  MessageSquare,
  X,
  Send,
  Loader2,
  Bot,
  User,
  Minimize2,
  Maximize2,
  ShieldCheck,
} from "lucide-react";
import {
  fetchBnccAiStatus,
  sendBnccAiChat,
  type BnccAiCitation,
  type BnccAiStatus,
} from "../services/bnccAiService";

interface Message {
  role: "user" | "model";
  text: string;
  citations?: BnccAiCitation[];
  modelUsed?: string;
}

export function ChatBot() {
  const [isOpen, setIsOpen] = useState(false);
  const [isMinimized, setIsMinimized] = useState(false);
  const [input, setInput] = useState("");
  const [sessionId] = useState(() => `web_${Math.random().toString(36).slice(2, 10)}`);
  const [aiStatus, setAiStatus] = useState<BnccAiStatus | null>(null);
  const [messages, setMessages] = useState<Message[]>([
    {
      role: "model",
      text: "স্বাগতম! আমি BNCC AI — কক্সবাজার সিটি কলেজ বিএনসিসি প্লাটুনের বুদ্ধিমান সহকারী। বাংলা বা ইংরেজিতে প্রশ্ন করুন। (Welcome! Ask me anything about CBCC BNCC Platoon in Bengali or English.)",
    },
  ]);
  const [isLoading, setIsLoading] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages]);

  useEffect(() => {
    if (!isOpen) return;
    fetchBnccAiStatus()
      .then((st) => setAiStatus(st))
      .catch(() => setAiStatus(null));
  }, [isOpen]);

  const handleSend = async () => {
    if (!input.trim() || isLoading) return;

    const userMessage = input.trim();
    setInput("");
    setMessages((prev) => [...prev, { role: "user", text: userMessage }]);
    setIsLoading(true);

    try {
      const res = await sendBnccAiChat(userMessage, sessionId);
      setMessages((prev) => [
        ...prev,
        {
          role: "model",
          text: res.answer,
          citations: res.citations,
          modelUsed: res.model_used,
        },
      ]);
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          role: "model",
          text: "দুঃখিত, BNCC AI সার্ভিসের সাথে সংযোগ করা যায়নি। অনুগ্রহ করে আবার চেষ্টা করুন।",
        },
      ]);
    } finally {
      setIsLoading(false);
    }
  };

  const engineLabel = aiStatus
    ? aiStatus.offline_ai_ready
      ? "Offline Model + Local RAG"
      : aiStatus.online_ai_available
      ? "Online AI + Local RAG"
      : aiStatus.local_knowledge_available
      ? "Local Knowledge RAG"
      : "Knowledge Guard"
    : "BNCC AI";

  return (
    <div className="fixed bottom-6 right-6 z-[100] flex flex-col items-end">
      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0, scale: 0.9, y: 20 }}
            animate={{
              opacity: 1,
              scale: 1,
              y: 0,
              height: isMinimized ? "64px" : "520px",
            }}
            exit={{ opacity: 0, scale: 0.9, y: 20 }}
            className="w-[350px] sm:w-[410px] bg-white rounded-2xl shadow-2xl border border-primary/20 overflow-hidden flex flex-col mb-4"
          >
            {/* Header */}
            <div className="bg-primary p-4 flex items-center justify-between text-white">
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 bg-white/20 rounded-full flex items-center justify-center">
                  <Bot size={20} />
                </div>
                <div>
                  <h3 className="font-bold text-sm leading-none">BNCC AI Assistant</h3>
                  <span className="text-[10px] text-white/75 uppercase tracking-wider flex items-center gap-1 mt-1">
                    <ShieldCheck size={11} /> {engineLabel}
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsMinimized(!isMinimized)}
                  className="p-1 hover:bg-white/10 rounded transition-colors cursor-pointer"
                  aria-label="Minimize BNCC AI chat"
                >
                  {isMinimized ? <Maximize2 size={16} /> : <Minimize2 size={16} />}
                </button>
                <button
                  type="button"
                  onClick={() => setIsOpen(false)}
                  className="p-1 hover:bg-white/10 rounded transition-colors cursor-pointer"
                  aria-label="Close BNCC AI chat"
                >
                  <X size={18} />
                </button>
              </div>
            </div>

            {!isMinimized && (
              <>
                {/* Messages */}
                <div
                  ref={scrollRef}
                  className="flex-grow overflow-y-auto p-4 space-y-4 bg-sand/10"
                >
                  {messages.map((msg, i) => (
                    <div
                      key={i}
                      className={`flex ${msg.role === "user" ? "justify-end" : "justify-start"}`}
                    >
                      <div
                        className={`flex gap-2 max-w-[88%] ${
                          msg.role === "user" ? "flex-row-reverse" : "flex-row"
                        }`}
                      >
                        <div
                          className={`w-8 h-8 rounded-full flex-shrink-0 flex items-center justify-center ${
                            msg.role === "user" ? "bg-accent text-white" : "bg-primary text-white"
                          }`}
                        >
                          {msg.role === "user" ? <User size={16} /> : <Bot size={16} />}
                        </div>
                        <div
                          className={`p-3 rounded-2xl text-sm shadow-sm whitespace-pre-wrap ${
                            msg.role === "user"
                              ? "bg-accent text-white rounded-tr-none"
                              : "bg-white text-black border border-primary/10 rounded-tl-none"
                          }`}
                        >
                          <p>{msg.text}</p>
                          {msg.citations && msg.citations.length > 0 && (
                            <div className="mt-2 pt-2 border-t border-slate-100 space-y-1">
                              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                                Verified Sources ({msg.citations.length})
                              </p>
                              {msg.citations.slice(0, 2).map((c, idx) => (
                                <p key={idx} className="text-[11px] text-slate-600 truncate">
                                  · {c.source_title} ({c.verification_status})
                                </p>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                  {isLoading && (
                    <div className="flex justify-start">
                      <div className="flex gap-2 items-center bg-white p-3 rounded-2xl border border-primary/10 shadow-sm">
                        <Loader2 size={16} className="animate-spin text-primary" />
                        <span className="text-xs text-black/40 font-medium italic">
                          BNCC AI is checking verified records...
                        </span>
                      </div>
                    </div>
                  )}
                </div>

                {/* Input */}
                <div className="p-4 bg-white border-t border-primary/10">
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={input}
                      onChange={(e) => setInput(e.target.value)}
                      onKeyDown={(e) => e.key === "Enter" && void handleSend()}
                      placeholder="বাংলা বা ইংরেজিতে BNCC সম্পর্কে জিজ্ঞাসা করুন..."
                      className="flex-grow px-4 py-2 bg-sand/20 border border-primary/10 rounded-xl text-sm focus:outline-none focus:border-accent transition-colors"
                    />
                    <button
                      type="button"
                      onClick={() => void handleSend()}
                      disabled={!input.trim() || isLoading}
                      className="p-2 bg-primary text-white rounded-xl hover:bg-primary/90 transition-all disabled:opacity-50 disabled:cursor-not-allowed shadow-lg shadow-primary/20 cursor-pointer"
                    >
                      <Send size={18} />
                    </button>
                  </div>
                  <p className="text-[9px] text-center text-black/40 mt-2 uppercase tracking-widest font-bold">
                    BNCC AI — CBCC Platoon Intelligence
                  </p>
                </div>
              </>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      <motion.button
        whileHover={{ scale: 1.05 }}
        whileTap={{ scale: 0.95 }}
        onClick={() => {
          setIsOpen(true);
          setIsMinimized(false);
        }}
        className={`w-14 h-14 bg-primary text-white rounded-full flex items-center justify-center shadow-2xl transition-all cursor-pointer ${
          isOpen ? "opacity-0 pointer-events-none" : "opacity-100"
        }`}
        aria-label="Open BNCC AI Assistant"
      >
        <MessageSquare size={24} />
      </motion.button>
    </div>
  );
}
