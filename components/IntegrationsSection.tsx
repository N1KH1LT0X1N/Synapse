"use client";

import { FeatureSplitSection } from "./FeatureSplitSection";

export function IntegrationsSection() {
  return (
    <FeatureSplitSection
      variant="integrations"
      eyebrow="Integrations"
      title="Integration with existing ML networks."
      mutedWord="networks."
      description="Connect Synapse to existing ML pipelines, inference runtimes and on-chain payment rails without rewriting your stack."
      cta={{ label: "Get Started" }}
    />
  );
}
