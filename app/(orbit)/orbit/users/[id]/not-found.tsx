"use client";

import { OrbitFetchError } from "@/components/orbit/orbit-fetcher";
import { OrbitLoadError } from "@/components/orbit/orbit-load-error";
import { OrbitPageHeader } from "@/components/orbit/orbit-page-header";

// The page calls notFound() for an id that matches no account. Without this
// file Next shows the app-wide "Page not found" card, whose only action goes
// to the site home. This keeps the admin in Orbit with a way back to the list.
export default function OrbitUserNotFound() {
  return (
    <div>
      <OrbitPageHeader eyebrow="People" title="User not found" />
      <OrbitLoadError
        backHref="/orbit/users"
        backLabel="Back to users"
        error={new OrbitFetchError(404)}
      />
    </div>
  );
}
