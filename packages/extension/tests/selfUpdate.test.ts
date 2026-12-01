import { describe, expect, it } from "vitest";
import { isNewer } from "../src/core/selfUpdate";

describe("isNewer", () => {
  it("compares semver tags with or without v", () => {
    expect(isNewer("v2.3.0", "2.2.0")).toBe(true);
    expect(isNewer("2.2.1", "2.2.0")).toBe(true);
    expect(isNewer("v2.10.0", "2.9.9")).toBe(true);
    expect(isNewer("v2.2.0", "2.2.0")).toBe(false);
    expect(isNewer("v2.1.9", "2.2.0")).toBe(false);
  });
});
