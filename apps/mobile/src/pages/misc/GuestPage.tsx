import type { Session } from "@hotel/client-core";
import { GuestAiSurface } from "../../GuestAiSurface";

export function GuestPage(props: { session: Session }) {
  return <GuestAiSurface session={props.session} onLogout={() => undefined} />;
}
