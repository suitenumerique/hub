import { useSyncExternalStore } from "react";

/** Whether the page is in front: it shows, in the window that has the focus. */
export const isPageActive = (): boolean =>
  document.visibilityState === "visible" && document.hasFocus();

const subscribe = (onChange: () => void) => {
  window.addEventListener("focus", onChange);
  window.addEventListener("blur", onChange);
  document.addEventListener("visibilitychange", onChange);
  return () => {
    window.removeEventListener("focus", onChange);
    window.removeEventListener("blur", onChange);
    document.removeEventListener("visibilitychange", onChange);
  };
};

export const usePageActive = (): boolean =>
  useSyncExternalStore(subscribe, isPageActive, () => true);
