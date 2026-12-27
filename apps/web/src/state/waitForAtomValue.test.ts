import { Atom, AtomRegistry } from "effect/reactivity";
import { expect, it } from "vite-plus/test";
import { waitForAtomValue } from "./waitForAtomValue";

it("releases a superseded navigation without completing a newer one", async () => {
  const registry = AtomRegistry.make();
  const atom = Atom.make(false);
  const read = (signal: AbortSignal) =>
    waitForAtomValue({ registry, atom, signal, predicate: (ready) => ready, timeoutMs: 500 });
  const previous = new AbortController();
  const next = new AbortController();
  const first = read(previous.signal);
  const second = read(next.signal);
  previous.abort();
  expect(await first).toBe(false);
  registry.set(atom, true);
  expect(await second).toBe(true);
  expect(await read(previous.signal)).toBe(false);
  expect(await read(next.signal)).toBe(true);
  registry.dispose();
});
