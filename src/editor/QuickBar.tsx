import React from "react";
import { invoke } from "@tauri-apps/api/core";
import { EditorPreset } from "../compose/preset";
import type { PresentationMode } from "../compose/preset";
import {
  RatioIcon, BackgroundIcon, PaddingIcon, RadiusIcon,
  ShadowIcon, PresetIcon, ChevronIcon, CopyIcon, ExportIcon, SettingsIcon
} from "../components/icons";
import { composeCanvasDocumentToBlob, composeToBlob, composeDocumentToBytes } from "../compose/compose";
import { ScreenshotDocument } from "./useScreenshotDocuments";
import { composeUnframedPng, composeWithAnnotations } from "../compose/composeWithAnnotations";
import { flushEditingText } from "../annotate/TextInlineEditor";
import { useAnnotationStore, useHasAnnotations } from "../annotate/state/store";
import {
  buildExportFilename,
  formatBatchExportNotification,
  runFlatBatchExport,
  shouldPreferExactFilename,
} from "./batchExport";
import type { ToastOptions } from "./Toast";
import copySound from "../assets/sounds/copy.ogg";
import exportSound from "../assets/sounds/export.ogg";
import { clipboardWriteImage, exportSaveMedia, openSettingsWindow, quickAccessSetBusy } from "../ipc/index";
import { Settings } from "../ipc/types";
import {
  getValidatedStudioExportContext,
  type StudioExportSnapshot,
} from "../quick-access/useStudioScreenPreparation";
import { exportStudioPng } from "@studio-impl/export/exportStudio";
import { RatioControl } from "./controls/Ratio";
import { SliderControl } from "./controls/Slider";
import { ShadowControl } from "./controls/Shadow";
import { BackgroundControl } from "./controls/Background";
import { PresetsControl } from "./controls/Presets";
import { Tooltip } from "./Tooltip";
import { QuickBarModeToggle } from "../studio/ui/QuickBarModeToggle";
import { StudioQuickBar } from "../studio/ui/StudioQuickBar";
import { recordHistorySnapshot } from "./historyBridge";
import "../studio/ui/StudioQuickBar.css";
import type { AnnotateObject } from "../annotate/state/types";

interface Props {
  backgroundOff?: boolean;
  onBackgroundToggle?: () => void;
  preset: EditorPreset;
  setPreset: (p: EditorPreset | ((prev: EditorPreset) => EditorPreset)) => void;
  image: HTMLImageElement;
  isActionInFlight: boolean;
  setIsActionInFlight: (v: boolean) => void;
  showToast: (m: string, t?: "success" | "error", options?: ToastOptions) => void;
  activePop: string | null;
  onActivePopChange: (n: string | null) => void;
  settings: Settings | null;
  onRefreshSettings: () => void;
  onOpenPresetManager: () => void;
  documents: ScreenshotDocument[];
  activeDocument: ScreenshotDocument | null;
  onClearAllSession: () => void;
  onFlush: () => void;
  presentationMode: PresentationMode;
  studioDisabled?: boolean;
  onPresentationModeChange: (m: PresentationMode) => void;
  studioExportSnapshot?: StudioExportSnapshot | null;
  getStudioExportSnapshot?: () => StudioExportSnapshot | null;
}

const QUICK_ACCESS_SESSION_BUSY_TOKEN = "quick_access_session";

export function QuickBar({
  backgroundOff = false, onBackgroundToggle,
  preset, setPreset, image, isActionInFlight, setIsActionInFlight, showToast,
  activePop, onActivePopChange, settings, onRefreshSettings, onOpenPresetManager,
  documents, activeDocument, onClearAllSession, onFlush,
  presentationMode, studioDisabled = false, onPresentationModeChange,
  studioExportSnapshot, getStudioExportSnapshot,
}: Props) {
  const dockRef = React.useRef<HTMLDivElement>(null);
  const hasAnnotations = useHasAnnotations();
  const clearAll = useAnnotationStore(s => s.clearAll);
  const applyPresetAnnotations = React.useCallback((placedAnnotations?: AnnotateObject[]) => {
    if (!placedAnnotations) return;
    const store = useAnnotationStore.getState();
    recordHistorySnapshot();
    store.restoreSnapshot({
      activeTool: store.activeTool,
      objects: placedAnnotations.map((obj) => ({ ...obj })),
      selectedIds: [],
      editingTextId: null,
      toolbarCollapsed: store.toolbarCollapsed,
    });
  }, []);

  React.useEffect(() => {
    if (!activePop) return;

    const handleClickOutside = (e: PointerEvent) => {
      if (dockRef.current && !dockRef.current.contains(e.target as Node)) {
        onActivePopChange(null);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onActivePopChange(null);
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('pointerdown', handleClickOutside);

    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('pointerdown', handleClickOutside);
    };
  }, [activePop, onActivePopChange]);

  const hasAnyAnnotations = documents.some(d => d.annotation.objects.length > 0 || d.cropBounds !== null) || hasAnnotations;
  const toggle = (n: string) => onActivePopChange(activePop === n ? null : n);

  const objects = useAnnotationStore(s => s.objects);
  const getLatestObjects = (): AnnotateObject[] =>
    typeof useAnnotationStore.getState === "function"
      ? useAnnotationStore.getState().objects
      : objects;
  const setQuickAccessBusy = React.useCallback(async (busy: boolean) => {
    try {
      await quickAccessSetBusy(QUICK_ACCESS_SESSION_BUSY_TOKEN, busy);
    } catch (error) {
      console.error("Failed to sync quick access busy state", error);
    }
  }, []);

  const buildExportBaseName = buildExportFilename;

  const composeFlatActive = (
    doc: ScreenshotDocument | null,
    latestObjects: AnnotateObject[],
    format = "image/png",
  ) => {
    if (backgroundOff) {
      if (!doc) throw new Error("No active capture to compose.");
      return composeUnframedPng(doc, preset, latestObjects);
    }
    const canvas = doc?.canvas;
    const requiresCanvas = canvas &&
      (canvas.images.length > 1 || canvas.images.some((item) => item.sourceCrop !== null));
    if (latestObjects.length > 0) {
      return composeWithAnnotations(image, preset, latestObjects, format, 1.0, requiresCanvas ? canvas : undefined);
    }
    return requiresCanvas
      ? composeCanvasDocumentToBlob(canvas, preset, format, 1.0)
      : composeToBlob(image, preset, format, 1.0);
  };

  const resolveStudioSnapshot = (): StudioExportSnapshot | null =>
    getStudioExportSnapshot ? getStudioExportSnapshot() : (studioExportSnapshot ?? null);

  const acquireStudioExport = (
    latestObjects: AnnotateObject[],
    expectedRevisionKey?: string,
  ) => {
    const result = getValidatedStudioExportContext(
      resolveStudioSnapshot(),
      latestObjects,
      expectedRevisionKey,
    );
    if (!result.ok) {
      showToast(result.reason, "error");
      return null;
    }
    return result.context;
  };

  const isStudioPrepBlocked =
    presentationMode === "studio" &&
    (studioExportSnapshot?.preparation.status === "preparing" ||
      studioExportSnapshot?.preparation.status === "error" ||
      studioExportSnapshot?.preparation.status === "unavailable");

  const handleCopy = async () => {
    if (isActionInFlight) return;
    flushEditingText();
    const latestObjects = getLatestObjects();
    const lockedStudio = presentationMode === "studio"
      ? acquireStudioExport(latestObjects)
      : null;
    if (presentationMode === "studio" && !lockedStudio) {
      return;
    }
    setIsActionInFlight(true);
    await setQuickAccessBusy(true);
    try {
      let bytes: Uint8Array;
      if (presentationMode === 'studio') {
        const verifiedBeforeRender = acquireStudioExport(getLatestObjects(), lockedStudio!.revisionKey);
        if (!verifiedBeforeRender) return;
        bytes = await exportStudioPng(verifiedBeforeRender.handle, verifiedBeforeRender.ratio);
        const verifiedAfterRender = acquireStudioExport(getLatestObjects(), lockedStudio!.revisionKey);
        if (!verifiedAfterRender) return;
      } else {
        onFlush();
        bytes = await composeFlatActive(activeDocument, latestObjects);
      }
      await clipboardWriteImage(bytes);
      if (settings?.play_copy_sound) {
        new Audio(copySound).play().catch(() => {});
      }
      showToast("Copied", "success");
    } catch (err) {
      showToast("Failed to copy image", "error");
      console.error(err);
    } finally {
      setIsActionInFlight(false);
      await setQuickAccessBusy(false);
    }
  };

  const handleExport = async () => {
    if (isActionInFlight) return;
    let savedAny = true;
    if (!settings?.export_folder) {
      showToast("Please select a save folder in Settings first", "error");
      return;
    }
    flushEditingText();
    const latestObjects = getLatestObjects();
    const lockedStudio = presentationMode === "studio"
      ? acquireStudioExport(latestObjects)
      : null;
    if (presentationMode === "studio" && !lockedStudio) {
      return;
    }
    const targetStudioDoc = activeDocument;

    setIsActionInFlight(true);
    await setQuickAccessBusy(true);
    try {
      if (presentationMode === 'studio') {
        const verifiedBeforeRender = acquireStudioExport(getLatestObjects(), lockedStudio!.revisionKey);
        if (!verifiedBeforeRender) {
          savedAny = false;
          return;
        }
        const docsToExport = documents.filter((d) => d.isExportChecked);
        const batchRequested = docsToExport.some((doc) => doc.id !== targetStudioDoc?.id);
        if (batchRequested) {
          showToast("Batch export is not supported in Studio mode - exporting active capture.", "error");
        }
        const bytes = await exportStudioPng(verifiedBeforeRender.handle, verifiedBeforeRender.ratio);
        const verifiedAfterRender = acquireStudioExport(getLatestObjects(), lockedStudio!.revisionKey);
        if (!verifiedAfterRender) {
          savedAny = false;
          return;
        }
        const saved = await exportSaveMedia(
          bytes,
          settings.export_folder,
          buildExportBaseName(targetStudioDoc, 'png'),
          shouldPreferExactFilename(targetStudioDoc),
        );
        if (saved !== true) {
          throw new Error("Save failed");
        }
        showToast("Saved", "success");
      } else {
        const useJpeg = !backgroundOff && settings.export_format === "JPEG";
        const format = useJpeg ? "image/jpeg" : "image/png";
        const ext = useJpeg ? "jpg" : "png";
        const docsToExport = documents.filter(d => d.isExportChecked);

        if (docsToExport.length === 0 && activeDocument) {
          onFlush();
          const bytes = await composeFlatActive(activeDocument, latestObjects, format);
          const saved = await exportSaveMedia(
            bytes,
            settings.export_folder,
            buildExportBaseName(activeDocument, ext),
            shouldPreferExactFilename(activeDocument),
          );
          if (saved !== true) {
            throw new Error("Save failed");
          }
          showToast("Saved", "success");
        } else {
          onFlush();
          const result = await runFlatBatchExport({
            selectedDocs: docsToExport,
            allDocuments: documents,
            extension: ext,
            composeItem: async (doc) => {
              if (doc.id === activeDocument?.id) {
                return composeFlatActive(doc, latestObjects, format);
              }
              return backgroundOff
                ? composeUnframedPng(doc, doc.preset, doc.annotation.objects)
                : composeDocumentToBytes(doc, format, 1.0);
            },
            saveItem: (bytes, filename, preferExact) =>
              exportSaveMedia(bytes, settings.export_folder!, filename, preferExact),
          });
          const notification = formatBatchExportNotification(result);
          savedAny = notification.playSound;
          if (notification.subtitle || notification.durationMs) {
            showToast(notification.message, notification.type, {
              subtitle: notification.subtitle,
              durationMs: notification.durationMs,
            });
          } else {
            showToast(notification.message, notification.type);
          }
        }
      }

      if (savedAny && settings.play_save_sound) {
        new Audio(exportSound).play().catch(() => {});
      }
    } catch (err) {
      showToast("Failed to save image", "error");
      console.error(err);
    } finally {
      setIsActionInFlight(false);
      await setQuickAccessBusy(false);
    }
  };

  const handleOpenSettings = async () => {
    onActivePopChange(null);

    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }

    await new Promise<void>((resolve) => {
      window.requestAnimationFrame(() => resolve());
    });

    try {
      await openSettingsWindow();
    } catch (err) {
      console.error("Failed to open settings window", err);
      showToast("Failed to open settings", "error");
    }
  };

  const handleModeToggle = () => {
    flushEditingText();
    if (studioDisabled) {
      showToast("Studio mode is unavailable for multi-image layouts.", "error");
      return;
    }
    onPresentationModeChange(presentationMode === 'flat' ? 'studio' : 'flat');
  };

  const handlePin = async () => {
    if (isActionInFlight) return;
    flushEditingText();
    const latestObjects = getLatestObjects();
    const lockedStudio = presentationMode === "studio"
      ? acquireStudioExport(latestObjects)
      : null;
    if (presentationMode === "studio" && !lockedStudio) {
      return;
    }
    setIsActionInFlight(true);
    await setQuickAccessBusy(true);
    try {
      let bytes: Uint8Array;
      
      if (presentationMode === 'studio') {
        const verifiedBeforeRender = acquireStudioExport(getLatestObjects(), lockedStudio!.revisionKey);
        if (!verifiedBeforeRender) return;
        bytes = await exportStudioPng(verifiedBeforeRender.handle, verifiedBeforeRender.ratio);
        const verifiedAfterRender = acquireStudioExport(getLatestObjects(), lockedStudio!.revisionKey);
        if (!verifiedAfterRender) return;
      } else {
        onFlush();
        bytes = await composeFlatActive(activeDocument, latestObjects);
      }
      
      await invoke("pin_create", bytes);
      
      showToast("Pinned to screen", "success");
    } catch (err) {
      showToast("Failed to pin", "error");
      console.error(err);
    } finally {
      setIsActionInFlight(false);
      await setQuickAccessBusy(false);
    }
  };

  return (
    <div className="xs-dock" ref={dockRef}>
      {/* Ratio — always visible */}
      <div style={{ display: 'flex', gap: '8px' }}>
        <div style={{ position: "relative", display: 'flex', width: 'fit-content' }}>
          <Tooltip text="Aspect Ratio">
            <button
              className={`xs-btn xs-pill-btn xs-pill-btn-ratio ${activePop === 'ratio' ? 'active' : ''}`}
              onClick={() => toggle('ratio')}
              aria-label="Aspect Ratio"
            >
              <span className="xs-ratio-button-icon"><RatioIcon /></span> {preset.ratio} <ChevronIcon />
            </button>
          </Tooltip>
          {activePop === 'ratio' && (
            <div className="xs-pop">
              {hasAnyAnnotations ? (
                <div className="xs-ratio-warning">
                  <div className="xs-ratio-warning-title">Change aspect ratio?</div>
                  <div className="xs-ratio-warning-text">
                    Changing the aspect ratio requires removing all annotations.
                  </div>
                  <div className="xs-ratio-warning-actions">
                    <button
                      className="xs-btn xs-btn-ghost"
                      onClick={() => onActivePopChange(null)}
                    >
                      Cancel
                    </button>
                    <button
                      className="xs-btn xs-btn-danger"
                      onClick={() => {
                        clearAll();
                        onClearAllSession();
                      }}
                    >
                      Delete annotations
                    </button>
                  </div>
                </div>
              ) : (
                <RatioControl
                  value={preset.ratio}
                  onChange={(v) => {
                    setPreset(p => ({ ...p, ratio: v }));
                  }}
                />
              )}
            </div>
          )}
        </div>
      </div>

      <div className="xs-divider" />

      {/* Center section — switches between flat and studio controls */}
      <div className="xs-dock-center" data-mode={presentationMode}>
        <div
          className="xs-dock-group xs-dock-group--flat"
          inert={presentationMode === 'studio'}
          aria-hidden={presentationMode === 'studio'}
        >
          {onBackgroundToggle && (
            <Tooltip text="Toggle background for this session">
              <button
                type="button"
                className="xs-btn xs-icon-btn"
                aria-label="Background enabled"
                aria-pressed={!backgroundOff}
                disabled={isActionInFlight}
                onClick={onBackgroundToggle}
              >
                {backgroundOff ? "Off" : "On"}
              </button>
            </Tooltip>
          )}
          <div style={{ position: "relative", display: 'flex', width: 'fit-content' }}>
            <Tooltip text="Background">
              <button className={`xs-btn xs-icon-btn ${activePop === 'background' ? 'active' : ''}`} onClick={() => toggle('background')} aria-label="Background">
                <BackgroundIcon />
              </button>
            </Tooltip>
            {activePop === 'background' && (
              <div className="xs-pop background-pop">
                <BackgroundControl
                  preset={preset}
                  onChange={(updates) => setPreset(p => ({ ...p, ...updates }))}
                />
              </div>
            )}
          </div>

          <div style={{ position: 'relative', display: 'flex', width: 'fit-content' }}>
            <Tooltip text="Padding">
              <button className={`xs-btn xs-icon-btn ${activePop === 'padding' ? 'active' : ''}`} onClick={() => toggle('padding')} aria-label="Padding"><PaddingIcon /></button>
            </Tooltip>
            {activePop === 'padding' && <div className="xs-pop"><SliderControl label="Padding" min={0} max={96} value={preset.padding} onChange={v => setPreset(p => ({ ...p, padding: v }))} /></div>}
          </div>

          <div style={{ position: 'relative', display: 'flex', width: 'fit-content' }}>
            <Tooltip text="Radius & Border">
              <button className={`xs-btn xs-icon-btn ${activePop === 'radius' ? 'active' : ''}`} onClick={() => toggle('radius')} aria-label="Radius and Border"><RadiusIcon /></button>
            </Tooltip>
            {activePop === 'radius' && (
              <div className="xs-pop" style={{ minWidth: '240px' }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                  <SliderControl label="Radius" min={0} max={48} value={preset.radius} onChange={v => setPreset(p => ({ ...p, radius: v }))} />
                  <div className="xs-pop-divider" />
                  <SliderControl label="Border" min={0} max={12} value={preset.border_width} onChange={v => setPreset(p => ({ ...p, border_width: v }))} />
                  <div style={{ display: 'flex', gap: '8px', marginTop: '4px', padding: '4px 2px' }}>
                    {[
                      { label: 'Dark', color: 'rgba(10, 15, 30, 0.85)' },
                      { label: 'White', color: 'rgba(255, 255, 255, 0.95)' },
                      { label: 'Glass', color: 'rgba(186, 230, 253, 0.4)' }
                    ].map(c => (
                      <Tooltip key={c.color} text={c.label} position="top">
                        <button
                          className={`xs-color-swatch ${preset.border_color === c.color ? 'active' : ''}`}
                          style={{ background: c.color }}
                          onClick={() => setPreset(p => ({ ...p, border_color: c.color }))}
                          aria-label={`${c.label} border color`}
                        />
                      </Tooltip>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>

          <div style={{ position: 'relative', display: 'flex', width: 'fit-content' }}>
            <Tooltip text="Shadow">
              <button className={`xs-btn xs-icon-btn ${activePop === 'shadow' ? 'active' : ''}`} onClick={() => toggle('shadow')} aria-label="Shadow"><ShadowIcon /></button>
            </Tooltip>
            {activePop === 'shadow' && (
              <div className="xs-pop light">
                <ShadowControl
                  preset={preset}
                  onChange={(updates) => setPreset(p => ({ ...p, ...updates }))}
                />
              </div>
            )}
          </div>

          <div style={{ position: 'relative', display: 'flex', width: 'fit-content' }}>
            <Tooltip text="Presets">
              <button className={`xs-btn xs-icon-btn ${activePop === 'presets' ? 'active' : ''}`} onClick={() => toggle('presets')} aria-label="Presets"><PresetIcon /></button>
            </Tooltip>
            {activePop === 'presets' && (
              <div className="xs-pop">
                <PresetsControl
                  preset={preset}
                  settings={settings}
                  onApply={(p, placedAnnotations) => {
                    setPreset(p);
                    applyPresetAnnotations(placedAnnotations);
                    onActivePopChange(null);
                  }}
                  onRefresh={onRefreshSettings}
                  showToast={showToast}
                  onOpenManager={() => { onOpenPresetManager(); onActivePopChange(null); }}
                />
              </div>
            )}
          </div>
        </div>

        <div
          className="xs-dock-group xs-dock-group--studio"
          inert={presentationMode === 'flat'}
          aria-hidden={presentationMode === 'flat'}
        >
          <StudioQuickBar
            preset={preset}
            setPreset={setPreset}
            applyPresetAnnotations={applyPresetAnnotations}
            activePop={activePop}
            onActivePopChange={onActivePopChange}
            settings={settings}
            onRefreshSettings={onRefreshSettings}
            showToast={showToast}
            onOpenPresetManager={onOpenPresetManager}
          />
        </div>
      </div>

      <div className="xs-divider" />

      {/* Mode toggle */}
      <QuickBarModeToggle
        active={presentationMode === 'studio'}
        disabled={studioDisabled}
        onToggle={handleModeToggle}
      />

      <div className="xs-divider" />

      {/* Actions */}
      <div style={{ display: 'flex', gap: '12px' }}>
        <button className="xs-btn xs-action-secondary" onClick={handlePin} disabled={isActionInFlight || isStudioPrepBlocked}>Pin</button>
        <button className="xs-btn xs-action-primary" onClick={handleCopy} disabled={isActionInFlight || isStudioPrepBlocked}><CopyIcon /> Copy</button>
        <button className="xs-btn xs-action-secondary" onClick={handleExport} disabled={isActionInFlight || isStudioPrepBlocked}><ExportIcon /> Export</button>
        <div className="xs-divider" />
        <Tooltip text="Settings">
          <button
            className="xs-btn xs-icon-btn"
            onClick={() => void handleOpenSettings()}
            aria-label="Settings"
          >
            <SettingsIcon />
          </button>
        </Tooltip>
      </div>
    </div>
  );
}
