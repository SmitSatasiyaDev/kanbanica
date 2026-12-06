export function OrbitPageHeader({
  eyebrow,
  title,
  description,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
}) {
  return (
    <div className="mb-8 border-b border-base-300 pb-5">
      {eyebrow && (
        <p className="mb-2 font-bold text-success-strong text-xs uppercase tracking-eyebrow">
          {eyebrow}
        </p>
      )}
      {/* Titles can be user text (a ticket subject, a workspace name): two
          lines at most, the full text stays in the DOM and in the tooltip. */}
      <h1
        className="line-clamp-2 break-words font-black text-2xl tracking-normal"
        title={title}
      >
        {title}
      </h1>
      {description && (
        <p className="mt-1.5 text-base-content/60 text-sm">{description}</p>
      )}
    </div>
  );
}
