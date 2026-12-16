import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '../src/components/ui/tooltip';
import { DesignSystem } from './components/DesignSystem';

afterEach(cleanup);
// jsdom has no layout engine; Radix measures the checkbox with ResizeObserver.
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);

const renderPage = () =>
  render(
    <TooltipProvider>
      <DesignSystem />
    </TooltipProvider>,
  );

describe('design system page', () => {
  it('renders the gallery in both themes', () => {
    renderPage();
    expect(screen.getByRole('heading', { name: 'light' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'dark' })).toBeTruthy();
  });

  it('toggles the page theme that portalled overlays inherit', () => {
    renderPage();
    const toggle = screen.getByRole('button', { name: 'Toggle page theme' });
    fireEvent.click(toggle);
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    fireEvent.click(toggle);
    expect(document.documentElement.classList.contains('dark')).toBe(false);
  });
});
