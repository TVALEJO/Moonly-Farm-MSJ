// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LOGO_PINK, WelcomeIntro } from "../../popup-ui/src/welcomeIntro";

let root: Root | undefined;
afterEach(() => {
  if (root) act(() => root?.unmount());
  root = undefined;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("WelcomeIntro", () => {
  it("uses the logo's pink, changes the language and closes on start", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    HTMLCanvasElement.prototype.getContext = vi.fn(() => null) as never;
    document.body.innerHTML = "<div id=app></div>";
    const onDone = vi.fn();
    const onLanguageChange = vi.fn();
    await act(async () => {
      root = createRoot(document.getElementById("app")!);
      root.render(
        <WelcomeIntro
          language="browser"
          browserLanguage="es-CO"
          onLanguageChange={onLanguageChange}
          onDone={onDone}
        />,
      );
    });
    expect(LOGO_PINK).toBe("#E51F4F");
    const intro = document.querySelector("[data-welcome-intro]")!;
    expect(intro.textContent).toContain("Moonly");
    expect(intro.textContent).toContain("Empezar");

    const select = document.querySelector<HTMLSelectElement>("[data-welcome-language]")!;
    await act(async () => {
      select.value = "en";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(onLanguageChange).toHaveBeenCalledWith("en");

    vi.useFakeTimers();
    await act(async () => {
      document.querySelector<HTMLElement>("[data-welcome-start]")!.click();
      vi.runAllTimers();
    });
    expect(onDone).toHaveBeenCalledTimes(1);
  });
});
