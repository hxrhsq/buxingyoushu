import { auxiliaryLookupNotice } from "@/lib/verification-view";
import type { RestSpotLookup, ToiletLookup } from "@/lib/types";

export function AuxiliaryLookupNotices({
  toilets,
  restSpots,
  large = false,
}: {
  toilets?: ToiletLookup | null;
  restSpots?: RestSpotLookup | null;
  large?: boolean;
}) {
  const notes = [
    auxiliaryLookupNotice("无障碍厕所", toilets),
    auxiliaryLookupNotice("沿途休息点", restSpots),
  ].filter((note): note is string => Boolean(note));
  if (!notes.length) return null;

  return (
    <div
      className={`mt-2 space-y-1 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-amber-900 ${large ? "text-base" : "text-[11px]"}`}
      data-testid="auxiliary-lookup-notices"
      role="status"
    >
      {notes.map((note) => <p key={note}>{note}</p>)}
    </div>
  );
}
