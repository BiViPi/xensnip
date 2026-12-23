import type { CropBounds } from "../editor/useCropTool";
import type { ScreenshotDocument } from "../editor/useScreenshotDocuments";

interface ActiveUnsavedState {
  objectsLength: number;
  cropBounds: CropBounds | null;
  undoLength: number;
  redoLength: number;
}

export type UnsavedSessionDocument = Pick<
  ScreenshotDocument,
  "annotation" | "cropBounds" | "undoStack" | "redoStack" | "canvas"
>;

/**
 * Returns true if any open session document currently contains a merged multi-image layout.
 */
export function hasMergedSessionLayout(
  documents: Pick<ScreenshotDocument, "canvas">[],
): boolean {
  return documents.some((doc) => doc.canvas.images.length > 1);
}

/**
 * Returns true if either the active editor shell state or any open session document
 * holds uncommitted annotations, crop selection, undo/redo history, or a merged layout.
 */
export function hasAnyUnsavedSessionChanges(
  active: ActiveUnsavedState,
  documents: UnsavedSessionDocument[],
): boolean {
  if (
    active.objectsLength > 0 ||
    active.cropBounds !== null ||
    active.undoLength > 0 ||
    active.redoLength > 0
  ) {
    return true;
  }

  return documents.some(
    (doc) =>
      doc.canvas.images.length > 1 ||
      doc.annotation.objects.length > 0 ||
      doc.cropBounds !== null ||
      doc.undoStack.length > 0 ||
      doc.redoStack.length > 0,
  );
}
