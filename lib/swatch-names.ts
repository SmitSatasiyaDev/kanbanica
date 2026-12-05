// Names for the color swatches of the project pickers (onboarding and Create
// project), so a swatch button has an accessible name. Pure and client-safe.

const SWATCH_NAMES: Record<string, string> = {
  "#6366f1": "Indigo",
  "#3b82f6": "Blue",
  "#0ea5e9": "Sky blue",
  "#06b6d4": "Cyan",
  "#14b8a6": "Teal",
  "#22c55e": "Green",
  "#eab308": "Yellow",
  "#f59e0b": "Amber",
  "#f97316": "Orange",
  "#ef4444": "Red",
  "#ec4899": "Pink",
  "#8b5cf6": "Violet",
  "#6b7280": "Gray",
};

/** The accessible name of a swatch: "Color: Blue". An unknown color uses its hex value. */
export function swatchLabel(hex: string): string {
  return `Color: ${SWATCH_NAMES[hex.toLowerCase()] ?? hex.toUpperCase()}`;
}
