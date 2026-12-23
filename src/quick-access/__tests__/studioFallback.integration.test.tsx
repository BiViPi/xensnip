import React, { useEffect } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QuickAccess } from '../QuickAccess';
import { useAnnotationStore } from '../../annotate/state/store';
import type { StudioExportBinding } from '../useStudioScreenPreparation';
import type { Settings } from '../../ipc/types';
import { DEFAULT_PRESET } from '../../compose/preset';

const {
  composeAnnotatedScreenImage,
  exportStudioPng,
  clipboardWriteImage,
  exportSaveMedia,
  quickAccessSetBusy,
  settingsLoad,
  invokeMock,
  assetResolve,
  assetReadPng,
  assetRelease,
  renderedStudioImages,
  mockHandleState,
  eventListeners,
} = vi.hoisted(() => ({
  composeAnnotatedScreenImage: vi.fn(),
  exportStudioPng: vi.fn(),
  clipboardWriteImage: vi.fn(),
  exportSaveMedia: vi.fn(),
  quickAccessSetBusy: vi.fn(),
  settingsLoad: vi.fn(),
  invokeMock: vi.fn(),
  assetResolve: vi.fn(),
  assetReadPng: vi.fn(),
  assetRelease: vi.fn(),
  renderedStudioImages: [] as HTMLImageElement[],
  mockHandleState: { isReady: true },
  eventListeners: new Map<string, (event: { payload: unknown }) => void>(),
}));

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (eventName: string, cb: (event: { payload: unknown }) => void) => {
    eventListeners.set(eventName, cb);
    return () => {
      eventListeners.delete(eventName);
    };
  }),
}));

vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    onCloseRequested: vi.fn(async () => () => {}),
    isMaximized: vi.fn(async () => false),
    onResized: vi.fn(async () => () => {}),
    minimize: vi.fn(async () => {}),
    maximize: vi.fn(async () => {}),
    unmaximize: vi.fn(async () => {}),
    toggleMaximize: vi.fn(async () => {}),
    close: vi.fn(async () => {}),
  }),
}));

vi.mock('@tauri-apps/api/core', () => ({
  invoke: invokeMock,
}));

vi.mock('../../ipc/index', () => ({
  assetRelease,
  assetResolve,
  assetReadPng,
  perfLog: vi.fn(async () => {}),
  quickAccessMarkReady: vi.fn(async () => {}),
  quickAccessDismissCurrent: vi.fn(async () => {}),
  quickAccessSetBusy,
  settingsLoad,
  settingsUpdateLastPreset: vi.fn(async () => {}),
  clipboardWriteImage,
  exportSaveMedia,
  openSettingsWindow: vi.fn(async () => {}),
}));

vi.mock('../../compose/composeWithAnnotations', () => ({
  composeWithAnnotations: vi.fn(async () => new Uint8Array([9])),
  composeAnnotatedScreenImage,
}));

vi.mock('@studio-impl/export/exportStudio', () => ({
  exportStudioPng,
}));

let nextMockMountId = 1;
vi.mock('../../studio/ui/StudioCanvas', () => ({
  StudioCanvas: ({
    image,
    revisionKey,
    onExportHandleChange,
  }: {
    image: HTMLImageElement;
    revisionKey: string;
    onExportHandleChange: (binding: StudioExportBinding | null, mountId: number) => void;
  }) => {
    const mountIdRef = React.useRef<number | null>(null);
    if (mountIdRef.current === null) {
      mountIdRef.current = nextMockMountId++;
    }
    renderedStudioImages.push(image);
    useEffect(() => {
      const mountId = mountIdRef.current!;
      onExportHandleChange(
        {
          revisionKey,
          mountId,
          handle: {
            isReady: mockHandleState.isReady,
            exportPng: vi.fn(async () => 'data:image/png;base64,AQID'),
          },
        },
        mountId,
      );
    }, [revisionKey, image, onExportHandleChange]);
    useEffect(() => {
      const mountId = mountIdRef.current!;
      return () => onExportHandleChange(null, mountId);
    }, [onExportHandleChange]);
    return React.createElement('div', {
      'data-testid': 'mock-studio-canvas',
      'data-img-src': image.src,
      'data-revision-key': revisionKey,
    });
  },
}));

vi.mock('../../studio/ui/StudioQuickBar', () => ({
  StudioQuickBar: () => React.createElement('div', { 'data-testid': 'studio-quickbar' }),
}));

vi.mock('../QuickAccessCanvasArea', () => ({
  QuickAccessCanvasArea: () => React.createElement('div', { 'data-testid': 'flat-canvas-area' }),
}));

vi.mock('../../sidebar/RightSidebar', () => ({
  RightSidebar: () => null,
}));

vi.mock('../../editor/generateThumbnail', () => ({
  generateThumbnail: vi.fn(async () => 'data:image/png;base64,thumb'),
  generateDocumentThumbnail: vi.fn(async () => 'data:image/png;base64,thumb'),
}));

vi.mock('../../editor/Tooltip', () => ({
  Tooltip: ({ children }: { children: React.ReactNode }) => React.createElement(React.Fragment, null, children),
}));

const baseSettings: Settings = {
  version: 11,
  hotkeys: { region: 'Ctrl+Shift+4', active_window: 'Ctrl+Shift+5' },
  theme: 'dark',
  launch_at_startup: false,
  capture_delay_seconds: 0,
  capture_all_monitors: false,
  print_screen_capture_enabled: false,
  export_folder: 'E:/Exports',
  export_format: 'PNG',
  play_copy_sound: false,
  play_save_sound: false,
  saved_presets: [],
  last_preset: { ...DEFAULT_PRESET, presentation_mode: 'flat' },
  default_preset_id: null,
  default_presentation_mode: 'flat',
};

class MockImage {
  src = '';
  width = 100;
  height = 80;
  naturalWidth = 100;
  naturalHeight = 80;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor() {
    queueMicrotask(() => {
      this.onload?.();
    });
  }
}

describe('Studio 2.5D safe preparation integration', () => {
  const originalImage = globalThis.Image;
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;
  let blobCounter = 0;

  beforeEach(() => {
    renderedStudioImages.length = 0;
    eventListeners.clear();
    blobCounter = 0;
    mockHandleState.isReady = true;
    composeAnnotatedScreenImage.mockReset();
    composeAnnotatedScreenImage.mockImplementation(() => new Promise(() => {}));
    exportStudioPng.mockReset();
    clipboardWriteImage.mockReset();
    exportSaveMedia.mockReset();
    quickAccessSetBusy.mockReset();
    invokeMock.mockReset();
    assetResolve.mockReset();
    assetReadPng.mockReset();
    assetRelease.mockReset();
    settingsLoad.mockResolvedValue(baseSettings);
    assetResolve.mockResolvedValue({ asset_id: 'a1', uri: 'asset://a1' });
    assetReadPng.mockResolvedValue(new Uint8Array([1, 2, 3]));
    exportStudioPng.mockResolvedValue(new Uint8Array([7, 8, 9]));
    clipboardWriteImage.mockResolvedValue(undefined);
    exportSaveMedia.mockResolvedValue(true);
    quickAccessSetBusy.mockResolvedValue(undefined);
    invokeMock.mockResolvedValue(undefined);
    useAnnotationStore.getState().clearAll();
    globalThis.Image = MockImage as unknown as typeof Image;
    URL.createObjectURL = vi.fn(() => `blob:raw-source-${++blobCounter}`);
    URL.revokeObjectURL = vi.fn();
    window.history.replaceState({}, '', '/?asset_id=a1');
  });

  afterEach(() => {
    cleanup();
    globalThis.Image = originalImage;
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
    vi.restoreAllMocks();
  });

  it('hides source preview and blocks Copy/Export/Pin when bake fails, then recovers via Flat -> Studio', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const baked = new MockImage() as unknown as HTMLImageElement;
    baked.src = 'blob:baked-ok';

    composeAnnotatedScreenImage
      .mockRejectedValueOnce(new Error('Could not get baked Studio canvas context'))
      .mockResolvedValueOnce(baked);

    render(React.createElement(QuickAccess));
    await screen.findByTestId('flat-canvas-area');

    act(() => {
      useAnnotationStore.getState().addObject({
        id: 'redact-1',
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
      });
    });

    fireEvent.click(screen.getByRole('button', { name: /studio/i }));

    await screen.findByTestId('studio-error');
    expect(screen.queryByTestId('mock-studio-canvas')).toBeNull();
    expect(renderedStudioImages).toHaveLength(0);

    const copyBtn = screen.getByRole('button', { name: /^copy$/i }) as HTMLButtonElement;
    const exportBtn = screen.getByRole('button', { name: /^export$/i }) as HTMLButtonElement;
    const pinBtn = screen.getByRole('button', { name: /^pin$/i }) as HTMLButtonElement;
    expect(copyBtn.disabled).toBe(true);
    expect(exportBtn.disabled).toBe(true);
    expect(pinBtn.disabled).toBe(true);

    fireEvent.click(copyBtn);
    fireEvent.click(exportBtn);
    fireEvent.click(pinBtn);

    expect(exportStudioPng).not.toHaveBeenCalled();
    expect(clipboardWriteImage).not.toHaveBeenCalled();
    expect(exportSaveMedia).not.toHaveBeenCalled();
    expect(invokeMock).not.toHaveBeenCalledWith('pin_create', expect.anything());

    // Recover by switching back to Flat ("2D") and returning to Studio
    fireEvent.click(screen.getByRole('button', { name: /^2d$/i }));
    await screen.findByTestId('flat-canvas-area');
    expect(useAnnotationStore.getState().objects).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: /studio/i }));
    const studioCanvas = await screen.findByTestId('mock-studio-canvas');
    expect(studioCanvas.getAttribute('data-img-src')).toBe('blob:baked-ok');

    fireEvent.click(screen.getByRole('button', { name: /^copy$/i }));
    await waitFor(() => expect(clipboardWriteImage).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole('button', { name: /^export$/i }));
    await waitFor(() => expect(exportSaveMedia).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole('button', { name: /^pin$/i }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith('pin_create', expect.anything()));
  });

  it('cancels Studio export if revision changes while awaiting setQuickAccessBusy or exportStudioPng', async () => {
    let resolveBusy!: () => void;
    quickAccessSetBusy.mockImplementationOnce(
      () => new Promise<void>((res) => { resolveBusy = res; }),
    );

    render(React.createElement(QuickAccess));
    await screen.findByTestId('flat-canvas-area');
    fireEvent.click(screen.getByRole('button', { name: /studio/i }));
    await screen.findByTestId('mock-studio-canvas');

    fireEvent.click(screen.getByRole('button', { name: /^copy$/i }));

    // Mutate annotation while awaiting setQuickAccessBusy
    act(() => {
      useAnnotationStore.getState().addObject({
        id: 'redact-mid-busy',
        type: 'opaque_redact',
        x: 5,
        y: 5,
        width: 20,
        height: 15,
        rotation: 0,
        draggable: true,
        fill: '#000000',
        borderColor: '#000000',
        borderWidth: 0,
      });
    });

    await act(async () => {
      resolveBusy();
      await Promise.resolve();
    });

    expect(exportStudioPng).not.toHaveBeenCalled();
    expect(clipboardWriteImage).not.toHaveBeenCalled();
    expect(quickAccessSetBusy).toHaveBeenLastCalledWith('quick_access_session', false);

    // Now test revision change while awaiting exportStudioPng
    act(() => {
      useAnnotationStore.getState().clearAll();
    });
    const cleanCanvas = await screen.findByTestId('mock-studio-canvas');
    expect(cleanCanvas).toBeTruthy();

    let resolveExportPng!: (bytes: Uint8Array) => void;
    exportStudioPng.mockImplementationOnce(
      () => new Promise<Uint8Array>((res) => { resolveExportPng = res; }),
    );

    fireEvent.click(screen.getByRole('button', { name: /^copy$/i }));
    await waitFor(() => expect(exportStudioPng).toHaveBeenCalledTimes(1));

    act(() => {
      useAnnotationStore.getState().addObject({
        id: 'redact-mid-png',
        type: 'opaque_redact',
        x: 8,
        y: 8,
        width: 30,
        height: 20,
        rotation: 0,
        draggable: true,
        fill: '#000000',
        borderColor: '#000000',
        borderWidth: 0,
      });
    });

    await act(async () => {
      resolveExportPng(new Uint8Array([1, 2, 3]));
      await Promise.resolve();
    });

    expect(clipboardWriteImage).not.toHaveBeenCalled();
    expect(quickAccessSetBusy).toHaveBeenLastCalledWith('quick_access_session', false);
  });

  it('shows preparing placeholder and never flashes raw source while bake promise is pending', async () => {
    let resolveBake!: (img: HTMLImageElement) => void;
    composeAnnotatedScreenImage.mockImplementationOnce(
      () => new Promise<HTMLImageElement>((res) => { resolveBake = res; }),
    );

    render(React.createElement(QuickAccess));
    await screen.findByTestId('flat-canvas-area');

    act(() => {
      useAnnotationStore.getState().addObject({
        id: 'redact-pending',
        type: 'opaque_redact',
        x: 1,
        y: 1,
        width: 10,
        height: 10,
        rotation: 0,
        draggable: true,
        fill: '#000000',
        borderColor: '#000000',
        borderWidth: 0,
      });
    });

    fireEvent.click(screen.getByRole('button', { name: /studio/i }));
    await screen.findByTestId('studio-preparing');
    expect(screen.queryByTestId('mock-studio-canvas')).toBeNull();
    expect(renderedStudioImages).toHaveLength(0);

    const baked = new MockImage() as unknown as HTMLImageElement;
    baked.src = 'blob:baked-after-wait';
    await act(async () => {
      resolveBake(baked);
      await Promise.resolve();
    });

    const studioCanvas = await screen.findByTestId('mock-studio-canvas');
    expect(studioCanvas.getAttribute('data-img-src')).toBe('blob:baked-after-wait');
  });
});
