import { shortId } from "@/lib/orbit/format";

/**
 * The entity an audit row is about: its type, then its id cut in the middle.
 * The full id is in the hover title and in text for screen readers.
 */
export function AuditEntity({
  entityId,
  entityType,
}: {
  entityId: string | null;
  entityType: string;
}) {
  return (
    <>
      <span className="text-base-content/60">{entityType}</span>
      {entityId ? (
        <span className="font-mono text-base-content/60">
          {" / "}
          <span aria-hidden="true" title={entityId}>
            {shortId(entityId)}
          </span>
          <span className="sr-only">{entityId}</span>
        </span>
      ) : null}
    </>
  );
}
