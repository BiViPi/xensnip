import { expect, it } from 'vitest';
import { PNG } from 'pngjs';
import { createTestImageElement } from '../utils/exportFidelity';
import { composeUnframedPng } from '../../compose/composeWithAnnotations';
import { DEFAULT_PRESET } from '../../compose/preset';
import { createCanvasDocument, createCanvasImageObject, replaceCanvasImage } from '../../editor/canvasDocument';
import { getCanvasDocumentDimensions } from '../../compose/canvasDocument';
import type { OpaqueRedactObject } from '../../annotate/state/types';

it('exports at the source size without removing corners or adding a frame', async () => {
  const image = await createTestImageElement();
  const canvas = createCanvasDocument(createCanvasImageObject({ image, blobUrl: image.src }));
  const result = PNG.sync.read(Buffer.from(await composeUnframedPng({ image, canvas }, {
    ...DEFAULT_PRESET, ratio: '1:1', padding: 41, border_width: 9, radius: 45, shadow_enabled: true,
  }, [])));
  expect([result.width, result.height]).toEqual([image.width, image.height]);
  expect(result.data[3]).toBe(255);
});

it('keeps an opaque mask aligned to the pixels of a cropped PNG', async () => {
  const image = await createTestImageElement();
  const imageObject = createCanvasImageObject({ image, blobUrl: image.src, width: 103, height: 62 });
  const canvas = replaceCanvasImage(createCanvasDocument(imageObject), imageObject.id, {
    sourceCrop: { x: 31, y: 17, w: 103, h: 62 },
  });
  const preset = { ...DEFAULT_PRESET, ratio: '16:9' as const, padding: 41, border_width: 9 };
  const dims = getCanvasDocumentDimensions(canvas, preset);
  const mask: OpaqueRedactObject = {
    type: 'opaque_redact', id: 'mask', x: dims.contentOffsetX + 10, y: dims.contentOffsetY + 12,
    rotation: 0, draggable: false, width: 20, height: 18,
    fill: '#000000', borderColor: '#000000', borderWidth: 0,
  };
  const result = PNG.sync.read(Buffer.from(await composeUnframedPng({ image, canvas }, preset, [mask])));
  expect([result.width, result.height]).toEqual([103, 62]);
  const maskIndex = (19 * result.width + 20) * 4;
  expect([...result.data.subarray(maskIndex, maskIndex + 4)]).toEqual([0, 0, 0, 255]);
  expect([...result.data.subarray(0, 4)]).not.toEqual([0, 0, 0, 255]);
});
