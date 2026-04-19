"use client";

import { Globe, Layers } from "lucide-react";
import { FeatureSplitSection } from "./FeatureSplitSection";

export function SecuritySection() {
  return (
    <FeatureSplitSection
      variant="security"
      eyebrow="Security"
      title="Most secured AI model marketplace."
      mutedWord="marketplace."
      description="End-to-end cryptographic guarantees from upload to inference. Every weight, every call, every payout is verifiable on-chain."
      subFeatures={[
        {
          icon: Globe,
          title: "Network Security",
          description:
            "Zero-knowledge proofs verify inference correctness without exposing model weights.",
        },
        {
          icon: Layers,
          title: "Ethical Conduct",
          description:
            "Transparent provenance and royalty routing for every derivative model.",
        },
      ]}
    />
  );
}
