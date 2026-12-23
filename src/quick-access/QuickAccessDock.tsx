import { EditorPreset } from "../compose/preset";
import type { PresentationMode } from "../compose/preset";
import { ScreenshotDocument } from "../editor/useScreenshotDocuments";
import { QuickBar } from "../editor/QuickBar";
import type { ToastOptions } from "../editor/Toast";
import { Settings } from "../ipc/types";
import type { StudioExportSnapshot } from "./useStudioScreenPreparation";

interface QuickAccessDockProps {
  backgroundOff: boolean;
  onBackgroundToggle: () => void;
  activeDoc: ScreenshotDocument | null;
  image: HTMLImageElement | null;
  documents: ScreenshotDocument[];
  preset: EditorPreset;
  settings: Settings | null;
  activePop: string | null;
  isActionInFlight: boolean;
  previewViewportCenterOffsetX: number;
  presentationMode: PresentationMode;
  onPresetChange: (preset: EditorPreset | ((prev: EditorPreset) => EditorPreset)) => void;
  onActionInFlightChange: (value: boolean) => void;
  onShowToast: (message: string, type?: "success" | "error", options?: ToastOptions) => void;
  onActivePopChange: (value: string | null) => void;
  onRefreshSettings: () => void;
  onOpenPresetManager: () => void;
  onClearAllSession: () => void;
  onFlush: () => void;
  onPresentationModeChange: (m: PresentationMode) => void;
  studioExportSnapshot: StudioExportSnapshot | null;
  getStudioExportSnapshot: () => StudioExportSnapshot | null;
}

export function QuickAccessDock({
  backgroundOff,
  onBackgroundToggle,
  activeDoc,
  image,
  documents,
  preset,
  settings,
  activePop,
  isActionInFlight,
  previewViewportCenterOffsetX,
  presentationMode,
  onPresetChange,
  onActionInFlightChange,
  onShowToast,
  onActivePopChange,
  onRefreshSettings,
  onOpenPresetManager,
  onClearAllSession,
  onFlush,
  onPresentationModeChange,
  studioExportSnapshot,
  getStudioExportSnapshot,
}: QuickAccessDockProps) {
  if (!activeDoc || !image) return null;

  return (
    <div
      className="xs-dock-container"
      style={{ left: `calc(50% + ${previewViewportCenterOffsetX}px)` }}
    >
      <QuickBar
        backgroundOff={backgroundOff}
        onBackgroundToggle={onBackgroundToggle}
        preset={preset}
        setPreset={onPresetChange}
        image={image}
        isActionInFlight={isActionInFlight}
        setIsActionInFlight={onActionInFlightChange}
        showToast={onShowToast}
        activePop={activePop}
        onActivePopChange={onActivePopChange}
        settings={settings}
        onRefreshSettings={onRefreshSettings}
        onOpenPresetManager={onOpenPresetManager}
        documents={documents}
        activeDocument={activeDoc}
        onClearAllSession={onClearAllSession}
        onFlush={onFlush}
        presentationMode={presentationMode}
        studioDisabled={activeDoc.canvas.images.length > 1}
        onPresentationModeChange={onPresentationModeChange}
        studioExportSnapshot={studioExportSnapshot}
        getStudioExportSnapshot={getStudioExportSnapshot}
      />
    </div>
  );
}
