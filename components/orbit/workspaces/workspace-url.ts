// The admin workspace API URL for an id taken from the route. The id is encoded
// so a crafted `%2F` id cannot reach another /api/admin path (the DELETE below
// it is the sensitive one).
export function workspaceApiUrl(id: string): string {
  return `/api/admin/workspaces/${encodeURIComponent(id)}`;
}
