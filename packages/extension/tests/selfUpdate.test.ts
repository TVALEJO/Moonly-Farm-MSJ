import { describe, expect, it } from "vitest";
import { diagnoseUpdate, isNewer } from "../src/core/selfUpdate";

describe("isNewer", () => {
  it("compares semver tags with or without v", () => {
    expect(isNewer("v2.3.0", "2.2.0")).toBe(true);
    expect(isNewer("2.2.1", "2.2.0")).toBe(true);
    expect(isNewer("v2.10.0", "2.9.9")).toBe(true);
    expect(isNewer("v2.2.0", "2.2.0")).toBe(false);
    expect(isNewer("v2.1.9", "2.2.0")).toBe(false);
  });
});

describe("diagnoseUpdate", () => {
  const base = { latest: "2.4.1", current: "2.4.0" };
  it("says there is no helper when Chrome cannot find it", () => {
    expect(
      diagnoseUpdate({
        ...base,
        helperError: "Specified native messaging host not found.",
        filesChanged: false,
      }),
    ).toBe("no-helper");
  });
  it("spots a helper that updated a different folder than the one Chrome loads", () => {
    expect(
      diagnoseUpdate({ ...base, reply: { ok: true, version: "2.4.1" }, filesChanged: false }),
    ).toBe("wrong-folder");
  });
  it("reports a failing helper and stays quiet when the update went through", () => {
    expect(diagnoseUpdate({ ...base, reply: { ok: false }, filesChanged: false })).toBe(
      "helper-failed",
    );
    expect(
      diagnoseUpdate({ ...base, reply: { ok: true, version: "2.4.1" }, filesChanged: true }),
    ).toBeUndefined();
  });
});
