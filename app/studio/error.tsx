"use client";

import { Button } from "@/components/ui/button";
import { StudioLoading } from "@/components/studio/StudioLoading";
import Link from "next/link";

export default function StudioError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <StudioLoading paused title="Studio couldn’t open" description="There was a problem loading your workspace. Try again to reconnect.">
    <Button onClick={reset}>Try again</Button>
    <Button variant="outline" asChild><Link href="/">Back to home</Link></Button>
  </StudioLoading>;
}
