// The On / Off badge on the Orbit settings cards. The word carries the state
// and the dot only adds colour, so the text stays at body contrast on every
// theme (success and warning text on their own pale tint measured 2.8:1).
export function OnOffBadge({ on }: { on: boolean }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-md bg-base-200 px-1.5 py-0.5 font-medium text-base-content text-xs">
      <span
        aria-hidden="true"
        className={`size-1.5 rounded-full ${on ? "bg-success" : "bg-warning"}`}
      />
      {on ? "On" : "Off"}
    </span>
  );
}
