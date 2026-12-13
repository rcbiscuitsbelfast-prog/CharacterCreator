import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

import {
  DEFAULT_STATE,
  withEquipped,
  withFace,
  withMorph,
  withMorphs,
  type CharacterMorphs,
  type CharacterState,
  type MorphKey,
} from "~/lib/creator/state";
import {
  AGE_PRESETS,
  BUILD_PRESETS,
  GENDER_PRESETS,
  HEIGHT_PRESETS,
  MUSCLE_PRESETS,
  SKIN_PRESETS,
  SKIN_TRACK,
  isPresetActive,
  type Preset,
} from "~/lib/creator/presets";
import { labelOf, type ClothingItem, type HairStyle } from "~/lib/creator/manifest";
import type { OutfitAlign } from "~/lib/creator/outfitBake";
import type { CharacterViewer, ViewMode } from "~/lib/creator/viewer";

export const Route = createFileRoute("/")({
  head: () => ({ meta: [{ title: "Gritface — Character Creator" }] }),
  component: Home,
});

type TabId = "body" | "face" | "outfit" | "export";

/** The Face tab's own little state machine. */
type FacePhase = "idle" | "loading" | "detecting" | "ready" | "no-face" | "error";

const TABS: { id: TabId; label: string; view: ViewMode; icon: ReactNode }[] = [
  {
    id: "body",
    label: "Body & Hair",
    view: "full",
    icon: (
      <path d="M12 3.5a3.2 3.2 0 1 1 0 6.4 3.2 3.2 0 0 1 0-6.4Zm-1.4 8h2.8l1.3 3.1 2 1.1-.9 1.9-2.3-1.2V21h-1.4v-3.6h-.2V21H9.5v-6.6L7.2 15.6 6.3 13.7l2-1.1L9.6 11.5Z" />
    ),
  },
  {
    id: "face",
    label: "Face",
    view: "head",
    icon: (
      <path d="M12 3.6c4.6 0 8 3.3 8 8.2 0 4.9-3.4 8.6-8 8.6s-8-3.7-8-8.6c0-4.9 3.4-8.2 8-8.2Zm-2.9 7.1a1.1 1.1 0 1 0 0 2.2 1.1 1.1 0 0 0 0-2.2Zm5.8 0a1.1 1.1 0 1 0 0 2.2 1.1 1.1 0 0 0 0-2.2Zm-5.2 4.6a4.1 4.1 0 0 0 4.6 0l.7 1.1a5.5 5.5 0 0 1-6 0l.7-1.1Z" />
    ),
  },
  {
    id: "outfit",
    label: "Outfit",
    view: "full",
    icon: <path d="M9.2 3.5h5.6l4.7 2.6-1.7 3.4-1.9-.9V21H7.1V8.6l-1.9.9-1.7-3.4 4.7-2.6Z" />,
  },
  {
    id: "export",
    label: "Export",
    view: "full",
    icon: <path d="M11 3.5h2v8.2l2.9-2.9 1.4 1.4-5.3 5.3-5.3-5.3 1.4-1.4 2.9 2.9V3.5ZM5 18.2h14v2.3H5v-2.3Z" />,
  },
];

/** The fine slider that sits under an option row, if that axis has one. */
interface SectionSlider {
  key: MorphKey;
  low: string;
  high: string;
  track?: string;
}

/** One labelled sub-section of the Body & Hair tab: chips, then its slider. */
interface BodySection {
  id: string;
  title: string;
  presets: Preset[];
  slider?: SectionSlider;
  /** Swatch chips (skin tone) rather than text chips. */
  swatches?: boolean;
}

/** The three wardrobe slots the Outfit tab dresses, and the manifest slot each reads. */
const OUTFIT_SLOTS: { key: "top" | "bottom" | "feet"; label: string; manifestSlot: string }[] = [
  { key: "top", label: "Tops", manifestSlot: "top" },
  { key: "bottom", label: "Bottoms", manifestSlot: "bottom" },
  { key: "feet", label: "Feet", manifestSlot: "shoes" },
];

const ALIGN_DEFAULT: OutfitAlign = { x: 0, y: 0, scale: 1 };

/**
 * The Body & Hair tab, grouped by axis instead of by preset family: who the
 * figure is (gender, age), then how it is built (weight, height, muscle), then
 * tone. Each group owns one axis, so its chips are exclusive and its slider
 * stays in the same card — the chips are shortcuts, never a replacement.
 */
const BODY_SECTIONS: BodySection[] = [
  { id: "gender", title: "Gender", presets: GENDER_PRESETS },
  {
    id: "age",
    title: "Age",
    presets: AGE_PRESETS,
    slider: { key: "age", low: "Child", high: "Old" },
  },
  {
    id: "build",
    title: "Build",
    presets: BUILD_PRESETS,
    slider: { key: "weight", low: "Lean", high: "Very fat" },
  },
  {
    id: "height",
    title: "Height",
    presets: HEIGHT_PRESETS,
    slider: { key: "height", low: "Short", high: "Tall" },
  },
  {
    id: "muscle",
    title: "Muscle",
    presets: MUSCLE_PRESETS,
    slider: { key: "muscle", low: "Lean", high: "Buff" },
  },
  {
    id: "skin",
    title: "Skin tone",
    presets: SKIN_PRESETS,
    swatches: true,
    slider: { key: "skin_tone", low: "Fair", high: "Deep", track: SKIN_TRACK },
  },
];


function Home() {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<CharacterViewer | null>(null);
  const stateRef = useRef<CharacterState>(DEFAULT_STATE);
  const fileRef = useRef<HTMLInputElement>(null);

  const [character, setCharacter] = useState<CharacterState>(DEFAULT_STATE);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState("");
  const [tab, setTab] = useState<TabId>("body");
  const [hairs, setHairs] = useState<HairStyle[]>([]);
  const [photo, setPhoto] = useState<{ dataUrl: string; width: number; height: number } | null>(null);
  const [facePhase, setFacePhase] = useState<FacePhase>("idle");
  const [faceError, setFaceError] = useState("");
  const [exportPhase, setExportPhase] = useState<"idle" | "working" | "done" | "error">("idle");
  const [exportMessage, setExportMessage] = useState("");

  // Outfit tab: the wardrobe, the slot on show, and one photo per garment.
  const [clothing, setClothing] = useState<ClothingItem[]>([]);
  const [outfitSlot, setOutfitSlot] = useState<"top" | "bottom" | "feet">("top");
  const [outfitPhotos, setOutfitPhotos] = useState<Record<string, { dataUrl: string; align: OutfitAlign }>>(
    {},
  );
  const [outfitBusy, setOutfitBusy] = useState<string | null>(null);
  const [outfitError, setOutfitError] = useState("");
  const outfitFileRef = useRef<HTMLInputElement>(null);
  const pendingOutfit = useRef<{ slot: "top" | "bottom" | "feet"; item: string } | null>(null);
  /** The garment the picker would photograph right now, if no button started it. */
  const outfitTargetRef = useRef<{ slot: "top" | "bottom" | "feet"; item: string } | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    let disposed = false;
    let viewer: CharacterViewer | null = null;

    (async () => {
      const { CharacterViewer } = await import("~/lib/creator/viewer");
      if (disposed) return;

      viewer = new CharacterViewer(host, {
        onStatus: (next, detail) => {
          if (disposed) return;
          setStatus(next);
          if (detail) setError(detail);
        },
        onHairStyles: (styles) => {
          if (disposed) return;
          setHairs(styles);
        },
        onClothingItems: (items) => {
          if (disposed) return;
          setClothing(items);
        },
      });
      viewerRef.current = viewer;
      await viewer.start(stateRef.current);
    })();

    return () => {
      disposed = true;
      viewer?.dispose();
      viewerRef.current = null;
    };
  }, []);

  const commit = useCallback((next: CharacterState) => {
    stateRef.current = next;
    setCharacter(next);
    viewerRef.current?.setState(next);
  }, []);

  const onMorph = useCallback(
    (key: MorphKey, value: number) => {
      commit(withMorph(stateRef.current, key, value));
      viewerRef.current?.setView("full");
    },
    [commit],
  );

  const onPreset = useCallback(
    (preset: Preset) => {
      commit(withMorphs(stateRef.current, preset.morphs));
      viewerRef.current?.setView("full");
    },
    [commit],
  );

  const onHair = useCallback(
    (id: string) => {
      commit(withEquipped(stateRef.current, "hair", id));
      viewerRef.current?.setView("head");
    },
    [commit],
  );

  // ------------------------------------------------------------------ outfit

  const onGarment = useCallback(
    (slot: "top" | "bottom" | "feet", id: string | null) => {
      commit(withEquipped(stateRef.current, slot, id));
      viewerRef.current?.setView("full");
    },
    [commit],
  );

  const onPickOutfitPhoto = useCallback((slot: "top" | "bottom" | "feet", item: string) => {
    pendingOutfit.current = { slot, item };
    setOutfitError("");
    outfitFileRef.current?.click();
  }, []);

  const onOutfitFileChosen = useCallback(async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // Reset so choosing the same photo twice still fires a change.
    event.target.value = "";
    const pending = pendingOutfit.current ?? outfitTargetRef.current;
    pendingOutfit.current = null;
    if (!file || !pending) return;

    setOutfitError("");
    setOutfitBusy(pending.item);
    try {
      const { preparePhoto } = await import("~/lib/creator/faceDetect");
      const prepared = await preparePhoto(file);
      const align = ALIGN_DEFAULT;
      viewerRef.current?.setOutfitPhoto(pending.item, prepared.canvas, align);
      setOutfitPhotos((prev) => ({ ...prev, [pending.item]: { dataUrl: prepared.dataUrl, align } }));
    } catch (cause) {
      setOutfitError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setOutfitBusy(null);
    }
  }, []);

  const onAlign = useCallback(
    (item: string, patch: Partial<OutfitAlign>) => {
      const entry = outfitPhotos[item];
      if (!entry) return;
      const align = { ...entry.align, ...patch };
      const canvas = viewerRef.current?.getOutfitPhoto(item)?.canvas;
      if (canvas) viewerRef.current?.setOutfitPhoto(item, canvas, align);
      setOutfitPhotos((prev) => ({ ...prev, [item]: { ...prev[item], align } }));
    },
    [outfitPhotos],
  );

  const onRemoveOutfitPhoto = useCallback((item: string) => {
    viewerRef.current?.setOutfitPhoto(item, null);
    setOutfitPhotos((prev) => {
      const next = { ...prev };
      delete next[item];
      return next;
    });
  }, []);

  const onTab = useCallback((next: TabId) => {
    setTab(next);
    const target = TABS.find((t) => t.id === next);
    if (target) viewerRef.current?.setView(target.view);
  }, []);

  // Warm the face model up as soon as the Face tab opens, so the wait after
  // tapping the button is the detection, not the download.
  useEffect(() => {
    if (tab !== "face") return;
    let cancelled = false;
    import("~/lib/creator/faceDetect").then(({ loadLandmarker }) => {
      if (!cancelled) loadLandmarker().catch(() => {});
    });
    return () => {
      cancelled = true;
    };
  }, [tab]);

  const onPickFace = useCallback(() => {
    fileRef.current?.click();
  }, []);

  const onFileChosen = useCallback(
    async (event: React.ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      // Reset so choosing the same photo twice still fires a change.
      event.target.value = "";
      if (!file) return;

      setFaceError("");
      setFacePhase("loading");
      try {
        const { preparePhoto, loadLandmarker, readFace } = await import("~/lib/creator/faceDetect");

        // Offscreen canvas downscale: the long edge is capped at 1024px.
        const prepared = await preparePhoto(file);
        setPhoto({ dataUrl: prepared.dataUrl, width: prepared.width, height: prepared.height });
        // The baker keeps the pixels, not the file: the face texture is
        // re-projected from this canvas whenever the head or the tone changes.
        viewerRef.current?.setProjectionSource(prepared.canvas);

        await loadLandmarker();
        setFacePhase("detecting");
        const measurement = await readFace(prepared);

        if (!measurement) {
          setFacePhase("no-face");
          return;
        }

        commit(
          withFace(stateRef.current, {
            metrics: {
              jaw: measurement.jaw,
              cheek: measurement.cheek,
              eyeSpacing: measurement.eyeSpacing,
              noseBridge: measurement.noseBridge,
            },
            box: measurement.box,
          }),
        );
        setFacePhase("ready");
        viewerRef.current?.setView("head");
      } catch (cause) {
        setFaceError(cause instanceof Error ? cause.message : String(cause));
        setFacePhase("error");
      }
    },
    [commit],
  );

  const onResetFace = useCallback(() => {
    commit(withFace(stateRef.current, null));
    viewerRef.current?.setProjectionSource(null);
    setPhoto(null);
    setFaceError("");
    setFacePhase("idle");
    setExportPhase("idle");
  }, [commit]);

  const onExport = useCallback(async () => {
    const viewer = viewerRef.current;
    if (!viewer || exportPhase === "working") return;

    setExportPhase("working");
    setExportMessage("");
    try {
      const bytes = await viewer.exportGLB();
      const blob = new Blob([bytes], { type: "model/gltf-binary" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "gta_character.glb";
      document.body.appendChild(link);
      link.click();
      link.remove();
      // The browser keeps reading the blob for a moment after the click.
      setTimeout(() => URL.revokeObjectURL(url), 15000);
      setExportPhase("done");
    } catch (cause) {
      setExportMessage(cause instanceof Error ? cause.message : String(cause));
      setExportPhase("error");
    }
  }, [exportPhase]);

  const outfitLabel =
    [
      character.equipped.underwear,
      character.equipped.top,
      character.equipped.bottom,
      character.equipped.feet,
    ]
      .filter(Boolean)
      .join(" · ") || "None";

  // What the Outfit tab is showing: the slot on screen, its staged garments, the
  // one being worn, and the photo (if any) projected onto it.
  const outfitDef = OUTFIT_SLOTS.find((s) => s.key === outfitSlot) ?? OUTFIT_SLOTS[0];
  const outfitOptions = clothing.filter((item) => item.slot === outfitDef.manifestSlot);
  const outfitSelected =
    outfitOptions.find((item) => item.id === character.equipped[outfitDef.key]) ?? null;
  const outfitPhoto = outfitSelected ? outfitPhotos[outfitSelected.id] : undefined;
  // Kept in a ref so the file picker always knows what it is photographing,
  // even when the OS hands the file back without the button being tapped again.
  outfitTargetRef.current = outfitSelected
    ? { slot: outfitDef.key, item: outfitSelected.id }
    : null;

  return (
    <main className="flex h-dvh w-full flex-col overflow-hidden overscroll-none bg-[#0b0d10] text-neutral-100 select-none">
      {/* 3D viewport — top 58% */}
      <div className="relative h-[58dvh] w-full shrink-0 overflow-hidden">
        <div ref={hostRef} className="absolute inset-0" />

        <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between px-4 pt-[max(0.75rem,env(safe-area-inset-top))]">
          <span className="text-[0.65rem] font-semibold tracking-[0.28em] text-white/45">GRITFACE</span>
          <span className="rounded-full bg-white/5 px-2.5 py-1 text-[0.6rem] font-medium tracking-wide text-white/40 ring-1 ring-white/10">
            {character.equipped.hair ?? "No hair"}
          </span>
        </div>

        {status === "loading" && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div className="flex items-center gap-2.5 rounded-full bg-black/50 px-4 py-2 text-xs text-white/70 backdrop-blur-sm">
              <span className="h-3 w-3 animate-spin rounded-full border-2 border-white/25 border-t-white/80" />
              Loading character…
            </div>
          </div>
        )}
        {status === "error" && (
          <div className="absolute inset-0 flex items-center justify-center px-6">
            <p className="rounded-xl bg-red-950/60 px-4 py-3 text-center text-xs text-red-200 ring-1 ring-red-500/30">
              Could not load the character. {error}
            </p>
          </div>
        )}

        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-[#0b0d10] to-transparent" />
      </div>

      {/* 4-tab drawer */}
      <section className="relative z-10 flex min-h-0 flex-1 flex-col rounded-t-3xl border-t border-white/10 bg-[#11141a] shadow-[0_-18px_40px_rgba(0,0,0,0.55)]">
        <div className="flex justify-center pt-2">
          <span className="h-1 w-9 rounded-full bg-white/15" />
        </div>

        <nav aria-label="Creator steps" className="grid grid-cols-4 gap-1 px-2 pt-2">
          {TABS.map((t) => {
            const isActive = t.id === tab;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => onTab(t.id)}
                aria-current={isActive ? "step" : undefined}
                className={`flex min-h-[62px] flex-col items-center justify-center gap-1.5 rounded-2xl px-1 py-2 text-[0.68rem] font-medium transition-colors ${
                  isActive ? "bg-white/10 text-white ring-1 ring-white/15" : "text-white/45 active:bg-white/5"
                }`}
              >
                <svg
                  viewBox="0 0 24 24"
                  aria-hidden
                  className={`h-6 w-6 ${isActive ? "fill-[#f0a35e]" : "fill-white/40"}`}
                >
                  {t.icon}
                </svg>
                <span className="leading-tight">{t.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          {tab === "body" && (
            <div className="space-y-4">
              {BODY_SECTIONS.map((section) => (
                <MorphSection
                  key={section.id}
                  section={section}
                  morphs={character.morphs}
                  onPick={onPreset}
                  onMorph={onMorph}
                />
              ))}

              <div>
                <h2 className="px-1 text-[0.8rem] font-semibold tracking-wide text-white/85">Hairstyle</h2>
                <div className="mt-2 grid grid-cols-4 gap-2">
                  {hairs.map((hair) => {
                    const selected = character.equipped.hair === hair.id;
                    return (
                      <button
                        key={hair.id}
                        type="button"
                        onClick={() => onHair(hair.id)}
                        aria-pressed={selected}
                        className={`flex min-h-[72px] flex-col items-center justify-center gap-1 rounded-2xl px-1 text-[0.68rem] font-medium transition-colors ${
                          selected
                            ? "bg-[#f0a35e]/20 text-white ring-2 ring-[#f0a35e]"
                            : "bg-white/5 text-white/55 ring-1 ring-white/10 active:bg-white/10"
                        }`}
                      >
                        <svg viewBox="0 0 24 24" aria-hidden className={`h-6 w-6 ${selected ? "fill-[#f0a35e]" : "fill-white/35"}`}>
                          <path d="M12 2.8c4.3 0 6.6 2.7 6.6 6.6 0 2.4.4 3.9.9 5.1.4.9-.2 1.6-1.1 1.4l-1.5-.4c-.5-.1-.8.1-.8.6V19a1.2 1.2 0 0 1-1.2 1.2h-1.1V22h-1.7v-1.8H10v1.8H8.3v-1.8H7.2A1.2 1.2 0 0 1 6 19v-2.9c0-.5-.3-.7-.8-.6l-1.5.4c-.9.2-1.5-.5-1.1-1.4.5-1.2.9-2.7.9-5.1 0-3.9 2.3-6.6 6.5-6.6Z" />
                        </svg>
                        <span className="leading-tight">{hair.label?.en ?? hair.id}</span>
                      </button>
                    );
                  })}
                </div>
                {hairs.length === 0 && status === "ready" && (
                  <p className="mt-2 px-1 text-[0.7rem] text-white/35">No hairstyles staged.</p>
                )}
              </div>

              <p className="px-1 text-[0.7rem] leading-relaxed text-white/30">
                Drag the character above to orbit — pinch to zoom.
              </p>
            </div>
          )}

          {tab === "face" && (
            <div className="space-y-4">
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                capture="user"
                onChange={onFileChosen}
                className="hidden"
                aria-label="Take or upload a selfie"
              />

              <div className="flex items-baseline justify-between">
                <h1 className="text-lg font-semibold tracking-tight text-white">Face</h1>
                {character.face && facePhase !== "ready" && (
                  <span className="rounded-full bg-[#f0a35e]/15 px-2.5 py-1 text-[0.6rem] font-semibold tracking-wider text-[#f0a35e] ring-1 ring-[#f0a35e]/30">
                    MATCHED
                  </span>
                )}
              </div>

              {photo ? (
                <div className="relative overflow-hidden rounded-3xl bg-black ring-1 ring-white/10">
                  <img
                    src={photo.dataUrl}
                    alt="The photo you picked"
                    className="h-[210px] w-full object-cover"
                  />
                  <FaceGuide matched={facePhase === "ready"} />

                  {(facePhase === "loading" || facePhase === "detecting") && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#0b0d10]/70 backdrop-blur-[2px]">
                      <span className="h-6 w-6 animate-spin rounded-full border-2 border-white/25 border-t-[#f0a35e]" />
                      <span className="text-xs font-medium text-white/80">
                        {facePhase === "loading" ? "Getting the face model ready…" : "Reading your face…"}
                      </span>
                    </div>
                  )}

                  {facePhase === "no-face" && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#0b0d10]/80 px-6 text-center">
                      <span className="text-2xl">🫥</span>
                      <p className="text-xs leading-relaxed text-white/70">
                        We couldn&apos;t find a face in that one. Try again with your whole face inside the
                        oval — straight on, eyes level, no heavy shadow.
                      </p>
                      <button
                        type="button"
                        onClick={onPickFace}
                        className="mt-1 rounded-full bg-[#f0a35e] px-4 py-2 text-xs font-semibold text-[#20160c] active:opacity-80"
                      >
                        Try another photo
                      </button>
                    </div>
                  )}

                  {facePhase === "error" && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#0b0d10]/85 px-6 text-center">
                      <p className="text-xs leading-relaxed text-red-200">
                        That photo couldn&apos;t be read. {faceError}
                      </p>
                      <button
                        type="button"
                        onClick={onPickFace}
                        className="mt-1 rounded-full bg-white/10 px-4 py-2 text-xs font-semibold text-white ring-1 ring-white/15 active:bg-white/15"
                      >
                        Choose another
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <button
                  type="button"
                  onClick={onPickFace}
                  className="flex w-full flex-col items-center gap-2.5 rounded-3xl border-2 border-dashed border-white/15 bg-white/[0.03] px-5 py-9 active:bg-white/[0.07]"
                >
                  <svg viewBox="0 0 24 24" aria-hidden className="h-9 w-9 fill-[#f0a35e]">
                    <path d="M9 3.5 7.6 5.4H5A2.3 2.3 0 0 0 2.7 7.7v9.2A2.3 2.3 0 0 0 5 19.2h14a2.3 2.3 0 0 0 2.3-2.3V7.7A2.3 2.3 0 0 0 19 5.4h-2.6L15 3.5H9Zm3 4.6a5 5 0 1 1 0 10 5 5 0 0 1 0-10Zm0 2a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z" />
                  </svg>
                  <span className="text-sm font-semibold text-white">Take selfie / upload face</span>
                  <span className="text-[0.7rem] leading-relaxed text-white/40">
                    Line your face up in the oval. The photo is measured here on your phone — it is
                    never uploaded.
                  </span>
                </button>
              )}

              {character.face && facePhase === "ready" && (
                <div className="rounded-2xl bg-[#f0a35e]/10 px-4 py-3 ring-1 ring-[#f0a35e]/25">
                  <p className="text-[0.72rem] font-semibold tracking-wide text-[#f0a35e]">
                    Head reshaped to your face
                  </p>
                  <div className="mt-2 grid grid-cols-4 gap-1.5 text-center">
                    {(
                      [
                        ["Jaw", character.face.metrics.jaw],
                        ["Cheeks", character.face.metrics.cheek],
                        ["Eyes", character.face.metrics.eyeSpacing],
                        ["Nose", character.face.metrics.noseBridge],
                      ] as const
                    ).map(([label, value]) => (
                      <div key={label} className="rounded-lg bg-black/25 px-1 py-1.5">
                        <div className="text-[0.8rem] font-semibold tabular-nums text-white">
                          {Math.round(value * 100)}
                        </div>
                        <div className="text-[0.55rem] uppercase tracking-wider text-white/35">{label}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {photo && (
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={onPickFace}
                    disabled={facePhase === "loading" || facePhase === "detecting"}
                    className="min-h-[48px] flex-1 rounded-2xl bg-white/8 px-4 text-[0.78rem] font-semibold text-white ring-1 ring-white/10 active:bg-white/15 disabled:opacity-40"
                  >
                    {facePhase === "ready" ? "Use another photo" : "Pick a photo"}
                  </button>
                  {character.face && (
                    <button
                      type="button"
                      onClick={onResetFace}
                      className="min-h-[48px] rounded-2xl bg-white/5 px-4 text-[0.78rem] font-semibold text-white/55 ring-1 ring-white/10 active:bg-white/10"
                    >
                      Reset
                    </button>
                  )}
                </div>
              )}

              <p className="px-1 text-[0.7rem] leading-relaxed text-white/30">
                Orbit the head above to check the fit — the neck seam stays welded to the torso.
              </p>
            </div>
          )}

          {tab === "outfit" && (
            <div className="space-y-3">
              <input
                ref={outfitFileRef}
                type="file"
                accept="image/*"
                capture="environment"
                onChange={onOutfitFileChosen}
                className="hidden"
                aria-label="Take or upload a photo of your garment"
              />

              <div className="flex items-baseline justify-between">
                <h1 className="text-lg font-semibold tracking-tight text-white">Outfit</h1>
                <span className="rounded-full bg-white/5 px-2.5 py-1 text-[0.6rem] font-semibold tracking-wider text-white/40 ring-1 ring-white/10">
                  BRIEFS ON
                </span>
              </div>

              <div
                role="tablist"
                aria-label="Garment slot"
                className="grid grid-cols-3 gap-1 rounded-2xl bg-black/40 p-1 ring-1 ring-white/10"
              >
                {OUTFIT_SLOTS.map((slot) => {
                  const active = slot.key === outfitSlot;
                  return (
                    <button
                      key={slot.key}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setOutfitSlot(slot.key)}
                      className={`min-h-[40px] rounded-xl text-[0.78rem] font-semibold transition-colors ${
                        active
                          ? "bg-white/10 text-white ring-1 ring-white/15"
                          : "text-white/45 active:bg-white/5"
                      }`}
                    >
                      {slot.label}
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => onGarment(outfitDef.key, null)}
                  aria-pressed={!outfitSelected}
                  className={`flex min-h-[58px] flex-col items-center justify-center gap-1 rounded-2xl px-1 text-[0.66rem] font-medium transition-colors ${
                    !outfitSelected
                      ? "bg-[#f0a35e]/20 text-white ring-2 ring-[#f0a35e]"
                      : "bg-white/5 text-white/55 ring-1 ring-white/10 active:bg-white/10"
                  }`}
                >
                  <svg viewBox="0 0 24 24" aria-hidden className={`h-5 w-5 ${!outfitSelected ? "fill-[#f0a35e]" : "fill-white/35"}`}>
                    <path d="M5.4 5.4 12 12l6.6-6.6 1.4 1.4L13.4 13.4 20 20l-1.4 1.4L12 14.8 5.4 21.4 4 20l6.6-6.6L4 6.8 5.4 5.4Z" />
                  </svg>
                  <span className="leading-tight">None</span>
                </button>

                {outfitOptions.map((item) => {
                  const selected = character.equipped[outfitDef.key] === item.id;
                  const hasPhoto = Boolean(outfitPhotos[item.id]);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => onGarment(outfitDef.key, item.id)}
                      aria-pressed={selected}
                      className={`relative flex min-h-[58px] flex-col items-center justify-center gap-1 rounded-2xl px-1 text-[0.66rem] font-medium transition-colors ${
                        selected
                          ? "bg-[#f0a35e]/20 text-white ring-2 ring-[#f0a35e]"
                          : "bg-white/5 text-white/55 ring-1 ring-white/10 active:bg-white/10"
                      }`}
                    >
                      <svg viewBox="0 0 24 24" aria-hidden className={`h-5 w-5 ${selected ? "fill-[#f0a35e]" : "fill-white/35"}`}>
                        <path d="M9.2 3.5h5.6l4.7 2.6-1.7 3.4-1.9-.9V21H7.1V8.6l-1.9.9-1.7-3.4 4.7-2.6Z" />
                      </svg>
                      <span className="leading-tight">{labelOf(item)}</span>
                      {hasPhoto && (
                        <span className="absolute top-1.5 right-1.5 h-1.5 w-1.5 rounded-full bg-[#f0a35e]" />
                      )}
                    </button>
                  );
                })}
              </div>

              {outfitOptions.length === 0 && status === "ready" && (
                <p className="px-1 text-[0.7rem] text-white/35">Nothing staged in this slot yet.</p>
              )}

              {outfitSelected ? (
                outfitSelected.projectable ? (
                  <div className="overflow-hidden rounded-2xl bg-white/[0.04] ring-1 ring-white/5">
                    {outfitPhoto ? (
                      <div className="flex items-center gap-2.5 p-2.5">
                        <img
                          src={outfitPhoto.dataUrl}
                          alt={`The photo on your ${labelOf(outfitSelected).toLowerCase()}`}
                          className="h-14 w-14 shrink-0 rounded-xl object-cover ring-1 ring-white/10"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[0.76rem] font-semibold text-white">
                            {labelOf(outfitSelected)} · your photo
                          </p>
                          <p className="mt-0.5 text-[0.63rem] leading-snug text-white/40">
                            Slide it into place below.
                          </p>
                        </div>
                        <div className="flex shrink-0 flex-col gap-1">
                          <button
                            type="button"
                            onClick={() => onPickOutfitPhoto(outfitDef.key, outfitSelected.id)}
                            className="rounded-lg bg-white/8 px-2.5 py-1.5 text-[0.62rem] font-semibold text-white/80 ring-1 ring-white/10 active:bg-white/15"
                          >
                            Retake
                          </button>
                          <button
                            type="button"
                            onClick={() => onRemoveOutfitPhoto(outfitSelected.id)}
                            className="rounded-lg bg-white/5 px-2.5 py-1.5 text-[0.62rem] font-semibold text-white/45 ring-1 ring-white/10 active:bg-white/10"
                          >
                            Clear
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onPickOutfitPhoto(outfitDef.key, outfitSelected.id)}
                        disabled={outfitBusy === outfitSelected.id}
                        className="flex w-full flex-col items-center gap-1.5 px-4 py-5 active:bg-white/[0.06] disabled:opacity-60"
                      >
                        {outfitBusy === outfitSelected.id ? (
                          <span className="h-6 w-6 animate-spin rounded-full border-2 border-white/25 border-t-[#f0a35e]" />
                        ) : (
                          <svg viewBox="0 0 24 24" aria-hidden className="h-7 w-7 fill-[#f0a35e]">
                            <path d="M9 3.5 7.6 5.4H5A2.3 2.3 0 0 0 2.7 7.7v9.2A2.3 2.3 0 0 0 5 19.2h14a2.3 2.3 0 0 0 2.3-2.3V7.7A2.3 2.3 0 0 0 19 5.4h-2.6L15 3.5H9Zm3 4.6a5 5 0 1 1 0 10 5 5 0 0 1 0-10Zm0 2a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z" />
                          </svg>
                        )}
                        <span className="text-[0.82rem] font-semibold text-white">
                          {outfitBusy === outfitSelected.id
                            ? "Reading the photo…"
                            : `Photograph your ${labelOf(outfitSelected).toLowerCase()}`}
                        </span>
                        <span className="px-2 text-center text-[0.63rem] leading-snug text-white/40">
                          Lay it flat and fill the frame. It is read here on your phone.
                        </span>
                      </button>
                    )}

                    {outfitPhoto && (
                      <div className="space-y-0.5 border-t border-white/5 px-3 pt-1 pb-1.5">
                        <AlignSlider
                          label="Left / right"
                          min={-0.5}
                          max={0.5}
                          step={0.01}
                          value={outfitPhoto.align.x}
                          format={(v) => `${Math.round(v * 200)}%`}
                          onChange={(v) => onAlign(outfitSelected.id, { x: v })}
                        />
                        <AlignSlider
                          label="Up / down"
                          min={-0.5}
                          max={0.5}
                          step={0.01}
                          value={outfitPhoto.align.y}
                          format={(v) => `${Math.round(v * 200)}%`}
                          onChange={(v) => onAlign(outfitSelected.id, { y: v })}
                        />
                        <AlignSlider
                          label="Size"
                          min={0.5}
                          max={2}
                          step={0.02}
                          value={outfitPhoto.align.scale}
                          format={(v) => `×${v.toFixed(2)}`}
                          onChange={(v) => onAlign(outfitSelected.id, { scale: v })}
                        />
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="rounded-2xl bg-white/[0.04] px-4 py-3 text-[0.72rem] leading-relaxed text-white/40 ring-1 ring-white/5">
                    {labelOf(outfitSelected)} ships with its own texture — no photo projection on this one.
                  </p>
                )
              ) : (
                <p className="rounded-2xl border-2 border-dashed border-white/10 px-4 py-5 text-center text-[0.72rem] leading-relaxed text-white/35">
                  Pick a garment above, then photograph your own to wear it. Briefs stay on under everything.
                </p>
              )}

              {outfitError && (
                <p className="rounded-2xl bg-red-950/50 px-4 py-2.5 text-[0.7rem] leading-relaxed text-red-200 ring-1 ring-red-500/25">
                  That photo could not be read. {outfitError}
                </p>
              )}
            </div>
          )}

          {tab === "export" && (
            <div className="space-y-4">
              <div className="flex items-baseline justify-between">
                <h1 className="text-lg font-semibold tracking-tight text-white">Export</h1>
                <span className="rounded-full bg-white/5 px-2.5 py-1 text-[0.6rem] font-semibold tracking-wider text-white/40 ring-1 ring-white/10">
                  GLB
                </span>
              </div>

              <p className="text-[0.8rem] leading-relaxed text-white/45">
                One file with everything you have built — rigged, textured and ready to import.
              </p>

              <button
                type="button"
                onClick={onExport}
                disabled={status !== "ready" || exportPhase === "working"}
                className="flex min-h-[56px] w-full items-center justify-center gap-2.5 rounded-2xl bg-[#f0a35e] px-5 text-[0.92rem] font-bold tracking-tight text-[#20160c] shadow-[0_8px_24px_rgba(240,163,94,0.22)] active:opacity-80 disabled:bg-white/10 disabled:text-white/40 disabled:shadow-none"
              >
                {exportPhase === "working" ? (
                  <>
                    <span className="h-4 w-4 animate-spin rounded-full border-2 border-[#20160c]/30 border-t-[#20160c]" />
                    Baking and packaging…
                  </>
                ) : (
                  <>
                    <svg viewBox="0 0 24 24" aria-hidden className="h-5 w-5 fill-current">
                      <path d="M11 3.5h2v8.2l2.9-2.9 1.4 1.4-5.3 5.3-5.3-5.3 1.4-1.4 2.9 2.9V3.5ZM5 18.2h14v2.3H5v-2.3Z" />
                    </svg>
                    Download gta_character.glb
                  </>
                )}
              </button>

              {exportPhase === "done" && (
                <div className="rounded-2xl bg-[#f0a35e]/10 px-4 py-3 ring-1 ring-[#f0a35e]/25">
                  <p className="text-[0.78rem] font-semibold text-[#f0a35e]">
                    Downloaded — import into Unity / Unreal / Godot
                  </p>
                  <p className="mt-1 text-[0.68rem] leading-relaxed text-white/45">
                    gta_character.glb is in your downloads, with the skeleton, the skin weights and
                    the baked face texture inside it.
                  </p>
                </div>
              )}

              {exportPhase === "error" && (
                <p className="rounded-2xl bg-red-950/50 px-4 py-3 text-[0.72rem] leading-relaxed text-red-200 ring-1 ring-red-500/25">
                  The file could not be built. {exportMessage}
                </p>
              )}

              <div className="rounded-2xl bg-white/[0.04] px-4 py-3 ring-1 ring-white/5">
                <dl className="space-y-2">
                  <ExportRow label="Body" value="Your build — height, weight, muscle, skin tone" />
                  <ExportRow
                    label="Face"
                    value={
                      character.face
                        ? "Shaped to your photo, with your skin baked in"
                        : "Base head — add a selfie on the Face tab"
                    }
                  />
                  <ExportRow label="Hair" value={character.equipped.hair ?? "None"} />
                  <ExportRow label="Outfit" value={outfitLabel} />
                  <ExportRow label="Rig" value="53-bone skeleton, skinned and weighted" />
                </dl>
              </div>

              <p className="px-1 text-[0.7rem] leading-relaxed text-white/30">
                Everything happens on your phone — the photo and the model never leave it.
              </p>
            </div>
          )}
        </div>
      </section>
    </main>
  );
}

/**
 * One alignment slider: the photo's X, Y or size on the garment. Drags re-project
 * the photo live, so the model above is the preview.
 */
function AlignSlider({
  label,
  min,
  max,
  step,
  value,
  format,
  onChange,
}: {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  format: (value: number) => string;
  onChange: (value: number) => void;
}) {
  const filled = ((value - min) / (max - min)) * 100;
  const style = {
    "--gf-track": `linear-gradient(to right, #f0a35e ${filled}%, rgba(255,255,255,0.12) ${filled}%)`,
  } as CSSProperties;

  return (
    <div>
      <div className="flex items-baseline justify-between">
        <span className="text-[0.7rem] font-medium tracking-wide text-white/65">{label}</span>
        <span className="text-[0.62rem] tabular-nums text-white/35">{format(value)}</span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={label}
        onChange={(event) => onChange(event.target.valueAsNumber)}
        className="gf-slider -mt-1"
        style={style}
      />
    </div>
  );
}

/**
 * One line of the export summary: what is going into the file, in plain words.
 */
function ExportRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="shrink-0 text-[0.6rem] uppercase tracking-wider text-white/30">{label}</dt>
      <dd className="text-right text-[0.74rem] leading-snug text-white/70">{value}</dd>
    </div>
  );
}

/**
 * One labelled sub-section of the Body & Hair tab: an exclusive row of chips for
 * its axis, then that axis's slider (if it has one) in the same card. Chips are
 * shortcuts — they scroll sideways on a 390px screen, and the slider underneath
 * is always reachable, so the fine control is never taken away.
 */
function MorphSection({
  section,
  morphs,
  onPick,
  onMorph,
}: {
  section: BodySection;
  morphs: CharacterMorphs;
  onPick: (preset: Preset) => void;
  onMorph: (key: MorphKey, value: number) => void;
}) {
  const slider = section.slider;
  const value = slider ? morphs[slider.key] : 0;
  const style = slider
    ? ({
        "--gf-track":
          slider.track ??
          `linear-gradient(to right, #f0a35e ${value * 100}%, rgba(255,255,255,0.12) ${value * 100}%)`,
      } as CSSProperties)
    : undefined;

  return (
    <div className="rounded-2xl bg-white/[0.04] px-4 pt-3 pb-2 ring-1 ring-white/5">
      <div className="flex items-baseline justify-between">
        <h2 className="text-[0.8rem] font-semibold tracking-wide text-white/85">{section.title}</h2>
        {slider && (
          <span className="text-[0.65rem] tabular-nums text-white/35">{Math.round(value * 100)}</span>
        )}
      </div>

      <div className="mt-2 -mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {section.presets.map((preset) => {
          const active = isPresetActive(preset, morphs);
          if (preset.swatch) {
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => onPick(preset)}
                aria-pressed={active}
                aria-label={preset.label}
                title={preset.label}
                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition-transform ${
                  active ? "ring-2 ring-[#f0a35e] ring-offset-2 ring-offset-[#161310]" : "ring-1 ring-white/15"
                }`}
              >
                <span
                  className="h-8 w-8 rounded-full"
                  style={{ backgroundColor: preset.swatch }}
                />
              </button>
            );
          }
          return (
            <button
              key={preset.id}
              type="button"
              onClick={() => onPick(preset)}
              aria-pressed={active}
              className={`min-h-[44px] shrink-0 rounded-full px-4 text-[0.8rem] font-semibold transition-colors ${
                active
                  ? "bg-[#f0a35e]/20 text-white ring-2 ring-[#f0a35e]"
                  : "bg-white/5 text-white/60 ring-1 ring-white/10 active:bg-white/10"
              }`}
            >
              {preset.label}
            </button>
          );
        })}
      </div>

      {slider && (
        <>
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={value}
            aria-label={section.title}
            onChange={(e) => onMorph(slider.key, e.target.valueAsNumber)}
            className="gf-slider -mt-1"
            style={style}
          />
          <div className="flex justify-between text-[0.6rem] uppercase tracking-wider text-white/25">
            <span>{slider.low}</span>
            <span>{slider.high}</span>
          </div>
        </>
      )}
    </div>
  );
}

/**
 * The alignment guide: an oval face target with the rest of the photo dimmed,
 * so the player can line their jaw and hairline up before shooting.
 */
function FaceGuide({ matched }: { matched: boolean }) {
  const stroke = matched ? "rgba(240,163,94,0.95)" : "rgba(255,255,255,0.7)";
  return (
    <svg
      viewBox="0 0 100 133"
      preserveAspectRatio="none"
      aria-hidden
      className="pointer-events-none absolute inset-0 h-full w-full"
    >
      <defs>
        <mask id="gf-face-oval">
          <rect x="0" y="0" width="100" height="133" fill="white" />
          <ellipse cx="50" cy="64" rx="29" ry="40" fill="black" />
        </mask>
      </defs>
      <rect
        x="0"
        y="0"
        width="100"
        height="133"
        fill="rgba(6,8,11,0.55)"
        mask="url(#gf-face-oval)"
      />
      <line
        x1="16"
        y1="54"
        x2="84"
        y2="54"
        stroke="rgba(255,255,255,0.28)"
        strokeWidth={1}
        strokeDasharray="3 5"
        vectorEffect="non-scaling-stroke"
      />
      <ellipse
        cx="50"
        cy="64"
        rx="29"
        ry="40"
        fill="rgba(240,163,94,0.10)"
        stroke={stroke}
        strokeWidth={1.5}
        strokeDasharray="5 4"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}
