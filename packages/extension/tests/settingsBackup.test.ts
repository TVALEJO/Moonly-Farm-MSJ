import { beforeEach, describe, expect, it, vi } from "vitest";

// chrome.storage en memoria. `sync` rechaza la escritura entera, como Chrome, si un
// elemento pasa de QUOTA_BYTES_PER_ITEM (bytes de la clave + JSON.stringify(valor)).
const areas = vi.hoisted(() => {
  const bytes = (s: string) => new TextEncoder().encode(s).length;
  const makeArea = (perItemLimit?: number) => {
    const data = new Map<string, unknown>();
    return {
      data,
      async get(keys: string | string[]) {
        const list = typeof keys === "string" ? [keys] : keys;
        return Object.fromEntries(list.filter((k) => data.has(k)).map((k) => [k, data.get(k)]));
      },
      async set(items: Record<string, unknown>) {
        if (perItemLimit !== undefined)
          for (const [k, v] of Object.entries(items))
            if (bytes(k) + bytes(JSON.stringify(v)) > perItemLimit)
              throw new Error(`QUOTA_BYTES_PER_ITEM quota exceeded (${k})`);
        for (const [k, v] of Object.entries(items)) data.set(k, v);
      },
      async remove(keys: string | string[]) {
        for (const k of typeof keys === "string" ? [keys] : keys) data.delete(k);
      },
    };
  };
  return { local: makeArea(), sync: makeArea(8192) };
});

vi.mock("wxt/browser", () => ({ browser: { storage: areas } }));

import { SYNC_ITEM_BYTES, readBackup, splitForSync, writeBackup } from "../src/core/settingsBackup";

const bytes = (s: string) => new TextEncoder().encode(s).length;

describe("splitForSync", () => {
  it("keeps every chunk's JSON under the byte budget and rejoins exactly", () => {
    // Texto que antes rompía la cuota: muchas comillas (se escapan) y acentos (2 bytes).
    const text = JSON.stringify({
      juegos: Array.from({ length: 900 }, (_, i) => `jüego-${i}`),
      persona: "Eres un fan del canal, ñoño y con buena onda 🎮".repeat(40),
    });
    const parts = splitForSync(text, 1000);
    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts) expect(bytes(JSON.stringify(part))).toBeLessThanOrEqual(1000);
    expect(parts.join("")).toBe(text);
  });

  it("never splits an emoji's surrogate pair", () => {
    const parts = splitForSync("🎮".repeat(50), 10);
    for (const part of parts) expect(part).toBe("🎮".repeat([...part].length));
    expect(parts.join("")).toBe("🎮".repeat(50));
  });
});

describe("writeBackup", () => {
  beforeEach(() => {
    areas.local.data.clear();
    areas.sync.data.clear();
  });

  it("backs up large settings with quotes and accents within Chrome's per-item quota", async () => {
    // Unos 7000 caracteres de JSON con muchas comillas: con el troceo por
    // caracteres de antes, el primer trozo superaba los 8192 bytes y Chrome
    // rechazaba el respaldo en silencio.
    const channels = Array.from({ length: 1200 }, (_, i) => `c${i}`);
    const local = {
      "kac.channels": channels,
      "kac.persona": "Eres un fan habitual del canal, gracioso y con buena onda.",
      "kac.language": "español latinoamericano neutro, qué crack, se pasó",
    };
    await areas.local.set(local);
    expect(JSON.stringify(local).length).toBeGreaterThan(7000);

    await expect(writeBackup()).resolves.toBeUndefined();

    for (const [k, v] of areas.sync.data)
      expect(bytes(k) + bytes(JSON.stringify(v))).toBeLessThanOrEqual(SYNC_ITEM_BYTES);
    expect(await readBackup()).toEqual(local);
  });

  it("removes stale chunks when the backup shrinks", async () => {
    await areas.local.set({ "kac.channels": Array.from({ length: 3000 }, (_, i) => `canal${i}`) });
    await writeBackup();
    const before = [...areas.sync.data.keys()].filter((k) => /^backup:\d+$/.test(k)).length;
    expect(before).toBeGreaterThan(1);

    await areas.local.set({ "kac.channels": ["solo"] });
    await writeBackup();
    const after = [...areas.sync.data.keys()].filter((k) => /^backup:\d+$/.test(k));
    expect(after).toEqual(["backup:0"]);
    expect(await readBackup()).toEqual({ "kac.channels": ["solo"] });
  });
});
