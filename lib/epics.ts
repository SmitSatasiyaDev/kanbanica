// Epic types and limits shared with client code. Pure: no database import, so
// a client component can `import type` from here without pulling the service.

// An epic as a member card shows it: its number and title.
export type EpicRef = { id: string; seqNumber: number; title: string };

// Live, non-archived members of an epic. `total` and `closed` count the members
// in projects the viewer can open; `hiddenCount` counts the rest.
export type EpicProgress = {
  total: number;
  closed: number;
  hiddenCount: number;
};

export type EpicMember = {
  id: string;
  seqNumber: number;
  title: string;
  status: { name: string; color: string; type: string } | null;
  projectId: string;
  // The project's name. Members are already limited to projects the viewer
  // can open, so this never names one they can't.
  projectName: string;
};

// The task detail lists at most this many members; the rest are paged through
// `list_tasks({ epicId })`.
export const EPIC_MEMBERS_CAP = 200;

export const EPIC_SEARCH_DEFAULT_LIMIT = 20;
export const EPIC_SEARCH_MAX_LIMIT = 50;
