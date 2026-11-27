import { useSyncExternalStore } from "react";

const ua = navigator.userAgent;
export const isAndroid = /Android/i.test(ua);
export const isIOS = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
export const isMobile = isAndroid || isIOS;
export const isMac = !isIOS && /Macintosh|Mac OS X/i.test(ua);
export const isWindows = /Windows/i.test(ua);
export const isLinux = !isMobile && !isMac && !isWindows;
export const isDesktop = !isMobile;
export const os = isAndroid ? "android" : isIOS ? "ios" : isMac ? "macos" : isWindows ? "windows" : "linux";

/** Custom (non-native) window controls are only drawn on Windows, where the window is undecorated. */
export const hasCustomChrome = isWindows;

/** Native design language: Fluent (Windows, Linux), Material 3 Expressive (Android), Liquid Glass (iOS, macOS). */
export type UiKind = "fluent" | "material" | "glass";
const nativeUi: UiKind = isAndroid ? "material" : isIOS || isMac ? "glass" : "fluent";
const override = (() => {
  try {
    const v = localStorage.getItem("dm.ui");
    return v === "fluent" || v === "material" || v === "glass" ? v : null;
  } catch {
    return null;
  }
})();
export const ui: UiKind = override ?? nativeUi;
export const isMaterial = ui === "material";
export const isGlass = ui === "glass";
export const isFluent = ui === "fluent";

export function initPlatform() {
  const root = document.documentElement;
  root.dataset.os = os;
  root.dataset.ui = ui;
  root.classList.toggle("mobile", isMobile);
}

export type Layout = "phone" | "tablet" | "desktop";

const phoneQ = window.matchMedia("(max-width: 719px)");
const tabletQ = window.matchMedia("(max-width: 1023px)");
const layoutNow = (): Layout => (phoneQ.matches ? "phone" : tabletQ.matches || isMobile ? "tablet" : "desktop");

function subscribe(cb: () => void) {
  phoneQ.addEventListener("change", cb);
  tabletQ.addEventListener("change", cb);
  return () => {
    phoneQ.removeEventListener("change", cb);
    tabletQ.removeEventListener("change", cb);
  };
}

/** phone < 720px, tablet < 1024px, desktop otherwise. Reacts to window resize and rotation. */
export function useLayout(): Layout {
  return useSyncExternalStore(subscribe, layoutNow);
}

export const useIsPhone = () => useLayout() === "phone";
export const useIsCompact = () => useLayout() !== "desktop";
