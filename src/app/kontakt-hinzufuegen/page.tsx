import {
  createPairingInviteAction,
  getPairingStatusAction,
  publishTabletDeviceKeyAction,
} from "@/app/actions/chat-e2ee";
import { PairingCodeScreen } from "@/components/chat/pairing-code-screen";

// Senior-facing, per docs/product-boundaries.md: the task is "let someone
// join my chat", and it is a single guided action with one choice. Nothing
// here edits a profile or uploads anything, so it needs no caregiver gate.
export default function KontaktHinzufuegenPage() {
  return (
    <main className="page">
      <h1>Kontakt hinzufügen</h1>
      <PairingCodeScreen
        createInviteAction={createPairingInviteAction}
        publishDeviceKeyAction={publishTabletDeviceKeyAction}
        getStatusAction={getPairingStatusAction}
      />
    </main>
  );
}
