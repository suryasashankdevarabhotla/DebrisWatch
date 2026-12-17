import { groups, palette, type Group } from "../engine/categories";

export function KeyDot({ group }: { group: Group }) {
  return (
    <i
      className="key-dot"
      aria-hidden="true"
      style={{ backgroundColor: palette[group][1], color: palette[group][1] }}
    />
  );
}
export function CategoryMenu({
  selected,
  counts,
  change,
  close,
}: {
  selected: Set<Group>;
  counts: Record<Group, number>;
  change: (next: Set<Group>) => void;
  close: () => void;
}) {
  const visible = groups.reduce(
    (n, k) => n + (selected.has(k) ? counts[k] : 0),
    0,
  );
  return (
    <section className="category-list">
      <div className="key-actions">
        <strong aria-live="polite">
          {visible.toLocaleString("en-US")} shown
        </strong>
        <button onClick={() => change(new Set(groups))}>Show all</button>
        <button onClick={close}>Done</button>
      </div>
      <p>
        Choose a name to show only that group. Use the checkboxes to combine
        groups.
      </p>
      {groups.map((k) => {
        const on = selected.has(k);
        return (
          <div key={k} className={"key-row" + (on ? " enabled" : "")}>
            <button
              aria-label={"Only " + palette[k][0]}
              disabled={!counts[k]}
              onClick={() => {
                change(new Set([k]));
                close();
              }}
            >
              <KeyDot group={k} />
              <span>{palette[k][0]}</span>
              <small>{counts[k].toLocaleString("en-US")}</small>
            </button>
            <label>
              <input
                type="checkbox"
                aria-label={"Include " + palette[k][0]}
                disabled={on && selected.size === 1}
                checked={on}
                onChange={() => {
                  const next = new Set(selected);
                  if (on) next.delete(k);
                  else next.add(k);
                  change(next);
                }}
              />
            </label>
          </div>
        );
      })}
      <p>
        Each point has one display colour. Mission uses can overlap.
        Non-operational coverage is a dated sample. See Data &amp; sources for
        details.
      </p>
    </section>
  );
}
