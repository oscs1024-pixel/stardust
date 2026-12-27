import { create } from "zustand";

/**
 * True once the window material is on and the page has turned see-through; liteGlass.ts sets it.
 * Kept apart so a component can read it without loading settings and theme code with it.
 */
export const useLiteGlassActive = create<boolean>(() => false);
