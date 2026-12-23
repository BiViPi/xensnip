import { normalizeFilenameStem } from "./normalizeFilenameStem";
import type { ScreenshotDocument } from "./useScreenshotDocuments";

export interface BatchExportItemFailure {
  docId: string;
  label: string;
  error: unknown;
}

export interface BatchExportResult {
  totalCount: number;
  savedCount: number;
  failedItems: BatchExportItemFailure[];
}

export interface BatchExportNotification {
  message: string;
  subtitle?: string;
  type: "success" | "error";
  durationMs?: number;
  playSound: boolean;
}

export function buildExportFilename(
  doc: Pick<ScreenshotDocument, "filename"> | null,
  extension: string,
): string {
  const stem = normalizeFilenameStem(doc?.filename ?? "");
  return `${stem || "capture"}.${extension}`;
}

export function shouldPreferExactFilename(
  doc: Pick<ScreenshotDocument, "filename"> | null,
): boolean {
  return normalizeFilenameStem(doc?.filename ?? "") !== "";
}

interface SnapshotBatchItem {
  doc: ScreenshotDocument;
  sessionIndex: number;
  filename: string;
  preferExactFilename: boolean;
  label: string;
}

function snapshotBatchItems(
  selectedDocs: ScreenshotDocument[],
  allDocuments: ScreenshotDocument[],
  extension: string,
): SnapshotBatchItem[] {
  const indexById = new Map<string, number>();
  allDocuments.forEach((doc, index) => {
    indexById.set(doc.id, index);
  });

  const preliminary = selectedDocs.map((doc, fallbackIndex) => {
    const sessionIndex = indexById.get(doc.id) ?? fallbackIndex;
    const stem = normalizeFilenameStem(doc.filename ?? "");
    const hasCustomName = stem !== "";
    const filename = `${stem || "capture"}.${extension}`;
    const baseLabel = hasCustomName ? filename : `Capture #${sessionIndex + 1}`;
    return {
      doc,
      sessionIndex,
      filename,
      preferExactFilename: hasCustomName,
      baseLabel,
    };
  });

  const labelCounts = new Map<string, number>();
  for (const item of preliminary) {
    const key = item.baseLabel.toLowerCase();
    labelCounts.set(key, (labelCounts.get(key) ?? 0) + 1);
  }

  return preliminary.map((item) => {
    const isDuplicate = (labelCounts.get(item.baseLabel.toLowerCase()) ?? 0) > 1;
    const label = isDuplicate
      ? `${item.baseLabel} (#${item.sessionIndex + 1})`
      : item.baseLabel;
    return {
      doc: item.doc,
      sessionIndex: item.sessionIndex,
      filename: item.filename,
      preferExactFilename: item.preferExactFilename,
      label,
    };
  });
}

export interface RunFlatBatchExportParams {
  selectedDocs: ScreenshotDocument[];
  allDocuments: ScreenshotDocument[];
  extension: string;
  composeItem: (doc: ScreenshotDocument) => Promise<Uint8Array>;
  saveItem: (
    bytes: Uint8Array,
    filename: string,
    preferExactFilename: boolean,
  ) => Promise<boolean>;
}

/**
 * Exports checked Flat documents sequentially, isolating per-item errors.
 * Only an explicit `true` from `saveItem` counts as saved.
 */
export async function runFlatBatchExport({
  selectedDocs,
  allDocuments,
  extension,
  composeItem,
  saveItem,
}: RunFlatBatchExportParams): Promise<BatchExportResult> {
  const items = snapshotBatchItems(selectedDocs, allDocuments, extension);
  let savedCount = 0;
  const failedItems: BatchExportItemFailure[] = [];

  for (const item of items) {
    try {
      const bytes = await composeItem(item.doc);
      const saved = await saveItem(bytes, item.filename, item.preferExactFilename);
      if (saved !== true) {
        throw new Error(`Export returned ${String(saved)} for ${item.label}`);
      }
      savedCount += 1;
    } catch (error) {
      console.error(`Failed to export ${item.doc.id}`, error);
      failedItems.push({
        docId: item.doc.id,
        label: item.label,
        error,
      });
    }
  }

  return {
    totalCount: items.length,
    savedCount,
    failedItems,
  };
}

/**
 * Formats batch export results while preserving v0.6.0 copy for all-success and total-failure.
 */
export function formatBatchExportNotification(
  result: BatchExportResult,
): BatchExportNotification {
  const { totalCount, savedCount, failedItems } = result;

  if (savedCount === 0) {
    return {
      message: "Failed to save images",
      type: "error",
      playSound: false,
    };
  }

  if (failedItems.length === 0) {
    return {
      message: `Exported ${savedCount} items`,
      type: "success",
      playSound: true,
    };
  }

  const failedLabels = failedItems.map((item) => item.label).join(", ");
  return {
    message: `Saved ${savedCount} of ${totalCount} images`,
    subtitle: `Failed: ${failedLabels}`,
    type: "error",
    durationMs: 8000,
    playSound: true,
  };
}
