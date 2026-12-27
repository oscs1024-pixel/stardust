import { expect, it } from "vite-plus/test";
import { documentSurface, surfaceMarker } from "./documentSurface";

function fixture() {
  const attributes = new Set<string>();
  const element = {
    setAttribute: (name: string) => attributes.add(name),
    removeAttribute: (name: string) => attributes.delete(name),
  } as unknown as HTMLElement;
  return { attributes, element };
}

it("holds the marker through overlapping portals and isolates windows", () => {
  const mark = documentSurface("data-open");
  const a = fixture();
  const b = fixture();
  const first = { ownerDocument: { documentElement: a.element } } as HTMLElement;
  const second = { ownerDocument: { documentElement: b.element } } as HTMLElement;
  const leave = mark(first);
  const reopen = mark(first);
  const other = mark(second);
  leave?.();
  expect(a.attributes.has("data-open")).toBe(true);
  reopen?.();
  expect(a.attributes.size).toBe(0);
  expect(b.attributes.has("data-open")).toBe(true);
  other?.();
  expect(b.attributes.size).toBe(0);
});

it("clears only its own layout state on a shared canvas", () => {
  const { element, attributes } = fixture();
  const release = surfaceMarker("data-panel")(element);
  const dock = surfaceMarker("data-dock")(element);
  release?.();
  expect([...attributes]).toEqual(["data-dock"]);
  dock?.();
  expect(attributes.size).toBe(0);
});
