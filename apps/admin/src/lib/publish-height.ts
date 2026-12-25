export function publishHeight(name: string, gapInRem = 0) {
  return (element: HTMLElement | null) => {
    if (!element) return;
    const page = document.documentElement;
    const observer = new ResizeObserver(() => {
      const gap = gapInRem * parseFloat(getComputedStyle(page).fontSize);
      page.style.setProperty(name, `${element.offsetHeight + gap}px`);
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      page.style.removeProperty(name);
    };
  };
}
