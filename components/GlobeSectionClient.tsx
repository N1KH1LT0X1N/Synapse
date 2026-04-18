"use client";

import dynamic from "next/dynamic";

const GlobeSection = dynamic(
  () => import("./GlobeSection").then((m) => m.GlobeSection),
  { ssr: false }
);

export function GlobeSectionClient() {
  return <GlobeSection />;
}
