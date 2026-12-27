import * as Electron from "electron";

/**
 * The macOS window material behind the page ("lite glass"). The page decides when to ask; this
 * refuses whenever a see-through window could not be read, and leaves other windows alone.
 */
const glassWindows = new WeakSet<Electron.BrowserWindow>();

export function solidWindowColor(shouldUseDarkColors: boolean): string {
  return shouldUseDarkColors ? "#000000" : "#ffffff";
}

export function windowGlassAllowed(platform: NodeJS.Platform): boolean {
  return (
    platform === "darwin" &&
    !Electron.nativeTheme.prefersReducedTransparency &&
    !Electron.nativeTheme.shouldUseHighContrastColors
  );
}

/** Returns what the window shows afterwards. */
export function setWindowGlass(
  window: Electron.BrowserWindow,
  enabled: boolean,
  options: { readonly platform: NodeJS.Platform; readonly solidColor: string },
): boolean {
  if (enabled && windowGlassAllowed(options.platform)) {
    // Appearance sync can repeat without a material change. Recheck accessibility first.
    if (glassWindows.has(window)) return true;
    // Material first, then see-through: there is never a clear window with nothing behind it.
    window.setVibrancy("under-window");
    window.setBackgroundColor("#00000000");
    glassWindows.add(window);
    return true;
  }
  if (glassWindows.delete(window)) {
    window.setBackgroundColor(options.solidColor);
    window.setVibrancy(null);
  }
  return false;
}

/** For theme and accessibility changes: true when the window stays see-through. */
export function keepWindowGlass(
  window: Electron.BrowserWindow,
  platform: NodeJS.Platform,
  solidColor: string,
): boolean {
  return glassWindows.has(window) && setWindowGlass(window, true, { platform, solidColor });
}
