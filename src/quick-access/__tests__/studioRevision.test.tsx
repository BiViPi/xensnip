import { render, renderHook, fireEvent, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { DEFAULT_PRESET, DEFAULT_STUDIO_PRESET } from '../../compose/preset';
import { StudioCanvas } from '../../studio/ui/StudioCanvas';
import { createMockImage, createScreenshotDocument, createRectangleObject } from '../../test/builders/screenshotDocument';
import { useStudioScreenPreparation } from '../useStudioScreenPreparation';

vi.mock('@studio-impl/renderer/useStudioRenderer', async () => {
  const { useEffect } = await import('react');
  return {
    useStudioRenderer(_canvas: unknown, _config: unknown, publish: (handle: unknown) => void) {
      useEffect(() => {
        publish({ isReady: true });
        return () => publish(null);
      }, [publish]);
    },
  };
});

it('publishes the real canvas binding once per revision even after editing the frame', () => {
  const props = {
    image: createMockImage('blob:frame'),
    preset: { ...DEFAULT_PRESET, studio: { ...DEFAULT_STUDIO_PRESET } },
    revisionKey: 'A',
    onExportHandleChange: vi.fn(),
    onPresetChange: vi.fn(),
  };
  const view = render(<StudioCanvas {...props} />);
  view.rerender(<StudioCanvas {...props} />);
  view.rerender(<StudioCanvas {...props} preset={{
    ...props.preset, studio: { ...props.preset.studio, frame_rotation: 10 },
  }} />);
  expect(props.onExportHandleChange).toHaveBeenCalledTimes(1);
  view.rerender(<StudioCanvas {...props} revisionKey="B" />);
  expect(props.onExportHandleChange).toHaveBeenCalledTimes(2);
  fireEvent.pointerDown(view.getByRole('button', { name: 'Move frame' }));
  view.unmount();
  fireEvent.pointerMove(window, { clientX: 10, clientY: 20 });
  expect(props.onPresetChange).not.toHaveBeenCalled();
});

it('does not reuse a released image when returning to a previously ready document', async () => {
  const a = createScreenshotDocument('a');
  const b = createScreenshotDocument('b');
  const objects = [createRectangleObject('rect')];
  const composeFn = vi.fn().mockResolvedValueOnce(createMockImage('blob:first'))
    .mockImplementation(() => new Promise(() => {}));
  const { result, rerender } = renderHook((doc) => useStudioScreenPreparation({
    isStudioMode: true, activeDoc: doc, image: doc.image, preset: DEFAULT_PRESET, objects, composeFn,
  }), { initialProps: a });
  await waitFor(() => expect(result.current.status).toBe('ready'));
  const first = result.current.revisionKey;
  rerender(b);
  rerender(a);
  expect(result.current.status).toBe('preparing');
  expect(result.current.screenImage).toBeNull();
  expect(result.current.revisionKey).not.toBe(first);
});
