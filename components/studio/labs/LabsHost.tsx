"use client";

// Mounts the recorder and the two labs for the whole Studio. Each is loaded only when it is first needed: the labs hold canvases,
// filters and image code the Studio does not need until someone opens one. Once opened a lab stays mounted (closed), so its
// choices are still there the next time.

import dynamic from "next/dynamic";
import { useLabs } from "@/lib/studio/labs";

const RecorderHost = dynamic(() => import("@/components/studio/recorder/RecorderHost").then((m) => m.RecorderHost), { ssr: false });
const SignalLab = dynamic(() => import("@/components/studio/signal/SignalLab").then((m) => m.SignalLab), { ssr: false });
const ImageLab = dynamic(() => import("@/components/studio/imagelab/ImageLab").then((m) => m.ImageLab), { ssr: false });

export function LabsHost({ projectId }: { projectId: string }) {
  const signalOpen = useLabs((s) => s.signalDatasetId !== null);
  const imageOpen = useLabs((s) => s.image !== null);
  const signalSeen = useLabs((s) => s.signalSeen);
  const imageSeen = useLabs((s) => s.imageSeen);
  return (
    <>
      {/* Always there: a recording left behind by a closed tab is offered when the project opens. */}
      <RecorderHost projectId={projectId} />
      {(signalOpen || signalSeen) && <SignalLab />}
      {(imageOpen || imageSeen) && <ImageLab />}
    </>
  );
}
