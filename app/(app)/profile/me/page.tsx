"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useWallet } from "@/lib/wallet";

export default function ProfileMeRedirect() {
  const { address } = useWallet();
  const router = useRouter();
  useEffect(() => {
    if (address) router.replace(`/profile/${address}`);
    else router.replace("/login?next=/dashboard");
  }, [address, router]);
  return (
    <div className="flex flex-1 items-center justify-center text-sm text-white/55">
      Resolving your wallet…
    </div>
  );
}
