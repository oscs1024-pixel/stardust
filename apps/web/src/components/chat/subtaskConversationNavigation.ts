import type { ScopedThreadRef } from "@t3tools/contracts";

declare module "@tanstack/react-router" {
  interface HistoryState {
    subtaskConversationParent?: ScopedThreadRef;
  }
}
