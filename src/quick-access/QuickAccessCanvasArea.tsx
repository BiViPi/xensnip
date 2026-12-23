import { useLayoutEffect, useState } from "react";
import Konva from "konva";
import { composeCanvasDocumentToCanvas } from "../compose/compose";
import { EditorPreset } from "../compose/preset";
import { unframedPreset } from "../compose/unframedPreset";
import { AnnotationStage } from "../annotate/AnnotationStage";
import { FloatingToolbarManager } from "../annotate/floating/FloatingToolbarManager";
import { CropOverlay } from "../editor/CropOverlay";
import { ShadowDotOverlay } from "../editor/ShadowDotOverlay";
import { CropBounds } from "../editor/useCropTool";
import { CanvasDocument, getSelectedCanvasImage } from "../editor/canvasDocument";
import { CanvasImageOverlay } from "../editor/CanvasImageOverlay";
import { getCanvasDocumentBounds, getCanvasDocumentDimensions } from "../compose/canvasDocument";

interface CanvasAreaLayout {
  topInset: number;
  rightRailReserve: number;
  bottomInset: number;
  leftPanelReserve: number;
}

interface CanvasDims {
  canvasW: number;
  canvasH: number;
}

interface QuickAccessCanvasAreaProps {
  backgroundOff: boolean;
  image: HTMLImageElement;
  canvasDocument: CanvasDocument;
  preset: EditorPreset;
  dims: CanvasDims;
  previewW: number;
  previewH: number;
  previewScale: number;
  previewRenderScale: number;
  previewCenterOffsetX: number;
  centerX: number;
  centerY: number;
  layout: CanvasAreaLayout;
  activeTool: string;
  activePop: string | null;
  cropBounds: CropBounds | null;
  hasAnnotations: boolean;
  wallpaperFlip: number;
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  stageRef: React.RefObject<Konva.Stage | null>;
  onPresetChange: (preset: EditorPreset) => void;
  onCropBoundsChange: (bounds: CropBounds | null) => void;
  onCanvasDocumentChange: (canvasDocument: CanvasDocument) => void;
  onCommitCrop: () => void;
  onCancelCrop: () => void;
}

export function QuickAccessCanvasArea({
  backgroundOff,
  image,
  canvasDocument,
  preset,
  dims,
  previewW,
  previewH,
  previewScale,
  previewRenderScale,
  previewCenterOffsetX,
  centerX,
  centerY,
  layout,
  activeTool,
  activePop,
  cropBounds,
  hasAnnotations,
  wallpaperFlip,
  canvasRef,
  stageRef,
  onPresetChange,
  onCropBoundsChange,
  onCanvasDocumentChange,
  onCommitCrop,
  onCancelCrop,
}: QuickAccessCanvasAreaProps) {
  const [canvasRevision, setCanvasRevision] = useState(0);

  // Redraw the composition synchronously before annotation nodes sample the backing canvas.
  // wallpaperFlip is a counter bumped by the shell when a wallpaper finishes loading.
  useLayoutEffect(() => {
    if (!canvasRef.current) return;
    composeCanvasDocumentToCanvas(
      canvasRef.current, canvasDocument, backgroundOff ? unframedPreset(preset) : preset, previewRenderScale,
    );
    setCanvasRevision((rev) => rev + 1);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [image, canvasDocument, preset, wallpaperFlip, dims, previewRenderScale, backgroundOff]);

  const canvasDims = getCanvasDocumentDimensions(canvasDocument, preset);
  const selectedImage = getSelectedCanvasImage(canvasDocument);
  const bounds = getCanvasDocumentBounds(canvasDocument);
  const left = Math.round(canvasDims.contentOffsetX + bounds.minX) * previewScale;
  const top = Math.round(canvasDims.contentOffsetY + bounds.minY) * previewScale;
  const right = Math.max(0, previewW - left - canvasDims.contentW * previewScale);
  const bottom = Math.max(0, previewH - top - canvasDims.contentH * previewScale);

  return (
    <div
      className="xs-canvas-area"
      style={{
        position: "relative",
        paddingTop: `${layout.topInset}px`,
        paddingRight: `${layout.rightRailReserve}px`,
        paddingBottom: `${layout.bottomInset}px`,
        paddingLeft: `${layout.leftPanelReserve}px`,
      }}
    >
      <div
        style={{
          position: "relative",
          width: `${previewW}px`,
          height: `${previewH}px`,
          transform: `translateX(${previewCenterOffsetX}px)`,
        }}
      >
        <canvas
          ref={canvasRef}
          className={backgroundOff ? "xs-canvas xs-canvas-unframed" : "xs-canvas"}
          style={{ width: "100%", height: "100%" }}
        />
        <CanvasImageOverlay
          canvasDocument={canvasDocument}
          preset={preset}
          previewScale={previewScale}
          interactive={activeTool === "select"}
          onCanvasDocumentChange={onCanvasDocumentChange}
        />
        <div style={backgroundOff ? {
          position: "absolute",
          inset: 0,
          clipPath: `inset(${top}px ${right}px ${bottom}px ${left}px)`,
        } : { display: "contents" }}>
          <AnnotationStage
            width={previewW}
            height={previewH}
            scale={previewScale}
            canvasRevision={canvasRevision}
            compositionCanvasRef={canvasRef}
            stageRef={stageRef}
            image={image}
            preset={preset}
          />
        </div>
        <div
          id="annotation-ui-overlay"
          style={{
            position: "absolute",
            inset: 0,
            pointerEvents: "none",
            zIndex: 1000,
          }}
        >
          <FloatingToolbarManager scale={previewScale} stageRef={stageRef} />
        </div>

        {activeTool === "crop" && cropBounds && (
          <CropOverlay
            bounds={cropBounds}
            onUpdate={onCropBoundsChange}
            onCommit={onCommitCrop}
            onCancel={onCancelCrop}
            scale={previewScale}
            resizeBounds={{
              minX: (selectedImage?.x ?? 0) + canvasDims.contentOffsetX,
              minY: (selectedImage?.y ?? 0) + canvasDims.contentOffsetY,
              maxX: (selectedImage ? selectedImage.x + selectedImage.width : 0) + canvasDims.contentOffsetX,
              maxY: (selectedImage ? selectedImage.y + selectedImage.height : 0) + canvasDims.contentOffsetY,
            }}
            hasAnnotations={hasAnnotations}
          />
        )}

        {!backgroundOff && activePop === "shadow" && preset.shadow_enabled && (
          <ShadowDotOverlay
            preset={preset}
            centerX={centerX}
            centerY={centerY}
            previewScale={previewScale}
            canvasRef={canvasRef}
            onPresetChange={onPresetChange}
          />
        )}
      </div>
    </div>
  );
}
