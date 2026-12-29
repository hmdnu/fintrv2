import { vi } from "vitest";
import { THEME_MEDIA_QUERY } from "@/lib/theme";

type MediaListener = () => void;

export function mockMatchMedia(
  matches: boolean,
  colorScheme: "light" | "dark" = "light",
): { setDark(dark: boolean): void } {
  let dark = colorScheme === "dark";
  const listeners = new Map<string, Set<MediaListener>>();

  function listenersFor(query: string): Set<MediaListener> {
    const existing = listeners.get(query);
    if (existing) return existing;
    const created = new Set<MediaListener>();
    listeners.set(query, created);
    return created;
  }

  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => {
      const queryListeners = listenersFor(query);
      return {
        get matches() {
          return query === THEME_MEDIA_QUERY ? dark : matches;
        },
        media: query,
        onchange: null,
        addEventListener: (_type: string, listener: MediaListener) => {
          queryListeners.add(listener);
        },
        removeEventListener: (_type: string, listener: MediaListener) => {
          queryListeners.delete(listener);
        },
        addListener: (listener: MediaListener) => queryListeners.add(listener),
        removeListener: (listener: MediaListener) =>
          queryListeners.delete(listener),
        dispatchEvent: () => false,
      } as unknown as MediaQueryList;
    }),
  );

  return {
    setDark(nextDark: boolean) {
      if (dark === nextDark) return;
      dark = nextDark;
      for (const listener of listeners.get(THEME_MEDIA_QUERY) ?? []) {
        listener();
      }
    },
  };
}
