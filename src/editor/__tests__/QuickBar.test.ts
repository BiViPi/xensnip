import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QuickBar } from '../QuickBar';
import type { EditorPreset } from '../../compose/preset';
import type { ScreenshotDocument } from '../useScreenshotDocuments';
import type { StudioExportSnapshot } from '../../quick-access/useStudioScreenPreparation';
import { createCanvasDocument, createCanvasImageObject } from '../canvasDocument';
import type { Settings } from '../../ipc/types';

const {
  composeToBlob,
  composeDocumentToBytes,
  composeWithAnnotations,
  composeUnframedPng,
  clipboardWriteImage,
  exportSaveMedia,
  openSettingsWindow,
  quickAccessSetBusy,
  exportStudioPng,
} = vi.hoisted(() => ({
  composeToBlob: vi.fn(),
  composeDocumentToBytes: vi.fn(),
  composeWithAnnotations: vi.fn(),
  composeUnframedPng: vi.fn(),
  clipboardWriteImage: vi.fn(),
  exportSaveMedia: vi.fn(),
  openSettingsWindow: vi.fn(),
  quickAccessSetBusy: vi.fn(),
  exportStudioPng: vi.fn(),
}));

const annotationState = {
  objects: [] as unknown[],
  clearAll: vi.fn(),
};

vi.mock('../../compose/compose', () => ({
  composeToBlob,
  composeDocumentToBytes,
}));

vi.mock('../../compose/composeWithAnnotations', () => ({
  composeWithAnnotations,
  composeUnframedPng,
  composeAnnotatedScreenImage: vi.fn(),
}));

vi.mock('../../ipc/index', () => ({
  clipboardWriteImage,
  exportSaveMedia,
  openSettingsWindow,
  quickAccessSetBusy,
}));

vi.mock('@studio-impl/export/exportStudio', () => ({
  exportStudioPng,
}));

vi.mock('../../annotate/state/store', () => ({
  useHasAnnotations: () => false,
  useAnnotationStore: Object.assign(
    (selector: (state: typeof annotationState) => unknown) => selector(annotationState),
    { getState: () => annotationState },
  ),
}));

vi.mock('../Tooltip', () => ({
  Tooltip: ({ children }: { children: React.ReactNode }) => React.createElement(React.Fragment, null, children),
}));

vi.mock('../../studio/ui/StudioQuickBar', () => ({
  StudioQuickBar: () => React.createElement('div', { 'data-testid': 'studio-quickbar' }),
}));

function iconMock() {
  return React.createElement('span', { 'aria-hidden': 'true' });
}

vi.mock('../../components/icons', () => ({
  RatioIcon: iconMock,
  BackgroundIcon: iconMock,
  PaddingIcon: iconMock,
  RadiusIcon: iconMock,
  ShadowIcon: iconMock,
  PresetIcon: iconMock,
  ChevronIcon: iconMock,
  CopyIcon: iconMock,
  ExportIcon: iconMock,
  SettingsIcon: iconMock,
}));

const preset: EditorPreset = {
  background: 'Preset',
  bg_mode: 'Solid',
  bg_value: '#000000',
  bg_colors: ['#000000'],
  bg_gradient_type: 'Linear',
  bg_angle: 135,
  bg_radius: 50,
  padding: 24,
  radius: 12,
  shadow_enabled: false,
  shadow_blur: 12,
  shadow_opacity: 0.35,
  shadow_angle: 135,
  shadow_offset: 8,
  border_width: 0,
  border_color: 'rgba(0,0,0,0)',
  ratio: '16:9',
  presentation_mode: 'flat',
  studio: undefined,
};

const image = { width: 1280, height: 720 } as HTMLImageElement;
const annotation = {
  activeTool: 'select' as const,
  objects: [],
  selectedIds: [],
  editingTextId: null,
  toolbarCollapsed: false,
};
const activeDocument: ScreenshotDocument = {
  id: 'doc-1',
  filename: 'capture.png',
  image,
  canvas: createCanvasDocument(createCanvasImageObject({
    image,
    blobUrl: 'blob:active',
  })),
  blobUrl: 'blob:active',
  thumbnailSrc: 'blob:thumb',
  preset,
  isExportChecked: false,
  assetId: undefined,
  annotation,
  cropBounds: null,
  undoStack: [],
  redoStack: [],
  createdAt: 1,
};

const otherDocument: ScreenshotDocument = {
  ...activeDocument,
  id: 'doc-2',
  filename: 'other.png',
  blobUrl: 'blob:other',
  isExportChecked: true,
};

const settings: Settings = {
  version: 11,
  hotkeys: {
    region: 'Ctrl+Shift+4',
    active_window: 'Ctrl+Shift+5',
  },
  theme: 'dark',
  launch_at_startup: false,
  capture_delay_seconds: 0,
  capture_all_monitors: false,
  print_screen_capture_enabled: false,
  export_folder: 'E:/Exports',
  export_format: 'JPEG',
  play_copy_sound: false,
  play_save_sound: false,
  saved_presets: [],
  last_preset: null,
  default_preset_id: null,
  default_presentation_mode: 'flat',
};

function renderQuickBar(overrides: Partial<React.ComponentProps<typeof QuickBar>> = {}) {
  return render(
    React.createElement(QuickBar, {
      preset,
      setPreset: vi.fn(),
      image,
      isActionInFlight: false,
      setIsActionInFlight: vi.fn(),
      showToast: vi.fn(),
      activePop: null,
      onActivePopChange: vi.fn(),
      settings,
      onRefreshSettings: vi.fn(),
      onOpenPresetManager: vi.fn(),
      documents: [activeDocument],
      activeDocument,
      onClearAllSession: vi.fn(),
      onFlush: vi.fn(),
      presentationMode: 'flat',
      onPresentationModeChange: vi.fn(),
      studioExportSnapshot: {
        preparation: {
          status: 'clean',
          revisionKey: 'rev-1',
          screenImage: image,
          errorMessage: null,
          sourceObjectsId: 0,
        },
        ratio: preset.ratio,
        exportBinding: null,
      },
      ...overrides,
    }),
  );
}

describe('QuickBar studio export integration', () => {
  beforeEach(() => {
    composeToBlob.mockReset();
    composeDocumentToBytes.mockReset();
    composeWithAnnotations.mockReset();
    composeUnframedPng.mockReset();
    clipboardWriteImage.mockReset();
    exportSaveMedia.mockReset();
    openSettingsWindow.mockReset();
    quickAccessSetBusy.mockReset();
    exportStudioPng.mockReset();
    annotationState.clearAll.mockReset();
    annotationState.objects = [];
  });

  it('exports every checked Flat capture without a frame as PNG when the session background is off', async () => {
    const selected = { ...activeDocument, isExportChecked: true };
    const background = { ...selected, id: 'other', filename: 'other', preset: { ...preset, padding: 70 } };
    const bytes = new Uint8Array([1, 2, 3]);
    composeUnframedPng.mockResolvedValue(bytes);
    exportSaveMedia.mockResolvedValue(true);
    const toast = vi.fn();
    renderQuickBar({
      activeDocument: selected, documents: [selected, background], backgroundOff: true, showToast: toast,
    });
    fireEvent.click(screen.getByRole('button', { name: /^Export$/i }));
    await vi.waitFor(() => expect(toast).toHaveBeenCalledWith('Exported 2 items', 'success'));
    expect(composeUnframedPng).toHaveBeenNthCalledWith(1, selected, preset, annotationState.objects);
    expect(composeUnframedPng).toHaveBeenNthCalledWith(2, background, background.preset, background.annotation.objects);
    expect(exportSaveMedia).toHaveBeenLastCalledWith(bytes, settings.export_folder, 'other.png', true);
    expect(composeDocumentToBytes).not.toHaveBeenCalled();
  });

  afterEach(() => {
    cleanup();
  });

  it('shows a loading toast instead of falling back to flat copy when studio handle is unavailable', () => {
    const showToast = vi.fn();
    renderQuickBar({
      showToast,
      presentationMode: 'studio',
      studioExportSnapshot: {
        preparation: {
          status: 'clean',
          revisionKey: 'rev-1',
          screenImage: image,
          errorMessage: null,
          sourceObjectsId: 0,
        },
        ratio: preset.ratio,
        exportBinding: null,
      },
    });

    fireEvent.click(screen.getByRole('button', { name: /copy/i }));

    expect(showToast).toHaveBeenCalledWith('Studio is still loading', 'error');
    expect(exportStudioPng).not.toHaveBeenCalled();
    expect(composeToBlob).not.toHaveBeenCalled();
    expect(composeWithAnnotations).not.toHaveBeenCalled();
    expect(clipboardWriteImage).not.toHaveBeenCalled();
  });

  it('blocks Copy, Export, and Pin when studio snapshot is missing or preparation failed', () => {
    const showToast = vi.fn();
    const { rerender } = renderQuickBar({
      showToast,
      presentationMode: 'studio',
      studioExportSnapshot: null,
      getStudioExportSnapshot: () => null,
    });

    fireEvent.click(screen.getByRole('button', { name: /copy/i }));
    fireEvent.click(screen.getByRole('button', { name: /export/i }));
    fireEvent.click(screen.getByRole('button', { name: /pin/i }));

    expect(exportStudioPng).not.toHaveBeenCalled();
    expect(clipboardWriteImage).not.toHaveBeenCalled();
    expect(exportSaveMedia).not.toHaveBeenCalled();

    const errorSnapshot: StudioExportSnapshot = {
      preparation: {
        status: 'error',
        revisionKey: 'rev-1',
        screenImage: null,
        errorMessage: 'bake failed',
        sourceObjectsId: 0,
      },
      ratio: preset.ratio,
      exportBinding: {
        revisionKey: 'rev-1',
        mountId: 1,
        handle: { isReady: true, exportPng: vi.fn() },
      },
    };
    rerender(
      React.createElement(QuickBar, {
        preset,
        setPreset: vi.fn(),
        image,
        isActionInFlight: false,
        setIsActionInFlight: vi.fn(),
        showToast,
        activePop: null,
        onActivePopChange: vi.fn(),
        settings,
        onRefreshSettings: vi.fn(),
        onOpenPresetManager: vi.fn(),
        documents: [activeDocument],
        activeDocument,
        onClearAllSession: vi.fn(),
        onFlush: vi.fn(),
        presentationMode: 'studio',
        onPresentationModeChange: vi.fn(),
        studioExportSnapshot: errorSnapshot,
        getStudioExportSnapshot: () => errorSnapshot,
      }),
    );

    expect((screen.getByRole('button', { name: /copy/i }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: /export/i }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: /pin/i }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('forces active-document PNG export and warns when batch export is requested in studio mode', async () => {
    const showToast = vi.fn();
    exportStudioPng.mockResolvedValue(new Uint8Array([1, 2, 3]));
    exportSaveMedia.mockResolvedValue(true);

    const readySnapshot: StudioExportSnapshot = {
      preparation: {
        status: 'clean',
        revisionKey: 'rev-studio',
        screenImage: image,
        errorMessage: null,
        sourceObjectsId: 0,
      },
      ratio: preset.ratio,
      exportBinding: {
        revisionKey: 'rev-studio',
        mountId: 1,
        handle: { isReady: true, exportPng: vi.fn() },
      },
    };

    renderQuickBar({
      showToast,
      presentationMode: 'studio',
      studioExportSnapshot: readySnapshot,
      getStudioExportSnapshot: () => readySnapshot,
      documents: [
        { ...activeDocument, isExportChecked: true },
        otherDocument,
      ],
    });

    fireEvent.click(screen.getByRole('button', { name: /export/i }));

    await vi.waitFor(() => {
      expect(exportStudioPng).toHaveBeenCalledTimes(1);
    });

    expect(showToast).toHaveBeenNthCalledWith(
      1,
      'Batch export is not supported in Studio mode - exporting active capture.',
      'error',
    );
    expect(exportSaveMedia).toHaveBeenCalledWith(
      new Uint8Array([1, 2, 3]),
      'E:/Exports',
      'capture.png',
      true,
    );
    expect(composeToBlob).not.toHaveBeenCalled();
    expect(composeDocumentToBytes).not.toHaveBeenCalled();
  });

  it('uses each document preset during flat batch export', async () => {
    const showToast = vi.fn();
    composeDocumentToBytes.mockResolvedValue(new Uint8Array([9, 9, 9]));
    exportSaveMedia.mockResolvedValue(true);

    const studioDoc = {
      ...otherDocument,
      preset: {
        ...preset,
        presentation_mode: 'studio' as const,
      },
    };

    renderQuickBar({
      showToast,
      documents: [activeDocument, studioDoc],
    });

    fireEvent.click(screen.getByRole('button', { name: /export/i }));

    await vi.waitFor(() => {
      expect(composeDocumentToBytes).toHaveBeenCalledWith(studioDoc, 'image/jpeg', 1);
    });
  });

  it('marks the quick access session busy around copy actions', async () => {
    composeToBlob.mockResolvedValue(new Uint8Array([4, 5, 6]));
    clipboardWriteImage.mockResolvedValue(undefined);

    renderQuickBar();

    fireEvent.click(screen.getByRole('button', { name: /copy/i }));

    await vi.waitFor(() => {
      expect(quickAccessSetBusy).toHaveBeenNthCalledWith(1, 'quick_access_session', true);
    });
    await vi.waitFor(() => {
      expect(quickAccessSetBusy).toHaveBeenLastCalledWith('quick_access_session', false);
    });
    expect(clipboardWriteImage).toHaveBeenCalledWith(new Uint8Array([4, 5, 6]));
  });

  it('shows an error toast when clipboard copy fails', async () => {
    const showToast = vi.fn();
    composeToBlob.mockResolvedValue(new Uint8Array([4, 5, 6]));
    clipboardWriteImage.mockRejectedValue(new Error('clipboard unavailable'));

    renderQuickBar({ showToast });

    fireEvent.click(screen.getByRole('button', { name: /copy/i }));

    await vi.waitFor(() => {
      expect(showToast).toHaveBeenCalledWith('Failed to copy image', 'error');
    });
    expect(quickAccessSetBusy).toHaveBeenLastCalledWith('quick_access_session', false);
  });

  it('reports saved count and failed filename for partial flat batch export while keeping save sound enabled', async () => {
    const showToast = vi.fn();
    const audioPlay = vi.fn().mockResolvedValue(undefined);
    const AudioSpy = vi.fn().mockImplementation(function () {
      return { play: audioPlay };
    });
    vi.stubGlobal('Audio', AudioSpy);

    const docA: ScreenshotDocument = { ...activeDocument, id: 'doc-a', filename: 'alpha', isExportChecked: true };
    const docB: ScreenshotDocument = { ...activeDocument, id: 'doc-b', filename: 'beta', isExportChecked: true };
    const docC: ScreenshotDocument = { ...activeDocument, id: 'doc-c', filename: 'gamma', isExportChecked: true };

    composeToBlob.mockResolvedValue(new Uint8Array([1]));
    composeDocumentToBytes.mockResolvedValue(new Uint8Array([2]));
    exportSaveMedia
      .mockResolvedValueOnce(true)
      .mockRejectedValueOnce(new Error('disk locked'))
      .mockResolvedValueOnce(true);

    try {
      renderQuickBar({
        showToast,
        activeDocument: docA,
        documents: [docA, docB, docC],
        settings: { ...settings, export_format: 'JPEG', play_save_sound: true },
      });

      fireEvent.click(screen.getByRole('button', { name: /export/i }));

      await vi.waitFor(() => {
        expect(showToast).toHaveBeenCalledWith('Saved 2 of 3 images', 'error', {
          subtitle: 'Failed: beta.jpg',
          durationMs: 8000,
        });
      });
      expect(exportSaveMedia).toHaveBeenCalledTimes(3);
      expect(AudioSpy).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('shows an error toast and suppresses save sound when all batch export items fail', async () => {
    const showToast = vi.fn();
    const audioPlay = vi.fn().mockResolvedValue(undefined);
    const AudioSpy = vi.fn().mockImplementation(function () {
      return { play: audioPlay };
    });
    vi.stubGlobal('Audio', AudioSpy);
    composeDocumentToBytes.mockRejectedValue(new Error('encode failed'));

    try {
      renderQuickBar({
        showToast,
        documents: [activeDocument, otherDocument],
        settings: { ...settings, play_save_sound: true },
      });

      fireEvent.click(screen.getByRole('button', { name: /export/i }));

      await vi.waitFor(() => {
        expect(showToast).toHaveBeenCalledWith('Failed to save images', 'error');
      });
      expect(showToast).not.toHaveBeenCalledWith('Exported 0 items', 'success');
      expect(AudioSpy).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
