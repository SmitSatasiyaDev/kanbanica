import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { clampPage, OrbitPagination } from "./orbit-pagination";

const hrefFor = (page: number) => `/orbit/x?page=${page}`;

function render(page: number, totalPages: number): string {
  return renderToStaticMarkup(
    createElement(OrbitPagination, { hrefFor, page, totalPages })
  );
}

describe("clampPage", () => {
  it("keeps a page inside 1..totalPages", () => {
    expect(clampPage(2, 5)).toBe(2);
    expect(clampPage(9, 3)).toBe(3);
    expect(clampPage(0, 3)).toBe(1);
    expect(clampPage(-4, 3)).toBe(1);
  });

  it("falls back to 1 for a value that is not a whole number", () => {
    expect(clampPage(Number.NaN, 3)).toBe(1);
    expect(clampPage(2.7, 5)).toBe(2);
  });
});

describe("OrbitPagination", () => {
  it("renders nothing for one page or none", () => {
    expect(render(1, 1)).toBe("");
    expect(render(1, 0)).toBe("");
  });

  it("clamps a page past the end, so Next is off and Previous points at the page before", () => {
    const html = render(9, 3);

    expect(html).toContain("Page 3 of 3");
    expect(html).toContain(`href="${hrefFor(2)}"`);
    expect(html).not.toContain(`href="${hrefFor(4)}"`);
    expect(html).not.toContain(`href="${hrefFor(10)}"`);
  });

  it("disables Previous on the first page", () => {
    const html = render(1, 3);

    expect(html).toContain("Page 1 of 3");
    expect(html).toContain(`href="${hrefFor(2)}"`);
    expect(html).not.toContain(`href="${hrefFor(0)}"`);
  });

  it("announces the page number politely when it changes", () => {
    const html = render(2, 3);

    expect(html).toMatch(
      /<span[^>]*aria-live="polite"[^>]*>Page 2 of 3<\/span>/u
    );
  });
});
