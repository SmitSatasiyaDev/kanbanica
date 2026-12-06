import { storage } from "@/lib/storage";

// Storage deletes fired at once. Shared by every storage-first sweep.
export const STORAGE_DELETE_BATCH = 50;

// A file that is already gone counts as cleaned up; any other error is real.
// (files-sdk's fs driver and S3 deletes don't throw for missing keys, but a
// provider may surface FilesError code "NotFound".)
export function isMissingFileError(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    (err as { code?: unknown }).code === "NotFound"
  );
}

// Storage-first sweep of attachment rows. Deletes each row's storage object and
// returns the ids whose object is gone (deleted, or already missing): only
// those rows may be deleted. A row whose storage delete failed stays, so the
// object is not orphaned with no row left to find it. The failure is logged and
// never thrown: a storage outage must not fail an edit that already committed.
export async function deleteAttachmentFiles(
  rows: { id: string; fileUrl: string }[]
): Promise<string[]> {
  const removable: string[] = [];
  // Batches keep a large sweep from firing thousands of storage calls at once.
  for (let start = 0; start < rows.length; start += STORAGE_DELETE_BATCH) {
    const batch = rows.slice(start, start + STORAGE_DELETE_BATCH);
    const results = await Promise.allSettled(
      // An async callback turns a synchronous throw into a rejection for that row.
      batch.map(async (row) => storage.delete(row.fileUrl))
    );
    results.forEach((result, i) => {
      if (result.status === "fulfilled" || isMissingFileError(result.reason)) {
        removable.push(batch[i].id);
        return;
      }
      console.error(
        `[storage] could not delete attachment ${batch[i].id}; keeping its row`,
        result.reason
      );
    });
  }
  return removable;
}
