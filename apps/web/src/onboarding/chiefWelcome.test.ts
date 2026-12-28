import { expect, it } from "vite-plus/test";
import { takeChiefWelcome } from "./chiefWelcome";

it.each([
  ["orca", true, false, true],
  ["orca", false, false, false],
  ["custom", true, false, false],
  ["orca", true, true, false],
] as const)("mode %s, fresh %s, importing %s", (mode, fresh, importing, expected) => {
  const storage = new Map<string, string>();
  if (fresh) storage.set("stardust:welcome-once", "1");
  const client = { getItem: (k: string) => storage.get(k) ?? null, removeItem: (k: string) => storage.delete(k) };
  expect(takeChiefWelcome(client, mode, importing)).toBe(expected);
  expect(takeChiefWelcome(client, "orca", false)).toBe(false);
});
