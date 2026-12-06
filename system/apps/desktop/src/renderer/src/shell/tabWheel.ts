/**
 * Install delegated wheel navigation for current and future horizontal tab groups, including dock tabs.
 * Vertical wheel motion scrolls the hovered overflowing strip without changing its active tab. Pixel,
 * line and page deltas and horizontal trackpads are supported; Ctrl-wheel and vertical lists are left
 * alone. Consumed gestures stay inside the strip, including at its ends. Returns listener cleanup.
 */
export function installTabWheel(root: Document = document): () => void {
  /** Resolve only the nearest tab strip and translate its dominant wheel axis into horizontal pixels. */
  const wheel = (event: WheelEvent): void => {
    if (event.ctrlKey || !(event.target instanceof Element)) return;
    const strip = event.target.closest<HTMLElement>('.fm-tabs, .dv-tabs-container, [role="tablist"]');
    if (!strip || strip.getAttribute('aria-orientation') === 'vertical' || strip.classList.contains('dv-tabs-container-vertical') || strip.scrollWidth <= strip.clientWidth + 1) return;
    const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
    if (!delta) return;
    const scale = event.deltaMode === 1 ? 24 : event.deltaMode === 2 ? strip.clientWidth : 1;
    event.preventDefault();
    event.stopPropagation();
    strip.scrollLeft += delta * scale;
  };
  root.addEventListener('wheel', wheel, { capture: true, passive: false });
  return () => root.removeEventListener('wheel', wheel, { capture: true });
}
