"use client";

import { type ReactNode, type RefObject, useEffect, useRef } from "react";

type AutoFitProps = {
  children: ReactNode;
  className?: string;
  id?: string;
  text: string;
};

function cssLengthToPixels(value: string, rootFontSize: number) {
  const amount = Number.parseFloat(value);
  if (!Number.isFinite(amount)) return Number.NaN;
  if (value.trim().endsWith("rem")) return amount * rootFontSize;
  return amount;
}

function useAutoFitText(elementRef: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const element = elementRef.current;
    if (!element) return;

    let frame = 0;
    let lastWidth = -1;

    function fit() {
      const current = elementRef.current;
      if (!current) return;
      const width = current.clientWidth;
      if (width === 0 || width === lastWidth) return;
      lastWidth = width;

      current.style.removeProperty("font-size");
      const computed = window.getComputedStyle(current);
      const maxSize = Number.parseFloat(computed.fontSize);
      const rootFontSize = Number.parseFloat(
        window.getComputedStyle(document.documentElement).fontSize,
      );
      const configuredMin = cssLengthToPixels(
        computed.getPropertyValue("--auto-fit-min"),
        rootFontSize,
      );
      if (!Number.isFinite(maxSize)) return;

      const minSize = Number.isFinite(configuredMin)
        ? Math.min(configuredMin, maxSize)
        : maxSize;
      current.style.fontSize = `${maxSize}px`;
      if (current.scrollWidth <= width + 1) return;

      let low = minSize;
      let high = maxSize;
      while (high - low > 0.5) {
        const midpoint = (low + high) / 2;
        current.style.fontSize = `${midpoint}px`;
        if (current.scrollWidth <= width + 1) {
          low = midpoint;
        } else {
          high = midpoint;
        }
      }
      current.style.fontSize = `${low}px`;
    }

    function scheduleFit() {
      window.cancelAnimationFrame(frame);
      lastWidth = -1;
      frame = window.requestAnimationFrame(fit);
    }

    scheduleFit();
    const observer = new ResizeObserver(() => {
      if (element.clientWidth !== lastWidth) scheduleFit();
    });
    observer.observe(element);
    const textObserver = new MutationObserver(scheduleFit);
    textObserver.observe(element, {
      characterData: true,
      childList: true,
      subtree: true,
    });
    window.addEventListener("resize", scheduleFit);
    void document.fonts.ready.then(scheduleFit);

    return () => {
      observer.disconnect();
      textObserver.disconnect();
      window.removeEventListener("resize", scheduleFit);
      window.cancelAnimationFrame(frame);
    };
  }, [elementRef]);
}

export function AutoFitHeading({
  children,
  className,
  id,
  text,
}: AutoFitProps) {
  const elementRef = useRef<HTMLHeadingElement>(null);
  useAutoFitText(elementRef);

  return (
    <h2
      className={`auto-fit-text ${className ?? ""}`.trim()}
      id={id}
      ref={elementRef}
      title={text}
    >
      {children}
    </h2>
  );
}

export function AutoFitSpan({ children, className, id, text }: AutoFitProps) {
  const elementRef = useRef<HTMLSpanElement>(null);
  useAutoFitText(elementRef);

  return (
    <span
      className={`auto-fit-text ${className ?? ""}`.trim()}
      id={id}
      ref={elementRef}
      title={text}
    >
      {children}
    </span>
  );
}
