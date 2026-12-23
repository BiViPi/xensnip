import { renderHook, act } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useScreenshotDocuments } from '../../editor/useScreenshotDocuments';
import { removeCanvasImage } from '../../editor/canvasDocument';
import { hasAnyUnsavedSessionChanges, hasMergedSessionLayout } from '../unsavedChanges';
import {
  createAnnotationSnapshot,
  createCropBounds,
  createRectangleObject,
  createScreenshotDocument,
  createUndoSnapshot,
} from '../../test/builders/screenshotDocument';

const cleanActive = {
  objectsLength: 0,
  cropBounds: null,
  undoLength: 0,
  redoLength: 0,
};

describe('unsavedChanges with merged layouts', () => {
  it('returns false for one or more fresh unmerged captures', () => {
    const { result } = renderHook(() => useScreenshotDocuments());
    act(() => {
      result.current.addDocument(createScreenshotDocument('A'));
      result.current.addDocument(createScreenshotDocument('B'));
    });

    expect(hasMergedSessionLayout(result.current.docsRef.current)).toBe(false);
    expect(hasAnyUnsavedSessionChanges(cleanActive, result.current.docsRef.current)).toBe(false);
  });

  it('triggers close guard after merging two fresh captures with no annotations or history', () => {
    const { result } = renderHook(() => useScreenshotDocuments());
    act(() => {
      result.current.addDocument(createScreenshotDocument('A'));
      result.current.addDocument(createScreenshotDocument('B'));
      result.current.setActiveDocumentId('B');
    });

    act(() => {
      const merge = result.current.mergeDocuments('B', 'A');
      expect(merge.ok).toBe(true);
    });

    const docs = result.current.docsRef.current;
    expect(docs).toHaveLength(1);
    expect(docs[0].canvas.images).toHaveLength(2);
    expect(docs[0].annotation.objects).toHaveLength(0);
    expect(docs[0].undoStack).toHaveLength(0);
    expect(docs[0].redoStack).toHaveLength(0);
    expect(hasMergedSessionLayout(docs)).toBe(true);
    expect(hasAnyUnsavedSessionChanges(cleanActive, docs)).toBe(true);
  });

  it('keeps close guard active when switching to an untouched capture C or clearing annotations/history', () => {
    const { result } = renderHook(() => useScreenshotDocuments());
    act(() => {
      result.current.addDocument(createScreenshotDocument('A'));
      result.current.addDocument(createScreenshotDocument('B'));
      result.current.mergeDocuments('B', 'A');
      result.current.addDocument(createScreenshotDocument('C'));
      result.current.setActiveDocumentId('C');
    });

    // Simulate clearing annotations/history on the merged document (e.g. ratio change confirm)
    act(() => {
      result.current.patchDocument('A', {
        annotation: createAnnotationSnapshot({ objects: [] }),
        cropBounds: null,
        undoStack: [],
        redoStack: [],
      });
    });

    expect(hasMergedSessionLayout(result.current.docsRef.current)).toBe(true);
    expect(hasAnyUnsavedSessionChanges(cleanActive, result.current.docsRef.current)).toBe(true);
  });

  it('restores fast-close path after deleting the merged document or reducing it to one clean image', () => {
    const { result } = renderHook(() => useScreenshotDocuments());
    act(() => {
      result.current.addDocument(createScreenshotDocument('A'));
      result.current.addDocument(createScreenshotDocument('B'));
      result.current.mergeDocuments('B', 'A');
      result.current.addDocument(createScreenshotDocument('C'));
    });

    // Delete merged doc A -> only untouched C remains
    act(() => {
      result.current.removeDocument('A');
    });
    expect(hasMergedSessionLayout(result.current.docsRef.current)).toBe(false);
    expect(hasAnyUnsavedSessionChanges(cleanActive, result.current.docsRef.current)).toBe(false);

    // Re-merge C and D, then remove one image from the merged canvas
    act(() => {
      result.current.addDocument(createScreenshotDocument('D'));
      result.current.mergeDocuments('D', 'C');
    });
    expect(hasAnyUnsavedSessionChanges(cleanActive, result.current.docsRef.current)).toBe(true);

    const mergedCanvas = result.current.docsRef.current.find((d) => d.id === 'C')!.canvas;
    const { canvas: reducedCanvas } = removeCanvasImage(mergedCanvas, mergedCanvas.images[1].id);
    act(() => {
      result.current.patchDocument('C', { canvas: reducedCanvas });
    });
    expect(hasMergedSessionLayout(result.current.docsRef.current)).toBe(false);
    expect(hasAnyUnsavedSessionChanges(cleanActive, result.current.docsRef.current)).toBe(false);

    // If undo history exists after removing an image, still warn
    act(() => {
      result.current.patchDocument('C', { undoStack: [createUndoSnapshot()] });
    });
    expect(hasAnyUnsavedSessionChanges(cleanActive, result.current.docsRef.current)).toBe(true);
  });

  it('preserves existing annotation, crop, undo, and redo triggers', () => {
    const clean = createScreenshotDocument('clean');
    expect(
      hasAnyUnsavedSessionChanges(cleanActive, [
        { ...clean, annotation: createAnnotationSnapshot({ objects: [createRectangleObject()] }) },
      ]),
    ).toBe(true);
    expect(
      hasAnyUnsavedSessionChanges(cleanActive, [{ ...clean, cropBounds: createCropBounds() }]),
    ).toBe(true);
    expect(
      hasAnyUnsavedSessionChanges(cleanActive, [{ ...clean, undoStack: [createUndoSnapshot()] }]),
    ).toBe(true);
    expect(
      hasAnyUnsavedSessionChanges(cleanActive, [{ ...clean, redoStack: [createUndoSnapshot()] }]),
    ).toBe(true);
  });
});
