import type { OrgBot } from "@t3tools/contracts";

import { useLiteGlassActive } from "../../liteGlassActive";
import { AssistantAvatar, useAssistantMascotStates } from "../workdesk/AssistantAvatar";

/**
 * Lite glass: the assistant whose conversation this is sits in a drop on the composer's top
 * edge. The path is a 24px circle rising 18px out of the card, filleted 12px into it.
 */
const DROP = "M0.82 19A12 12 0 0 0 11.22 13A24 24 0 0 1 52.78 13A12 12 0 0 0 63.18 19";

export function ComposerPerch({ bot }: { readonly bot: OrgBot }) {
  return useLiteGlassActive() ? <Perch bot={bot} /> : null;
}

function Perch({ bot }: { readonly bot: OrgBot }) {
  const states = useAssistantMascotStates();
  return (
    <div data-composer-perch="" aria-hidden="true">
      <svg width="64" height="20" viewBox="0 0 64 20">
        <path d={`${DROP}L63.18 20L0.82 20Z`} />
        <path d={DROP} />
      </svg>
      <span data-composer-perch-figure="">
        <AssistantAvatar bot={bot} state={states.get(bot.id)} size={34} />
      </span>
    </div>
  );
}
