import { renderHook, act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getStudioOutputBlockReason,
  useStudioScreenPreparation,
  type StudioExportSnapshot,
} from '../useStudioScreenPreparation';
import { DEFAULT_PRESET, type EditorPreset } from '../../compose/preset';
import {
  createMockImage,
  createRectangleObject,
  createScreenshotDocument,
} from '../../test/builders/screenshotDocument';
import { addCanvasImage, replaceCanvasImage } from '../../editor/canvasDocument';
import type { AnnotateObject, OpaqueRedactObject } from '../../annotate/state/types';

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeRedact(id = 'r1'): OpaqueRedactObject {
  return {
    id,
    type: 'opaque_redact',
    x: 10,
    y: 10,
    width: 40,
    height: 20,
    rotation: 0,
    draggable: true,
    fill: '#000000',
    borderColor: '#000000',
    borderWidth: 0,
  };
}

const studioPreset: EditorPreset = {
  ...DEFAULT_PRESET,
  presentation_mode: 'studio',
};

describe('useStudioScreenPreparation', () => {
  const originalRevoke = URL.revokeObjectURL;
  let revokeSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    revokeSpy = vi.fn();
    URL.revokeObjectURL = revokeSpy as typeof URL.revokeObjectURL;
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    URL.revokeObjectURL = originalRevoke;
    vi.restoreAllMocks();
  });

  it('returns clean state with original image when unannotated and uncropped', () => {
    const doc = createScreenshotDocument('doc-clean');
    const composeFn = vi.fn();

    const { result } = renderHook(() =>
      useStudioScreenPreparation({
        isStudioMode: true,
        activeDoc: doc,
        image: doc.image,
        preset: studioPreset,
        objects: [],
        composeFn,
      }),
    );

    expect(result.current.status).toBe('clean');
    expect(result.current.screenImage).toBe(doc.image);
    expect(result.current.revisionKey).toBeTruthy();
    expect(composeFn).not.toHaveBeenCalled();
  });

  it('blocks synchronously on first render for opaque_redact and transitions to ready on resolve', async () => {
    const doc = createScreenshotDocument('doc-redact');
    const objects: AnnotateObject[] = [makeRedact()];
    const deferred = createDeferred<HTMLImageElement>();
    const baked = createMockImage('blob:baked-1');
    const composeFn = vi.fn(() => deferred.promise);

    const { result } = renderHook(() =>
      useStudioScreenPreparation({
        isStudioMode: true,
        activeDoc: doc,
        image: doc.image,
        preset: studioPreset,
        objects,
        composeFn,
      }),
    );

    expect(result.current.status).toBe('preparing');
    expect(result.current.screenImage).toBeNull();
    expect(composeFn).toHaveBeenCalledTimes(1);

    await act(async () => {
      deferred.resolve(baked);
      await deferred.promise;
    });

    expect(result.current.status).toBe('ready');
    expect(result.current.screenImage).toBe(baked);
  });

  it('never falls back to source image when baking fails after opaque_redact', async () => {
    const doc = createScreenshotDocument('doc-redact-err');
    const objects: AnnotateObject[] = [makeRedact()];
    const composeFn = vi.fn().mockRejectedValue(new Error('canvas context failed'));

    const { result } = renderHook(() =>
      useStudioScreenPreparation({
        isStudioMode: true,
        activeDoc: doc,
        image: doc.image,
        preset: studioPreset,
        objects,
        composeFn,
      }),
    );

    await waitFor(() => {
      expect(result.current.status).toBe('error');
    });

    expect(result.current.screenImage).toBeNull();
    expect(result.current.errorMessage).toContain('canvas context failed');
  });

  it('never falls back to source image when baking fails after sourceCrop', async () => {
    const base = createScreenshotDocument('doc-crop-err');
    const croppedCanvas = replaceCanvasImage(base.canvas, base.canvas.images[0].id, {
      sourceCrop: { x: 10, y: 10, w: 50, h: 40 },
    });
    const doc = { ...base, canvas: croppedCanvas };
    const composeFn = vi.fn().mockRejectedValue(new Error('decode failed'));

    const { result } = renderHook(() =>
      useStudioScreenPreparation({
        isStudioMode: true,
        activeDoc: doc,
        image: doc.image,
        preset: studioPreset,
        objects: [],
        composeFn,
      }),
    );

    expect(result.current.status).toBe('preparing');
    await waitFor(() => {
      expect(result.current.status).toBe('error');
    });
    expect(result.current.screenImage).toBeNull();
  });

  it('handles A -> B -> A race by ignoring late A1 resolution and revoking its blob URL once', async () => {
    const docA = createScreenshotDocument('doc-A');
    const docB = createScreenshotDocument('doc-B');
    const objsA: AnnotateObject[] = [makeRedact('a')];
    const objsB: AnnotateObject[] = [makeRedact('b')];

    const dA1 = createDeferred<HTMLImageElement>();
    const dB = createDeferred<HTMLImageElement>();
    const dA2 = createDeferred<HTMLImageElement>();
    const composeFn = vi
      .fn()
      .mockImplementationOnce(() => dA1.promise)
      .mockImplementationOnce(() => dB.promise)
      .mockImplementationOnce(() => dA2.promise);

    const { result, rerender } = renderHook(
      ({ doc, objects }) =>
        useStudioScreenPreparation({
          isStudioMode: true,
          activeDoc: doc,
          image: doc.image,
          preset: studioPreset,
          objects,
          composeFn,
        }),
      { initialProps: { doc: docA, objects: objsA } },
    );

    rerender({ doc: docB, objects: objsB });
    rerender({ doc: docA, objects: objsA });

    const staleA1 = createMockImage('blob:stale-A1');
    const freshA2 = createMockImage('blob:fresh-A2');

    await act(async () => {
      dA1.resolve(staleA1);
      await dA1.promise;
    });

    expect(revokeSpy).toHaveBeenCalledTimes(1);
    expect(revokeSpy).toHaveBeenCalledWith('blob:stale-A1');
    expect(result.current.status).toBe('preparing');
    expect(result.current.screenImage).toBeNull();

    await act(async () => {
      dA2.resolve(freshA2);
      await dA2.promise;
    });

    expect(result.current.status).toBe('ready');
    expect(result.current.screenImage).toBe(freshA2);
  });

  it('does not re-bake when Studio-only preset sliders change', async () => {
    const doc = createScreenshotDocument('doc-sliders');
    const objects: AnnotateObject[] = [makeRedact()];
    const baked = createMockImage('blob:baked-stable');
    const composeFn = vi.fn().mockResolvedValue(baked);

    const { result, rerender } = renderHook(
      ({ preset }) =>
        useStudioScreenPreparation({
          isStudioMode: true,
          activeDoc: doc,
          image: doc.image,
          preset,
          objects,
          composeFn,
        }),
      { initialProps: { preset: studioPreset } },
    );

    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(composeFn).toHaveBeenCalledTimes(1);

    const rotatedPreset: EditorPreset = {
      ...studioPreset,
      studio: {
        frame_family: 'browser',
        view_mode: 'Front',
        background_id: 'sunset',
        frame_style: 'gloss-black',
        corner_radius: 0.2,
        depth: 0.08,
        bevel: 0.02,
        frame_scale: 0.9,
        frame_rotation: 18,
        frame_offset_x: 0.1,
        frame_offset_y: -0.05,
        shadow_enabled: true,
        shadow_intensity: 0.8,
        shadow_angle: 120,
        shadow_blur: 20,
        shadow_opacity: 0.4,
      },
    };

    rerender({ preset: rotatedPreset });
    expect(result.current.status).toBe('ready');
    expect(result.current.screenImage).toBe(baked);
    expect(composeFn).toHaveBeenCalledTimes(1);
  });

  it('retries preparation after leaving Studio and returning', async () => {
    const doc = createScreenshotDocument('doc-retry');
    const objects: AnnotateObject[] = [makeRedact()];
    const baked = createMockImage('blob:baked-retry');
    const composeFn = vi
      .fn()
      .mockRejectedValueOnce(new Error('temporary failure'))
      .mockResolvedValueOnce(baked);

    const { result, rerender } = renderHook(
      ({ isStudioMode }) =>
        useStudioScreenPreparation({
          isStudioMode,
          activeDoc: doc,
          image: doc.image,
          preset: studioPreset,
          objects,
          composeFn,
        }),
      { initialProps: { isStudioMode: true } },
    );

    await waitFor(() => expect(result.current.status).toBe('error'));
    expect(result.current.screenImage).toBeNull();

    rerender({ isStudioMode: false });
    expect(result.current.status).toBe('unavailable');

    rerender({ isStudioMode: true });
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(result.current.screenImage).toBe(baked);
    expect(composeFn).toHaveBeenCalledTimes(2);
  });

  it('drops to preparing immediately on new annotation and never keeps stale baked image on failure', async () => {
    const doc = createScreenshotDocument('doc-edit');
    const objs1: AnnotateObject[] = [makeRedact('r1')];
    const objs2: AnnotateObject[] = [makeRedact('r1'), createRectangleObject('rect-2')];
    const baked1 = createMockImage('blob:baked-v1');
    const d2 = createDeferred<HTMLImageElement>();
    const composeFn = vi
      .fn()
      .mockResolvedValueOnce(baked1)
      .mockImplementationOnce(() => d2.promise);

    const { result, rerender } = renderHook(
      ({ objects }) =>
        useStudioScreenPreparation({
          isStudioMode: true,
          activeDoc: doc,
          image: doc.image,
          preset: studioPreset,
          objects,
          composeFn,
        }),
      { initialProps: { objects: objs1 } },
    );

    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(result.current.screenImage).toBe(baked1);

    rerender({ objects: objs2 });
    expect(result.current.status).toBe('preparing');
    expect(result.current.screenImage).toBeNull();
    expect(revokeSpy).toHaveBeenCalledWith('blob:baked-v1');

    await act(async () => {
      d2.reject(new Error('second bake failed'));
      await d2.promise.catch(() => {});
    });

    expect(result.current.status).toBe('error');
    expect(result.current.screenImage).toBeNull();
  });

  it('revokes managed blob URL once on unmount and reports unavailable for multi-image docs', async () => {
    const base = createScreenshotDocument('doc-single');
    const multiDoc = {
      ...base,
      canvas: addCanvasImage(base.canvas, { image: base.image, blobUrl: 'blob:2' }),
    };
    const composeFn = vi.fn().mockResolvedValue(createMockImage('blob:baked-unmount'));

    const multi = renderHook(() =>
      useStudioScreenPreparation({
        isStudioMode: true,
        activeDoc: multiDoc,
        image: multiDoc.image,
        preset: studioPreset,
        objects: [],
        composeFn,
      }),
    );
    expect(multi.result.current.status).toBe('unavailable');
    expect(multi.result.current.screenImage).toBeNull();
    multi.unmount();

    const objects: AnnotateObject[] = [makeRedact()];
    const single = renderHook(() =>
      useStudioScreenPreparation({
        isStudioMode: true,
        activeDoc: base,
        image: base.image,
        preset: studioPreset,
        objects,
        composeFn,
      }),
    );
    await waitFor(() => expect(single.result.current.status).toBe('ready'));
    single.unmount();
    expect(revokeSpy).toHaveBeenCalledTimes(1);
    expect(revokeSpy).toHaveBeenCalledWith('blob:baked-unmount');
  });

  it('blocks output when snapshot is missing, mismatched, or objects changed after flush', () => {
    expect(getStudioOutputBlockReason(null)).toBe('Studio preview is not ready.');
    expect(getStudioOutputBlockReason(undefined)).toBe('Studio preview is not ready.');

    const img = createMockImage('blob:img');
    const objs = [makeRedact()];
    const snapshot: StudioExportSnapshot = {
      preparation: {
        status: 'ready',
        revisionKey: 'rev-1',
        screenImage: img,
        errorMessage: null,
        sourceObjectsId: 999,
      },
      ratio: '16:9',
      exportBinding: {
        revisionKey: 'rev-0',
        mountId: 1,
        handle: { isReady: true, exportPng: vi.fn() },
      },
    };
    expect(getStudioOutputBlockReason(snapshot)).toBe('Studio is still loading');

    snapshot.exportBinding = {
      revisionKey: 'rev-1',
      mountId: 1,
      handle: { isReady: true, exportPng: vi.fn() },
    };
    expect(getStudioOutputBlockReason(snapshot, objs)).toBe('Studio is still preparing your edits...');
  });
});
