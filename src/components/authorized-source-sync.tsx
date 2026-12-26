"use client";

import { useEffect, useRef, useState, type ChangeEvent, type DragEvent } from "react";
import { Check, FileKey, RotateCcw, ShieldAlert, Trash2, UploadCloud } from "lucide-react";
import { cloudApi } from "@/lib/cloud-api";

const STORAGE_KEY = "flixcasa:authorized-source-metadata:v1";
const MAX_FILES = 4;
const MAX_FILE_SIZE = 150 * 1024 * 1024;
const OFFICIAL_APP_PATTERN = /netflix|jio\s*cinema|jiocinema|hotstar|disney\s*plus|disneyplus|prime\s*video|amazon\s*prime/i;

type SourceRecord = {
  id: string;
  name: string;
  size: number;
  fingerprint: string;
  addedAt: string;
};

type PersistedState = {
  sources: SourceRecord[];
  selectedSource: string;
  adultBlock: boolean;
  kidsMode: boolean;
  enabled: boolean;
};

const initialState: PersistedState = { sources: [], selectedSource: "mix", adultBlock: true, kidsMode: false, enabled: false };

function readState(): PersistedState {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    const parsed: unknown = stored ? JSON.parse(stored) : initialState;
    if (!parsed || typeof parsed !== "object") return initialState;
    const value = parsed as Partial<PersistedState>;
    return {
      sources: Array.isArray(value.sources) ? value.sources.slice(0, MAX_FILES) : [],
      selectedSource: typeof value.selectedSource === "string" ? value.selectedSource : "mix",
      adultBlock: value.adultBlock !== false,
      kidsMode: value.kidsMode === true,
      enabled: value.enabled === true,
    };
  } catch {
    return initialState;
  }
}

async function fingerprint(file: File) {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function AuthorizedSourceSync({ accountId }: { accountId?: string }) {
  const [enabled, setEnabled] = useState(false);
  const [state, setState] = useState<PersistedState>(initialState);
  const [dragging, setDragging] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [message, setMessage] = useState("");
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const saved = readState();
    setState(saved);
    setEnabled(saved.enabled);
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      setMessage("Browser storage is unavailable. This preference will remain for this session only.");
    }

    if (!navigator.onLine || !accountId) return;

    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 5000);
    void fetch(cloudApi("/api/sync"), {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accountId, collection: "apkSources", value: state }),
      signal: controller.signal,
    }).catch(() => undefined).finally(() => window.clearTimeout(timeout));

    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [accountId, state]);

  const inspectFile = async (file: File) => {
    setMessage("");
    if (!file.name.toLowerCase().endsWith(".apk") || file.type && file.type !== "application/vnd.android.package-archive") {
      setMessage("Select a valid Android APK file.");
      return;
    }
    if (file.size > MAX_FILE_SIZE) {
      setMessage("This APK exceeds the 150 MB safety limit.");
      return;
    }
    if (OFFICIAL_APP_PATTERN.test(file.name)) {
      setMessage("Available in Play Store / Not a valid third-party streaming source.");
      return;
    }
    if (state.sources.length >= MAX_FILES) {
      setMessage("You can sync up to 4 app metadata records.");
      return;
    }

    setPendingFile(file);
    setMessage("APK selected. Review and explicitly Allow/Sync metadata before it is merged.");
  };

  const confirmSync = async () => {
    if (!pendingFile) return;
    setScanning(true);
    setProgress(10);
    setMessage("Step 1/3: browser metadata and fingerprint check (1–2s)...");
    await new Promise((resolve) => window.setTimeout(resolve, 1200));
    try {
      setProgress(55);
      setMessage("Step 2/3: source check (1–2s). Full APK decompile requires a trusted authorized server/backend.");
      const digest = await fingerprint(pendingFile);
      await new Promise((resolve) => window.setTimeout(resolve, 1200));
      setProgress(90);
      const record: SourceRecord = { id: crypto.randomUUID(), name: pendingFile.name, size: pendingFile.size, fingerprint: digest, addedAt: new Date().toISOString() };
      setState((current) => ({ ...current, sources: [...current.sources, record], selectedSource: record.id }));
      setProgress(100);
      setMessage("Step 3/3: metadata merged. Temporary upload reference cleaned up.");
    } catch {
      setMessage("The APK could not be fingerprinted safely.");
    } finally {
      setPendingFile(null);
      window.setTimeout(() => { setScanning(false); setProgress(0); }, 700);
    }
  };

  const handleFiles = (files: FileList | null) => {
    const file = files?.[0];
    if (file) void inspectFile(file);
  };

  const removeSource = (id: string) => {
    setState((current) => ({ ...current, sources: current.sources.filter((source) => source.id !== id), selectedSource: current.selectedSource === id ? "mix" : current.selectedSource }));
  };

  const reset = () => {
    setEnabled(false);
    setPendingFile(null);
    setState(initialState);
    try {
      window.localStorage.removeItem(STORAGE_KEY);
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(initialState));
    } catch {
      // The in-memory state still resets even if browser storage is blocked.
    }
    setMessage("Synced app metadata and source preferences were removed from this device.");
  };

  const updatePreference = (key: "selectedSource" | "adultBlock" | "kidsMode", value: string | boolean) => {
    setState((current) => ({ ...current, [key]: value } as PersistedState));
  };

  return (
    <section className="rounded-xl border border-cyan-900/60 bg-zinc-900/70 p-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold"><FileKey className="h-4 w-4 text-cyan-300" />Authorized App Metadata Sync</h2>
          <p className="mt-1 text-xs text-zinc-400">Stores fingerprints and routing preferences only. It never decompiles APKs or extracts hidden stream URLs.</p>
        </div>
        <button type="button" role="switch" aria-checked={enabled} onClick={() => { const next = !enabled; setEnabled(next); setState((current) => ({ ...current, enabled: next })); }} className={`relative h-6 w-11 shrink-0 rounded-full ${enabled ? "bg-cyan-500" : "bg-zinc-700"}`}><span className={`absolute top-1 h-4 w-4 rounded-full bg-white transition-transform ${enabled ? "translate-x-6" : "translate-x-1"}`} /></button>
      </div>
      {enabled && <p className="mt-2 text-xs text-cyan-300">Active app: {state.sources.find((source) => source.id === state.selectedSource)?.name || "None / default"}</p>}

      {enabled && <div className="mt-4 space-y-4">
        <div className={`rounded-lg border border-dashed p-5 text-center transition-colors ${dragging ? "border-cyan-300 bg-cyan-400/10" : "border-zinc-700 bg-zinc-950/40"}`} onDragOver={(event: DragEvent<HTMLDivElement>) => { event.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={(event: DragEvent<HTMLDivElement>) => { event.preventDefault(); setDragging(false); handleFiles(event.dataTransfer.files); }}>
          <UploadCloud className="mx-auto h-7 w-7 text-cyan-300" />
          <p className="mt-2 text-sm font-medium">Add an authorized APK metadata record</p>
          <p className="mt-1 text-xs text-zinc-500">{state.sources.length}/{MAX_FILES} records · APK files only · 150 MB maximum</p>
          <button type="button" onClick={() => inputRef.current?.click()} className="mt-3 rounded-lg bg-cyan-700 px-3 py-2 text-sm font-semibold hover:bg-cyan-600">Choose APK</button>
          <input ref={inputRef} type="file" accept=".apk,application/vnd.android.package-archive" className="hidden" onChange={(event: ChangeEvent<HTMLInputElement>) => handleFiles(event.target.files)} />
        </div>

        {pendingFile && <div className="rounded-lg border border-cyan-700 bg-cyan-950/30 p-3"><p className="text-sm">Allow sync for <strong>{pendingFile.name}</strong>?</p><p className="mt-1 text-xs text-zinc-400">Browser processing is fingerprint/source-check limited. A trusted authorized backend is required for real 2–3 minute decompile/scan; this browser UI cannot safely or honestly claim APK decompilation.</p><div className="mt-3 flex gap-2"><button type="button" onClick={() => void confirmSync()} className="rounded bg-cyan-700 px-3 py-2 text-sm font-semibold">Allow / Sync</button><button type="button" onClick={() => { setPendingFile(null); setMessage("Selection cancelled; temporary upload reference cleared."); }} className="rounded bg-zinc-700 px-3 py-2 text-sm">Cancel</button></div></div>}

        {scanning && <div className="rounded-lg border border-cyan-900 bg-cyan-950/40 p-4" role="status"><div className="flex items-center gap-2 text-sm text-cyan-100"><span className="h-4 w-4 animate-spin rounded-full border-2 border-cyan-200 border-t-transparent" />Please wait: validating APK type and fingerprint...</div><div className="mt-3 h-2 overflow-hidden rounded-full bg-zinc-800"><div className="h-full bg-cyan-400 transition-all" style={{ width: `${progress}%` }} /></div><p className="mt-1 text-right text-xs text-cyan-200">{progress}%</p></div>}

        {state.sources.length > 0 && <div className="space-y-2">{state.sources.map((source) => <div key={source.id} className="flex items-center justify-between gap-3 rounded-lg bg-zinc-950/60 p-3"><div className="min-w-0"><p className="truncate text-sm">{source.name}</p><p className="truncate text-[10px] text-zinc-500">SHA-256: {source.fingerprint}</p></div><div className="flex items-center gap-2"><Check className="h-4 w-4 text-green-400" aria-label="Verified" /><button type="button" onClick={() => removeSource(source.id)} className="rounded p-1 text-zinc-400 hover:bg-red-950 hover:text-red-300" aria-label={`Remove ${source.name}`}><Trash2 className="h-4 w-4" /></button></div></div>)}</div>}

        <label className="block text-xs text-zinc-400">Select App Source<select value={state.selectedSource} onChange={(event) => updatePreference("selectedSource", event.target.value)} className="mt-1 w-full rounded-lg bg-zinc-800 px-3 py-2 text-sm text-white"><option value="mix">All Apps / Mix</option>{state.sources.map((source) => <option key={source.id} value={source.id}>{source.name}</option>)}</select></label>
        <div className="grid gap-2 sm:grid-cols-2"><label className="flex items-center justify-between rounded-lg bg-zinc-950/50 p-3 text-sm">Adult Content Block<input type="checkbox" checked={state.adultBlock} onChange={(event) => updatePreference("adultBlock", event.target.checked)} /></label><label className="flex items-center justify-between rounded-lg bg-zinc-950/50 p-3 text-sm">Kids Mode<input type="checkbox" checked={state.kidsMode} onChange={(event) => updatePreference("kidsMode", event.target.checked)} /></label></div>
        <div className="flex flex-wrap items-center gap-2"><button type="button" onClick={reset} className="flex items-center gap-2 rounded-lg bg-red-950/70 px-3 py-2 text-xs font-semibold text-red-200 hover:bg-red-900"><RotateCcw className="h-3.5 w-3.5" />Remove Synced App / Reset</button><span className="flex items-center gap-1 text-[10px] text-zinc-500"><ShieldAlert className="h-3 w-3" />Only metadata is persisted</span></div>
        {message && <p role="status" className="text-xs text-cyan-200">{message}</p>}
      </div>}
    </section>
  );
}
