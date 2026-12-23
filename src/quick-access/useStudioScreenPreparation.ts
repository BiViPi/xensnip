import { useEffect, useMemo, useRef, useState } from "react";
import type { AnnotateObject } from "../annotate/state/types";
import type { EditorPreset, RatioOption } from "../compose/preset";
import { getSelectedCanvasImage, type CanvasImageObject } from "../editor/canvasDocument";
import type { ScreenshotDocument } from "../editor/useScreenshotDocuments";
import type { StudioExportHandle } from "../studio/types";

export type StudioPreparationStatus =
  | "unavailable"
  | "clean"
  | "preparing"
  | "ready"
  | "error";

export interface StudioScreenPreparation {
  status: StudioPreparationStatus;
  revisionKey: string | null;
  screenImage: HTMLImageElement | null;
  errorMessage: string | null;
  sourceObjectsId: number | null;
}

export interface StudioExportBinding {
  revisionKey: string;
  handle: StudioExportHandle;
  mountId: number;
}

export interface StudioExportSnapshot {
  preparation: StudioScreenPreparation;
  ratio: RatioOption;
  exportBinding: StudioExportBinding | null;
}

export interface ValidatedStudioExportContext {
  revisionKey: string;
  handle: StudioExportHandle;
  ratio: RatioOption;
}

export type ComposeScreenImageFn = (
  image: HTMLImageElement,
  preset: EditorPreset,
  objects: AnnotateObject[],
  canvasDocument?: ScreenshotDocument["canvas"],
) => Promise<HTMLImageElement>;

const objectIds = new WeakMap<object, number>();
let nextObjectId = 1;

export function getStudioInputObjectId(value: object | null | undefined): number {
  if (!value) return 0;
  let id = objectIds.get(value);
  if (!id) {
    id = nextObjectId++;
    objectIds.set(value, id);
  }
  return id;
}

function getObjectsRevisionId(objects: AnnotateObject[]): number {
  // Empty arrays are semantically identical even when a caller passes a fresh [].
  return objects.length === 0 ? 0 : getStudioInputObjectId(objects);
}

function revokeManagedBlobUrl(url: string | null | undefined) {
  if (url?.startsWith("blob:")) {
    URL.revokeObjectURL(url);
  }
}

function build2DCompositionKey(preset: EditorPreset): string {
  // Excludes preset.studio so frame/shadow/background slider updates never re-bake.
  const bgColors = Array.isArray(preset.bg_colors) ? preset.bg_colors.join("|") : "";
  return [
    preset.ratio,
    preset.padding,
    preset.border_width,
    preset.bg_mode,
    preset.bg_value,
    bgColors,
    preset.bg_gradient_type,
    preset.bg_angle,
    preset.bg_radius,
  ].join("~");
}

function buildSelectedImageKey(selected: CanvasImageObject): string {
  const crop = selected.sourceCrop
    ? `${selected.sourceCrop.x},${selected.sourceCrop.y},${selected.sourceCrop.w},${selected.sourceCrop.h}`
    : "none";
  return [
    selected.id,
    getStudioInputObjectId(selected.image),
    selected.x,
    selected.y,
    selected.width,
    selected.height,
    crop,
  ].join("~");
}

function buildRevisionKey(params: {
  docId: string;
  image: HTMLImageElement;
  selected: CanvasImageObject;
  objects: AnnotateObject[];
  preset: EditorPreset;
}): string {
  const { docId, image, selected, objects, preset } = params;
  return [
    `d:${docId}`,
    `i:${getStudioInputObjectId(image)}`,
    `s:${buildSelectedImageKey(selected)}`,
    `o:${getObjectsRevisionId(objects)}:${objects.length}`,
    `p:${build2DCompositionKey(preset)}`,
  ].join("|");
}

export function isStudioScreenDisplayable(
  preparation: StudioScreenPreparation | null | undefined,
): preparation is StudioScreenPreparation & {
  status: "clean" | "ready";
  revisionKey: string;
  screenImage: HTMLImageElement;
} {
  if (!preparation) return false;
  return (
    (preparation.status === "clean" || preparation.status === "ready") &&
    preparation.revisionKey !== null &&
    preparation.screenImage !== null
  );
}

/**
 * Single source of truth for gating Studio Copy, Export, and Pin actions.
 * Missing snapshots or mismatched revisions are always blocked.
 */
export function getStudioOutputBlockReason(
  snapshot: StudioExportSnapshot | null | undefined,
  latestObjects?: AnnotateObject[],
): string | null {
  if (!snapshot) {
    return "Studio preview is not ready.";
  }

  const { preparation, exportBinding } = snapshot;

  if (preparation.status === "unavailable") {
    return "Studio preview is not ready.";
  }
  if (preparation.status === "preparing") {
    return "Studio is still preparing your edits...";
  }
  if (preparation.status === "error") {
    return "Studio preview failed to prepare. Switch to Flat mode and back to Studio to try again.";
  }
  if (!preparation.revisionKey || !preparation.screenImage) {
    return "Studio preview is not ready.";
  }
  if (
    latestObjects !== undefined &&
    preparation.sourceObjectsId !== getObjectsRevisionId(latestObjects)
  ) {
    return "Studio is still preparing your edits...";
  }
  if (!exportBinding || exportBinding.revisionKey !== preparation.revisionKey) {
    return "Studio is still loading";
  }
  if (!exportBinding.handle.isReady) {
    return "Studio is still loading";
  }

  return null;
}

export function getValidatedStudioExportContext(
  snapshot: StudioExportSnapshot | null | undefined,
  latestObjects?: AnnotateObject[],
  expectedRevisionKey?: string,
): { ok: true; context: ValidatedStudioExportContext } | { ok: false; reason: string } {
  const blockReason = getStudioOutputBlockReason(snapshot, latestObjects);
  if (blockReason) {
    return { ok: false, reason: blockReason };
  }
  const validSnapshot = snapshot!;
  const revisionKey = validSnapshot.preparation.revisionKey!;
  if (expectedRevisionKey !== undefined && revisionKey !== expectedRevisionKey) {
    return { ok: false, reason: "Studio preview changed. Action cancelled." };
  }
  return {
    ok: true,
    context: {
      revisionKey,
      handle: validSnapshot.exportBinding!.handle,
      ratio: validSnapshot.ratio,
    },
  };
}

type BakeState =
  | { status: "idle" }
  | { status: "ready"; revisionKey: string; image: HTMLImageElement }
  | { status: "error"; revisionKey: string; message: string };

interface UseStudioScreenPreparationParams {
  isStudioMode: boolean;
  activeDoc: ScreenshotDocument | null;
  image: HTMLImageElement | null;
  preset: EditorPreset;
  objects: AnnotateObject[];
  composeFn: ComposeScreenImageFn;
}

export function useStudioScreenPreparation({
  isStudioMode,
  activeDoc,
  image,
  preset,
  objects,
  composeFn,
}: UseStudioScreenPreparationParams): StudioScreenPreparation {
  const [bakeState, setBakeState] = useState<BakeState>({ status: "idle" });
  const bakeTokenRef = useRef(0);
  const managedBlobUrlRef = useRef<string | null>(null);

  const selected =
    activeDoc && activeDoc.canvas.images.length === 1
      ? getSelectedCanvasImage(activeDoc.canvas)
      : null;

  const hasSyncedSingleImage =
    isStudioMode &&
    Boolean(activeDoc) &&
    activeDoc!.canvas.images.length === 1 &&
    Boolean(image) &&
    Boolean(selected);

  const isImageSyncedWithDoc =
    hasSyncedSingleImage && selected!.image === image;

  const needsPreparation =
    isImageSyncedWithDoc &&
    (objects.length > 0 || Boolean(selected!.sourceCrop));

  const objectsId = getObjectsRevisionId(objects);

  const inputKey = isImageSyncedWithDoc
    ? buildRevisionKey({
        docId: activeDoc!.id,
        image: image!,
        selected: selected!,
        objects,
        preset,
      })
    : null;

  // A → B → A must get a new identity even when A's inputs are identical.
  // The previous canvas and its blob URL were released on the first switch.
  const revisionKey = useMemo(
    () => inputKey === null ? null : crypto.randomUUID(),
    [inputKey],
  );

  useEffect(() => {
    const token = ++bakeTokenRef.current;

    const releaseCurrentManagedBlob = () => {
      if (managedBlobUrlRef.current) {
        const urlToRevoke = managedBlobUrlRef.current;
        managedBlobUrlRef.current = null;
        revokeManagedBlobUrl(urlToRevoke);
      }
    };

    if (!isStudioMode || !needsPreparation || !revisionKey || !image) {
      releaseCurrentManagedBlob();
      setBakeState((prev) => (prev.status === "idle" ? prev : { status: "idle" }));
      return;
    }

    void composeFn(image, preset, objects, activeDoc?.canvas)
      .then((bakedImg) => {
        if (bakeTokenRef.current !== token) {
          revokeManagedBlobUrl(bakedImg?.src);
          return;
        }
        const prevUrl = managedBlobUrlRef.current;
        const nextUrl = bakedImg?.src?.startsWith("blob:") ? bakedImg.src : null;
        managedBlobUrlRef.current = nextUrl;
        if (prevUrl && prevUrl !== nextUrl) {
          revokeManagedBlobUrl(prevUrl);
        }
        setBakeState({
          status: "ready",
          revisionKey,
          image: bakedImg,
        });
      })
      .catch((err) => {
        if (bakeTokenRef.current !== token) return;
        console.error("Failed to bake Studio screen image", err);
        releaseCurrentManagedBlob();
        setBakeState({
          status: "error",
          revisionKey,
          message:
            err instanceof Error
              ? err.message
              : "Failed to prepare Studio preview.",
        });
      });

    return () => {
      bakeTokenRef.current += 1;
      releaseCurrentManagedBlob();
    };
  }, [isStudioMode, needsPreparation, revisionKey, composeFn]);

  if (!isStudioMode || !hasSyncedSingleImage) {
    return {
      status: "unavailable",
      revisionKey: null,
      screenImage: null,
      errorMessage: null,
      sourceObjectsId: null,
    };
  }

  if (!isImageSyncedWithDoc || !revisionKey) {
    return {
      status: "preparing",
      revisionKey: null,
      screenImage: null,
      errorMessage: null,
      sourceObjectsId: null,
    };
  }

  if (!needsPreparation) {
    return {
      status: "clean",
      revisionKey,
      screenImage: image!,
      errorMessage: null,
      sourceObjectsId: objectsId,
    };
  }

  if (bakeState.status === "ready" && bakeState.revisionKey === revisionKey) {
    return {
      status: "ready",
      revisionKey,
      screenImage: bakeState.image,
      errorMessage: null,
      sourceObjectsId: objectsId,
    };
  }

  if (bakeState.status === "error" && bakeState.revisionKey === revisionKey) {
    return {
      status: "error",
      revisionKey,
      screenImage: null,
      errorMessage: bakeState.message,
      sourceObjectsId: objectsId,
    };
  }

  return {
    status: "preparing",
    revisionKey,
    screenImage: null,
    errorMessage: null,
    sourceObjectsId: objectsId,
  };
}
