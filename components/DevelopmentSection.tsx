"use client";

import { FeatureSplitSection } from "./FeatureSplitSection";

export function DevelopmentSection() {
  return (
    <FeatureSplitSection
      variant="development"
      reverse
      eyebrow="Development"
      title="Developing AI infrastructure for business."
      mutedWord="business."
      description="Many ML platforms are complex and have a steep learning curve, discouraging new teams from entering the space. Synapse abstracts the hard parts."
      bullets={[
        "On-chain attestation acts as the backbone for model provenance.",
        "Self-executing contracts settle inference payments on each call.",
        "Distributed compute nodes scale horizontally with demand.",
      ]}
    />
  );
}
