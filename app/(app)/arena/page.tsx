import { BattleArena } from "@/components/arena/BattleArena";
import { ConnectGate } from "@/components/app-shell/ConnectGate";

export const metadata = { title: "Battle Arena · Synapse" };

export default function ArenaPage() {
  return (
    <ConnectGate title="Wallet required to enter the arena">
      <BattleArena />
    </ConnectGate>
  );
}
