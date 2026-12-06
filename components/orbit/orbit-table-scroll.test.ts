import { describe, expect, it } from "vitest";
import { measureScroll } from "./orbit-table-scroll";

describe("measureScroll", () => {
  it("reports no overflow when the content fits", () => {
    expect(
      measureScroll({ clientWidth: 800, scrollLeft: 0, scrollWidth: 800 })
    ).toEqual({ atEnd: true, overflows: false });
  });

  it("ignores a one pixel rounding difference", () => {
    expect(
      measureScroll({ clientWidth: 800, scrollLeft: 0, scrollWidth: 801 })
    ).toEqual({ atEnd: true, overflows: false });
  });

  it("reports hidden columns at the start of a wide table", () => {
    expect(
      measureScroll({ clientWidth: 358, scrollLeft: 0, scrollWidth: 983 })
    ).toEqual({ atEnd: false, overflows: true });
  });

  it("reports the end once scrolled all the way", () => {
    expect(
      measureScroll({ clientWidth: 358, scrollLeft: 625, scrollWidth: 983 })
    ).toEqual({ atEnd: true, overflows: true });
  });

  it("treats a fractional last pixel as the end", () => {
    expect(
      measureScroll({ clientWidth: 358, scrollLeft: 624.4, scrollWidth: 983 })
    ).toEqual({ atEnd: true, overflows: true });
  });
});
