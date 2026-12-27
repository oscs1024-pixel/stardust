import "../../index.css";
import { createRef } from "react";
import { describe, expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { requestConfirmDialog, resetConfirmDialogForTests } from "~/confirmDialog";
import { act, render } from "../../../test/render";
import { ConfirmDialogHost } from "../ConfirmDialogHost";
import { Button } from "./button";
import {
  Dialog,
  DialogAction,
  DialogClose,
  DialogPopup,
  DialogTitle,
  DialogTrigger,
} from "./dialog";

describe("dialog initial focus", () => {
  it.each([
    { label: "generic", options: undefined, focused: "Cancel", confirmed: false },
    { label: "opt-in", options: { initialFocus: "confirm" }, focused: "Confirm", confirmed: true },
  ] as const)(
    "focuses $focused for a $label confirmation",
    async ({ options, focused, confirmed }) => {
      resetConfirmDialogForTests();
      await using _screen = await render(<ConfirmDialogHost />);
      let confirmation: Promise<boolean> | undefined;
      await act(() => {
        confirmation = requestConfirmDialog("Continue?", options);
      });

      await expect.element(page.getByRole("button", { name: focused, exact: true })).toHaveFocus();
      await userEvent.keyboard("{Enter}");
      await expect(confirmation).resolves.toBe(confirmed);
    },
  );

  it.each([undefined, "confirm"] as const)(
    "gives a destructive confirmation no default key (initialFocus %s)",
    async (initialFocus) => {
      resetConfirmDialogForTests();
      await using _screen = await render(<ConfirmDialogHost />);
      let answered = false;
      await act(() => {
        void requestConfirmDialog("Delete the thread?", {
          variant: "destructive",
          confirmLabel: "Delete thread",
          ...(initialFocus ? { initialFocus } : {}),
        })?.then(() => {
          answered = true;
        });
      });

      await expect.element(page.getByRole("alertdialog")).toHaveFocus();
      await expect
        .element(page.getByRole("button", { name: "Delete thread", exact: true }))
        .toBeVisible();
      await userEvent.keyboard("{Enter}");
      expect(answered).toBe(false);
      await userEvent.keyboard("{Escape}");
      await expect.poll(() => answered).toBe(true);
    },
  );

  it("focuses the dialog action and keeps the caller's popup ref", async () => {
    const popup = createRef<HTMLDivElement>();
    await using _screen = await render(
      <Dialog>
        <DialogTrigger>Open retry</DialogTrigger>
        <DialogPopup ref={popup}>
          <DialogTitle>Import failed</DialogTitle>
          <DialogClose>Cancel</DialogClose>
          <DialogAction>Try again</DialogAction>
        </DialogPopup>
      </Dialog>,
    );
    await act(() => page.getByRole("button", { name: "Open retry" }).element().focus());
    await userEvent.keyboard("{Enter}");

    await expect.element(page.getByRole("button", { name: "Try again" })).toHaveFocus();
    expect(popup.current).toBe(page.getByRole("dialog").element());
  });

  it.each(["disabled action", "caller initialFocus"] as const)(
    "falls back to Cancel for a %s",
    async (reason) => {
      const cancel = createRef<HTMLButtonElement>();
      await using _screen = await render(
        <Dialog defaultOpen>
          <DialogPopup {...(reason === "caller initialFocus" ? { initialFocus: cancel } : {})}>
            <DialogTitle>Install update?</DialogTitle>
            <DialogClose ref={cancel} render={<Button variant="outline" />}>
              Cancel
            </DialogClose>
            <DialogAction disabled={reason === "disabled action"}>Install</DialogAction>
          </DialogPopup>
        </Dialog>,
      );

      await expect.element(page.getByRole("button", { name: "Cancel", exact: true })).toHaveFocus();
    },
  );

  it("focuses the popup instead of the action when opened by touch", async () => {
    await using _screen = await render(
      <Dialog>
        <DialogTrigger>Open installer</DialogTrigger>
        <DialogPopup>
          <DialogTitle>Install relay client</DialogTitle>
          <DialogClose>Cancel</DialogClose>
          <DialogAction>Install</DialogAction>
        </DialogPopup>
      </Dialog>,
    );

    const trigger = page.getByRole("button", { name: "Open installer" }).element();
    await act(() => {
      trigger.dispatchEvent(
        new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" }),
      );
      trigger.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerType: "touch" }));
      trigger.dispatchEvent(
        new PointerEvent("click", { bubbles: true, pointerType: "touch", detail: 1 }),
      );
    });

    await expect.element(page.getByRole("dialog")).toHaveFocus();
  });
});

it.each(["Cancel", "Confirm"])("accepts %s over a draggable title bar", async (label) => {
  resetConfirmDialogForTests();
  await using _screen = await render(<>
    <div style={{ position: "fixed", inset: 0 }} ref={(node) => {
      node?.style.setProperty("-webkit-app-region", "drag");
    }} />
    <ConfirmDialogHost />
  </>);
  let result: Promise<boolean> | undefined;
  await act(() => { result = requestConfirmDialog("Continue?"); });
  const button = page.getByRole("button", { name: label, exact: true });
  await expect.element(button).toBeVisible();
  const viewport = document.querySelector('[data-slot="alert-dialog-viewport"]')!;
  expect(viewport.classList.contains("[-webkit-app-region:no-drag]")).toBe(true);
  if (CSS.supports("-webkit-app-region", "no-drag")) {
    expect(getComputedStyle(viewport).getPropertyValue("-webkit-app-region")).toBe("no-drag");
  }
  await button.click();
  await expect(result).resolves.toBe(label === "Confirm");
});
