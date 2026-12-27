/** Only the initial window of a verified blank installation receives this ticket. */
export function takeChiefWelcome(storage: Pick<Storage, "getItem" | "removeItem">, mode: string, importing: boolean) {
  try {
    const key = "stardust:welcome-once";
    if (storage.getItem(key) !== "1") return false;
    storage.removeItem(key);
    return mode === "orca" && !importing;
  } catch {
    return false;
  }
}
