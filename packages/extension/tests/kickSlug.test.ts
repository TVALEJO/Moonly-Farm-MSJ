import { describe, expect, it } from "vitest";
import { kickSlugVariants } from "../src/chatbot/kickSlug";

describe("Kick channel slug variants", () => {
  it("tries Kick's hyphen slug first for names written with underscores", () => {
    expect(kickSlugVariants("LAS_VALIJAS")).toEqual(["las-valijas", "las_valijas", "lasvalijas"]);
  });

  it("accepts a pasted channel URL and keeps simple names as they are", () => {
    expect(kickSlugVariants("https://kick.com/Streamer-Universitario?x=1")[0]).toBe(
      "streamer-universitario",
    );
    expect(kickSlugVariants("xqc")).toEqual(["xqc"]);
    expect(kickSlugVariants("  ")).toEqual([]);
  });
});
