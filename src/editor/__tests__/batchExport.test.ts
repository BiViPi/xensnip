import { describe, expect, it, vi } from 'vitest';
import {
  formatBatchExportNotification,
  runFlatBatchExport,
} from '../batchExport';
import { createScreenshotDocument } from '../../test/builders/screenshotDocument';

describe('batchExport', () => {
  it('preserves v0.6.0 notification copy when all items succeed', async () => {
    const doc1 = createScreenshotDocument('1', { filename: 'alpha', isExportChecked: true });
    const doc2 = createScreenshotDocument('2', { filename: 'beta', isExportChecked: true });
    const composeItem = vi.fn().mockResolvedValue(new Uint8Array([1, 2]));
    const saveItem = vi.fn().mockResolvedValue(true);

    const result = await runFlatBatchExport({
      selectedDocs: [doc1, doc2],
      allDocuments: [doc1, doc2],
      extension: 'png',
      composeItem,
      saveItem,
    });

    expect(result).toEqual({ totalCount: 2, savedCount: 2, failedItems: [] });
    expect(formatBatchExportNotification(result)).toEqual({
      message: 'Exported 2 items',
      type: 'success',
      playSound: true,
    });
  });

  it('treats explicit false and undefined from saveItem as failures (strict boolean contract)', async () => {
    const doc1 = createScreenshotDocument('1', { filename: 'one', isExportChecked: true });
    const doc2 = createScreenshotDocument('2', { filename: 'two', isExportChecked: true });
    const doc3 = createScreenshotDocument('3', { filename: 'three', isExportChecked: true });
    const composeItem = vi.fn().mockResolvedValue(new Uint8Array([1]));
    const saveItem = vi
      .fn()
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(undefined as unknown as boolean);

    vi.spyOn(console, 'error').mockImplementation(() => {});
    const result = await runFlatBatchExport({
      selectedDocs: [doc1, doc2, doc3],
      allDocuments: [doc1, doc2, doc3],
      extension: 'png',
      composeItem,
      saveItem,
    });
    vi.restoreAllMocks();

    expect(result.totalCount).toBe(3);
    expect(result.savedCount).toBe(1);
    expect(result.failedItems.map((f) => f.label)).toEqual(['two.png', 'three.png']);
  });

  it('continues after compose/save failure and lists all unnamed and duplicate labels with session positions', async () => {
    const doc0 = createScreenshotDocument('d0', { filename: 'report.png', isExportChecked: true });
    const doc1 = createScreenshotDocument('d1', { filename: undefined, isExportChecked: false });
    const doc2 = createScreenshotDocument('d2', { filename: 'report.jpg', isExportChecked: true });
    const doc3 = createScreenshotDocument('d3', { filename: undefined, isExportChecked: true });
    const doc4 = createScreenshotDocument('d4', { filename: 'very-long-unique-filename-for-ui-wrapping-check', isExportChecked: true });
    const doc5 = createScreenshotDocument('d5', { filename: 'ok', isExportChecked: true });
    const allDocuments = [doc0, doc1, doc2, doc3, doc4, doc5];
    const selectedDocs = [doc0, doc2, doc3, doc4, doc5];

    const composeItem = vi.fn(async (doc) => {
      if (doc.id === 'd2') throw new Error('compose boom');
      return new Uint8Array([9]);
    });
    const saveItem = vi.fn(async (_bytes, filename) => {
      if (filename === 'ok.jpg') return true;
      throw new Error('write boom');
    });

    vi.spyOn(console, 'error').mockImplementation(() => {});
    const result = await runFlatBatchExport({
      selectedDocs,
      allDocuments,
      extension: 'jpg',
      composeItem,
      saveItem,
    });
    vi.restoreAllMocks();

    expect(result.totalCount).toBe(5);
    expect(result.savedCount).toBe(1);
    expect(result.failedItems.map((f) => f.label)).toEqual([
      'report.jpg (#1)',
      'report.jpg (#3)',
      'Capture #4',
      'very-long-unique-filename-for-ui-wrapping-check.jpg',
    ]);
    expect(result.savedCount + result.failedItems.length).toBe(result.totalCount);

    expect(formatBatchExportNotification(result)).toEqual({
      message: 'Saved 1 of 5 images',
      subtitle: 'Failed: report.jpg (#1), report.jpg (#3), Capture #4, very-long-unique-filename-for-ui-wrapping-check.jpg',
      type: 'error',
      durationMs: 8000,
      playSound: true,
    });
  });

  it('preserves total-failure copy and suppresses sound when zero items save', async () => {
    const doc1 = createScreenshotDocument('1', { filename: 'a', isExportChecked: true });
    const doc2 = createScreenshotDocument('2', { filename: 'b', isExportChecked: true });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const result = await runFlatBatchExport({
      selectedDocs: [doc1, doc2],
      allDocuments: [doc1, doc2],
      extension: 'png',
      composeItem: vi.fn().mockRejectedValue(new Error('fail')),
      saveItem: vi.fn(),
    });
    vi.restoreAllMocks();

    expect(formatBatchExportNotification(result)).toEqual({
      message: 'Failed to save images',
      type: 'error',
      playSound: false,
    });
  });
});
