import { createFileRoute } from "@tanstack/react-router";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { readThreadShell } from "../state/entities";
import { environmentThreadShells, environmentThreadStateAtom } from "../state/threads";
import { waitForAtomValue } from "../state/waitForAtomValue";
import { resolveThreadRouteRef } from "../threadRoutes";

// The _chat layout owns ChatView so draft promotion keeps it mounted.
export const Route = createFileRoute("/_chat/$environmentId/$threadId")({
  // Keep the current route painted while a cold, listed conversation gets its
  // first projection. Never prefetch on hover or hold error/offline handling.
  loader: ({ params, preload, abortController }) => {
    if (preload) return;
    const ref = resolveThreadRouteRef(params);
    if (
      !ref ||
      appAtomRegistry.get(environmentThreadShells.hiddenThreadKeysAtom).has(threadKey(ref))
    )
      return;
    const shell = readThreadShell(ref);
    if (!shell || shell.deletedAt != null) return;
    const atom = environmentThreadStateAtom(ref.environmentId, ref.threadId);
    return waitForAtomValue({
      registry: appAtomRegistry,
      atom,
      predicate: (result) =>
        AsyncResult.isFailure(result) ||
        (AsyncResult.isSuccess(result) &&
          (Option.isSome(result.value.data) ||
            Option.isSome(result.value.error) ||
            result.value.status === "deleted")),
      signal: abortController.signal,
      timeoutMs: 250,
    });
  },
  component: () => null,
});
