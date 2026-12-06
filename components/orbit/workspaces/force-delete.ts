/** True only when the typed text is exactly the workspace name (no trimming, no case folding). */
export function canForceDelete(typed: string, name: string): boolean {
  return name.length > 0 && typed === name;
}
