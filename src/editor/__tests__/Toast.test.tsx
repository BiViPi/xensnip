import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Toast } from '../Toast';

afterEach(() => {
  cleanup();
});

describe('Toast', () => {
  it('keeps default single-line structure when subtitle is omitted', () => {
    const { container } = render(React.createElement(Toast, { message: 'Saved', type: 'success' }));
    const toast = container.querySelector('.xs-toast');
    expect(toast?.classList.contains('has-subtitle')).toBe(false);
    expect(screen.getByText('Saved')).toBeTruthy();
    expect(container.querySelector('.toast-subtitle')).toBeNull();
  });

  it('renders subtitle and close button when provided', () => {
    const onClose = vi.fn();
    const { container } = render(
      React.createElement(Toast, {
        message: 'Saved 2 of 3 images',
        subtitle: 'Failed: beta.png',
        type: 'error',
        onClose,
      }),
    );
    const toast = container.querySelector('.xs-toast');
    expect(toast?.classList.contains('has-subtitle')).toBe(true);
    expect(screen.getByText('Saved 2 of 3 images')).toBeTruthy();
    expect(screen.getByText('Failed: beta.png')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /close notification/i }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
