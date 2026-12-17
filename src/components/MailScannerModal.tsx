import { useRef, useState } from "react";
import { Camera, CheckCircle2, FileUp, ImagePlus, Layers, Loader2, Trash2, X } from "lucide-react";
import type { HouseholdMember } from "../types/home";
import { invokeHomeFunction, supabase } from "../lib/supabase";

interface QueuedFile {
  id: string;
  file: File;
  previewUrl: string | null;
}

export function MailScannerModal({
  open,
  userId,
  members,
  onClose,
  onGoToTriage,
  onScanSubmitted,
  onScanComplete,
}: {
  open: boolean;
  userId: string;
  members: HouseholdMember[];
  onClose: () => void;
  onGoToTriage: () => void;
  onScanSubmitted: () => void;
  onScanComplete: () => void;
}) {
  const [pages, setPages] = useState<QueuedFile[]>([]);
  const [memberId, setMemberId] = useState<string>("");
  const [uploading, setUploading] = useState(false);
  const [batchCount, setBatchCount] = useState(0);
  const [inFlight, setInFlight] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const cameraRef = useRef<HTMLInputElement>(null);
  const libraryRef = useRef<HTMLInputElement>(null);

  if (!open) return null;

  function addFiles(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    setError(null);
    const additions: QueuedFile[] = [];
    for (const file of Array.from(fileList)) {
      const isImg = file.type.startsWith("image/");
      additions.push({
        id: crypto.randomUUID(),
        file,
        previewUrl: isImg ? URL.createObjectURL(file) : null,
      });
    }
    setPages((prev) => [...prev, ...additions].slice(0, 8));
  }

  function removePage(id: string) {
    setPages((prev) => {
      const target = prev.find((p) => p.id === id);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((p) => p.id !== id);
    });
  }

  function clearCurrentPiece() {
    pages.forEach((p) => {
      if (p.previewUrl) URL.revokeObjectURL(p.previewUrl);
    });
    setPages([]);
  }

  async function submitPiece(keepOpenForNext: boolean) {
    if (pages.length === 0) return;
    setUploading(true);
    setError(null);
    setNotice(null);

    try {
      const ingestId = crypto.randomUUID();
      const uploadedPaths: string[] = [];

      for (let i = 0; i < pages.length; i++) {
        const f = pages[i].file;
        const ext = f.name.includes(".") ? f.name.split(".").pop()?.toLowerCase() || "jpg" : "jpg";
        const storagePath = `${userId}/${ingestId}/page-${i + 1}-${Date.now()}.${ext}`;
        const { error: upErr } = await supabase.storage
          .from("home-mgt-mail")
          .upload(storagePath, f, {
            contentType: f.type || "image/jpeg",
            upsert: false,
          });
        if (upErr) throw new Error(`Upload failed: ${upErr.message}`);
        uploadedPaths.push(storagePath);
      }

      const { error: insErr } = await supabase.from("ingest_items").insert({
        id: ingestId,
        user_id: userId,
        source_type: "physical_mail",
        status: "processing",
        title: `Scanning ${pages.length} page${pages.length > 1 ? "s" : ""}...`,
        assigned_member_id: memberId || null,
        file_paths: uploadedPaths,
      });

      if (insErr) throw new Error(`Database insert failed: ${insErr.message}`);

      clearCurrentPiece();
      setBatchCount((c) => c + 1);
      setInFlight((n) => n + 1);
      onScanSubmitted();

      // Trigger Gemini Vision extraction asynchronously so batch scanning stays instant
      invokeHomeFunction("home-mgt-scan-mail", { ingest_item_id: ingestId })
        .catch((err) => {
          console.error("Scan OCR error:", err);
        })
        .finally(() => {
          setInFlight((n) => Math.max(0, n - 1));
          onScanComplete();
        });

      if (keepOpenForNext) {
        setNotice("Uploaded! AI is reading it in the background — snap your next mail piece.");
      } else {
        onGoToTriage();
      }
    } catch (eObj) {
      setError(eObj instanceof Error ? eObj.message : "Failed to upload scan");
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/90 backdrop-blur-md flex flex-col sm:items-center sm:justify-center sm:p-4">
      <div className="w-full h-full sm:h-auto sm:max-h-[90vh] sm:max-w-lg bg-slate-900 sm:rounded-3xl border-slate-800 sm:border flex flex-col overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="px-4 py-3.5 border-b border-slate-800 flex items-center justify-between pt-safe">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-sky-500/20 border border-sky-400/40 flex items-center justify-center">
              <Camera className="w-5 h-5 text-sky-400" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-50 leading-tight">Batch Mail Scanner</h2>
              <p className="text-[11px] text-slate-400">Multi-page snap → Gemini OCR → Triage Inbox</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl bg-slate-800 text-slate-300 hover:text-white"
            aria-label="Close scanner"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Batch Status Strip */}
        {(batchCount > 0 || inFlight > 0) && (
          <div className="px-4 py-2 bg-sky-500/10 border-b border-sky-500/20 flex items-center justify-between text-xs">
            <span className="text-sky-300 font-medium flex items-center gap-1.5">
              {inFlight > 0 ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  AI reading {inFlight} mail piece{inFlight > 1 ? "s" : ""} in background...
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                  {batchCount} piece{batchCount > 1 ? "s" : ""} ready in Triage Inbox
                </>
              )}
            </span>
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {/* Hidden inputs */}
          <input
            ref={cameraRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(e) => {
              addFiles(e.target.files);
              e.target.value = "";
            }}
          />
          <input
            ref={libraryRef}
            type="file"
            accept="image/*,application/pdf"
            multiple
            className="hidden"
            onChange={(e) => {
              addFiles(e.target.files);
              e.target.value = "";
            }}
          />

          {/* Capture Actions */}
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => cameraRef.current?.click()}
              className="flex flex-col items-center justify-center gap-2 py-6 px-4 rounded-2xl bg-sky-500/15 hover:bg-sky-500/25 active:scale-[0.98] border-2 border-dashed border-sky-400/50 text-sky-200 transition"
            >
              <Camera className="w-8 h-8 text-sky-400" />
              <span className="text-sm font-bold">Take Photo</span>
              <span className="text-[11px] text-sky-300/75">iPhone Rear Camera</span>
            </button>

            <button
              type="button"
              onClick={() => libraryRef.current?.click()}
              className="flex flex-col items-center justify-center gap-2 py-6 px-4 rounded-2xl bg-slate-800/70 hover:bg-slate-800 active:scale-[0.98] border-2 border-dashed border-slate-600 text-slate-200 transition"
            >
              <ImagePlus className="w-8 h-8 text-teal-400" />
              <span className="text-sm font-bold">Photos / PDF</span>
              <span className="text-[11px] text-slate-400">Multi-page select</span>
            </button>
          </div>

          {/* Page Queue for current envelope */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5 text-sky-400" />
                Current Mail Piece ({pages.length}/8 pages)
              </span>
              {pages.length > 0 && (
                <button
                  type="button"
                  onClick={clearCurrentPiece}
                  className="text-xs text-rose-400 hover:text-rose-300"
                >
                  Clear pages
                </button>
              )}
            </div>

            {pages.length === 0 ? (
              <div className="rounded-2xl border border-slate-800 bg-slate-950/60 p-5 text-center text-xs text-slate-500">
                Snap page 1 (or select multiple pages/PDF) of a bill, notice, appointment card, or Rx paperwork.
              </div>
            ) : (
              <div className="grid grid-cols-3 gap-2.5">
                {pages.map((p, idx) => (
                  <div
                    key={p.id}
                    className="relative aspect-[3/4] rounded-xl overflow-hidden bg-slate-950 border border-slate-700 group"
                  >
                    {p.previewUrl ? (
                      <img src={p.previewUrl} alt={`Page ${idx + 1}`} className="w-full h-full object-cover" />
                    ) : (
                      <div className="w-full h-full flex flex-col items-center justify-center p-2 text-center">
                        <FileUp className="w-6 h-6 text-amber-400 mb-1" />
                        <span className="text-[10px] text-slate-300 line-clamp-2">{p.file.name}</span>
                      </div>
                    )}
                    <span className="absolute bottom-1.5 left-1.5 px-1.5 py-0.5 rounded bg-slate-950/80 text-[10px] font-bold text-slate-200">
                      P{idx + 1}
                    </span>
                    <button
                      type="button"
                      onClick={() => removePage(p.id)}
                      className="absolute top-1.5 right-1.5 p-1 rounded-lg bg-slate-950/85 text-rose-400 hover:text-rose-300"
                      aria-label="Remove page"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Optional Household Member Tag */}
          {members.length > 0 && (
            <div>
              <label className="block text-xs font-medium text-slate-400 mb-1.5">
                Optional: Pre-assign to household member (or let AI detect)
              </label>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setMemberId("")}
                  className={`px-3 py-1.5 rounded-full text-xs font-medium border transition ${
                    memberId === ""
                      ? "bg-sky-500/20 border-sky-400 text-sky-200"
                      : "bg-slate-800/70 border-slate-700 text-slate-400"
                  }`}
                >
                  Auto-detect
                </button>
                {members.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setMemberId(m.id)}
                    className={`px-3 py-1.5 rounded-full text-xs font-medium border transition ${
                      memberId === m.id
                        ? "border-white text-slate-950 font-bold"
                        : "bg-slate-800/70 border-slate-700 text-slate-300"
                    }`}
                    style={memberId === m.id ? { backgroundColor: m.color_hex } : undefined}
                  >
                    {m.name}
                  </button>
                ))}
              </div>
            </div>
          )}

          {notice && (
            <div className="rounded-xl bg-emerald-500/15 border border-emerald-500/35 px-3.5 py-2.5 text-xs text-emerald-200">
              {notice}
            </div>
          )}
          {error && (
            <div className="rounded-xl bg-rose-500/15 border border-rose-500/40 px-3.5 py-2.5 text-xs text-rose-200">
              {error}
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="p-4 border-t border-slate-800 bg-slate-900/95 grid grid-cols-2 gap-2.5 pb-safe">
          <button
            type="button"
            disabled={pages.length === 0 || uploading}
            onClick={() => submitPiece(true)}
            className="py-3.5 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-100 font-bold text-xs sm:text-sm transition disabled:opacity-40"
          >
            {uploading ? "Uploading..." : "Scan & Next Piece"}
          </button>
          <button
            type="button"
            disabled={pages.length === 0 || uploading}
            onClick={() => submitPiece(false)}
            className="py-3.5 px-3 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold text-xs sm:text-sm transition disabled:opacity-40"
          >
            {uploading ? "Uploading..." : "Scan & Go to Triage"}
          </button>
        </div>
      </div>
    </div>
  );
}
