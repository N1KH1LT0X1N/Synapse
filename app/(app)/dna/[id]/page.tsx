"use client";

import { useParams } from "next/navigation";
import { NeuralDNA } from "@/components/dna/NeuralDNA";

export default function DNAPage() {
  const params = useParams<{ id: string }>();
  return <NeuralDNA modelId={String(params.id)} />;
}
