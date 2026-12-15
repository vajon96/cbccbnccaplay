import React, { useEffect, useRef } from "react";
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Bold,
  Calendar,
  FileSignature,
  Heading1,
  Heading2,
  Heading3,
  Highlighter,
  ImagePlus,
  Indent,
  Italic,
  List,
  ListOrdered,
  Minus,
  Outdent,
  Scissors,
  Strikethrough,
  Underline,
} from "lucide-react";
import { formatPadDate, toBengaliDigits } from "../../../lib/bengaliNumbers";
import { sanitizeNoticeHtml } from "../../../lib/noticeHtmlSanitizer";

interface RichTextEditorProps {
  valueHtml: string;
  onChangeHtml: (nextHtml: string) => void;
  memoNumber: string;
  noticeDate: string;
  signatorySummary: string;
}

export function RichTextEditor({
  valueHtml,
  onChangeHtml,
  memoNumber,
  noticeDate,
  signatorySummary,
}: RichTextEditorProps) {
  const editorRef = useRef<HTMLDivElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const lastCommittedRef = useRef<string>(valueHtml);

  useEffect(() => {
    const el = editorRef.current;
    if (!el) return;
    if (valueHtml !== lastCommittedRef.current && el.innerHTML !== valueHtml) {
      el.innerHTML = sanitizeNoticeHtml(valueHtml);
      lastCommittedRef.current = valueHtml;
    }
  }, [valueHtml]);

  useEffect(() => {
    const el = editorRef.current;
    if (el && !el.innerHTML && valueHtml) {
      el.innerHTML = sanitizeNoticeHtml(valueHtml);
      lastCommittedRef.current = valueHtml;
    }
  }, []);

  const syncOut = () => {
    const el = editorRef.current;
    if (!el) return;
    const cleaned = sanitizeNoticeHtml(el.innerHTML);
    lastCommittedRef.current = cleaned;
    onChangeHtml(cleaned);
  };

  const exec = (command: string, value?: string) => {
    editorRef.current?.focus();
    try {
      document.execCommand(command, false, value);
    } catch {
      // ignore unsupported browser command
    }
    syncOut();
  };

  const insertHtmlSnippet = (html: string) => {
    editorRef.current?.focus();
    try {
      document.execCommand("insertHTML", false, html);
    } catch {
      if (editorRef.current) {
        editorRef.current.innerHTML += html;
      }
    }
    syncOut();
  };

  const handleImagePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/")) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || "");
      if (dataUrl.startsWith("data:image/")) {
        insertHtmlSnippet(
          `<p style="text-align: center;"><img src="${dataUrl}" alt="Notice illustration" style="width: 240px;" /></p>`
        );
      }
    };
    reader.readAsDataURL(file);
  };

  const insertAutoBengaliSerialList = () => {
    const items = [1, 2, 3]
      .map((n) => `<p>${toBengaliDigits(String(n).padStart(2, "0"))}) নির্দেশনা লিখুন...</p>`)
      .join("");
    insertHtmlSnippet(items);
  };

  return (
    <div className="border border-white/15 rounded-xl bg-[#041428] overflow-hidden">
      {/* Toolbar */}
      <div className="p-2 bg-[#071D38] border-b border-white/10 flex flex-wrap items-center gap-1">
        <button
          type="button"
          onClick={() => exec("bold")}
          title="Bold"
          className="p-2 rounded-lg text-slate-200 hover:bg-white/10 cursor-pointer"
        >
          <Bold size={15} />
        </button>
        <button
          type="button"
          onClick={() => exec("italic")}
          title="Italic"
          className="p-2 rounded-lg text-slate-200 hover:bg-white/10 cursor-pointer"
        >
          <Italic size={15} />
        </button>
        <button
          type="button"
          onClick={() => exec("underline")}
          title="Underline"
          className="p-2 rounded-lg text-slate-200 hover:bg-white/10 cursor-pointer"
        >
          <Underline size={15} />
        </button>
        <button
          type="button"
          onClick={() => exec("strikeThrough")}
          title="Strikethrough"
          className="p-2 rounded-lg text-slate-200 hover:bg-white/10 cursor-pointer"
        >
          <Strikethrough size={15} />
        </button>

        <span className="h-5 w-px bg-white/10 mx-1" />

        <button
          type="button"
          onClick={() => exec("formatBlock", "<h1>")}
          title="Heading 1"
          className="p-2 rounded-lg text-slate-200 hover:bg-white/10 cursor-pointer"
        >
          <Heading1 size={15} />
        </button>
        <button
          type="button"
          onClick={() => exec("formatBlock", "<h2>")}
          title="Heading 2"
          className="p-2 rounded-lg text-slate-200 hover:bg-white/10 cursor-pointer"
        >
          <Heading2 size={15} />
        </button>
        <button
          type="button"
          onClick={() => exec("formatBlock", "<h3>")}
          title="Heading 3"
          className="p-2 rounded-lg text-slate-200 hover:bg-white/10 cursor-pointer"
        >
          <Heading3 size={15} />
        </button>
        <button
          type="button"
          onClick={() => exec("formatBlock", "<p>")}
          title="Normal Paragraph"
          className="px-2 py-1.5 rounded-lg text-[11px] font-bold text-slate-200 hover:bg-white/10 cursor-pointer"
        >
          P
        </button>

        <span className="h-5 w-px bg-white/10 mx-1" />

        <button
          type="button"
          onClick={() => exec("justifyLeft")}
          title="Align Left"
          className="p-2 rounded-lg text-slate-200 hover:bg-white/10 cursor-pointer"
        >
          <AlignLeft size={15} />
        </button>
        <button
          type="button"
          onClick={() => exec("justifyCenter")}
          title="Align Center"
          className="p-2 rounded-lg text-slate-200 hover:bg-white/10 cursor-pointer"
        >
          <AlignCenter size={15} />
        </button>
        <button
          type="button"
          onClick={() => exec("justifyRight")}
          title="Align Right"
          className="p-2 rounded-lg text-slate-200 hover:bg-white/10 cursor-pointer"
        >
          <AlignRight size={15} />
        </button>
        <button
          type="button"
          onClick={() => exec("justifyFull")}
          title="Justify"
          className="p-2 rounded-lg text-slate-200 hover:bg-white/10 cursor-pointer"
        >
          <AlignJustify size={15} />
        </button>

        <span className="h-5 w-px bg-white/10 mx-1" />

        <button
          type="button"
          onClick={() => exec("insertUnorderedList")}
          title="Bullet List"
          className="p-2 rounded-lg text-slate-200 hover:bg-white/10 cursor-pointer"
        >
          <List size={15} />
        </button>
        <button
          type="button"
          onClick={() => exec("insertOrderedList")}
          title="Numbered List"
          className="p-2 rounded-lg text-slate-200 hover:bg-white/10 cursor-pointer"
        >
          <ListOrdered size={15} />
        </button>
        <button
          type="button"
          onClick={() => exec("indent")}
          title="Increase Indent"
          className="p-2 rounded-lg text-slate-200 hover:bg-white/10 cursor-pointer"
        >
          <Indent size={15} />
        </button>
        <button
          type="button"
          onClick={() => exec("outdent")}
          title="Decrease Indent"
          className="p-2 rounded-lg text-slate-200 hover:bg-white/10 cursor-pointer"
        >
          <Outdent size={15} />
        </button>

        <span className="h-5 w-px bg-white/10 mx-1" />

        {/* Text Color */}
        <label
          title="Text Color"
          className="flex items-center gap-1 px-2 py-1 rounded-lg bg-white/5 hover:bg-white/10 cursor-pointer text-[11px] text-slate-200"
        >
          <span>A</span>
          <input
            type="color"
            defaultValue="#0f172a"
            onChange={(e) => exec("foreColor", e.target.value)}
            className="w-4 h-4 bg-transparent border-0 cursor-pointer"
          />
        </label>

        {/* Highlight */}
        <label
          title="Highlight Color"
          className="flex items-center gap-1 px-2 py-1 rounded-lg bg-white/5 hover:bg-white/10 cursor-pointer text-[11px] text-slate-200"
        >
          <Highlighter size={13} />
          <input
            type="color"
            defaultValue="#fef08a"
            onChange={(e) => exec("hiliteColor", e.target.value)}
            className="w-4 h-4 bg-transparent border-0 cursor-pointer"
          />
        </label>

        <span className="h-5 w-px bg-white/10 mx-1" />

        {/* Insert Helpers */}
        <button
          type="button"
          onClick={insertAutoBengaliSerialList}
          className="px-2 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-[11px] font-semibold text-slate-200 cursor-pointer whitespace-nowrap"
        >
          ০১, ০২ তালিকা
        </button>
        <button
          type="button"
          onClick={() =>
            insertHtmlSnippet(
              `<span>তারিখ: ${noticeDate || formatPadDate(new Date(), true)} | সূত্র: ${memoNumber}</span>`
            )
          }
          className="px-2 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-[11px] font-semibold text-slate-200 flex items-center gap-1 cursor-pointer whitespace-nowrap"
        >
          <Calendar size={12} />
          <span>Date & Memo</span>
        </button>
        <button
          type="button"
          onClick={() =>
            insertHtmlSnippet(
              `<p style="text-align: right; font-weight: 600;">${signatorySummary}</p>`
            )
          }
          className="px-2 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-[11px] font-semibold text-slate-200 flex items-center gap-1 cursor-pointer whitespace-nowrap"
        >
          <FileSignature size={12} />
          <span>Sign Block</span>
        </button>
        <button
          type="button"
          onClick={() => exec("insertHorizontalRule")}
          title="Divider Line"
          className="p-2 rounded-lg text-slate-200 hover:bg-white/10 cursor-pointer"
        >
          <Minus size={15} />
        </button>
        <button
          type="button"
          onClick={() =>
            insertHtmlSnippet(
              `<div data-page-break="true" class="notice-page-break" style="border-top: 2px dashed #94a3b8; margin: 10px 0; text-align: center; font-size: 11px; color: #64748b;">--- Page Break ---</div>`
            )
          }
          className="px-2 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-[11px] font-semibold text-amber-200 flex items-center gap-1 cursor-pointer whitespace-nowrap"
        >
          <Scissors size={12} />
          <span>Page Break</span>
        </button>
        <button
          type="button"
          onClick={() => imageInputRef.current?.click()}
          className="px-2 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-[11px] font-semibold text-slate-200 flex items-center gap-1 cursor-pointer whitespace-nowrap"
        >
          <ImagePlus size={12} />
          <span>Image</span>
        </button>
        <input
          ref={imageInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          onChange={handleImagePick}
          className="hidden"
        />
      </div>

      {/* Editable Surface */}
      <div
        ref={editorRef}
        contentEditable
        suppressContentEditableWarning
        onInput={syncOut}
        onBlur={syncOut}
        className="min-h-[260px] max-h-[420px] overflow-y-auto p-5 bg-white text-slate-900 focus:outline-none prose prose-sm max-w-none leading-relaxed"
        style={{ fontFamily: "'Hind Siliguri', 'Noto Sans Bengali', sans-serif" }}
      />
    </div>
  );
}
