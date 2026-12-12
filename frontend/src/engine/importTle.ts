// Inspect a file locally. The backend performs full orbital validation on submit.
export function importTle(text: string) {
  const lines = text
    .replace(/^\uFEFF/, "")
    .split(/\r\n?|\n/)
    .filter((line) => line.trim());
  const entries: { name: string; a: string; b: string }[] = [];
  const ids = new Set<string>();
  for (let i = 0; i < lines.length;) {
    const label = lines[i].startsWith("1 ")
      ? ""
      : lines[i++].replace(/^0 /, "").trim();
    const a = lines[i++],
      b = lines[i++];
    for (const [j, line] of [a, b].entries()) {
      if (
        !line ||
        line.length !== 69 ||
        !line.startsWith(String(j + 1) + " ")
      ) {
        throw Error(
          "Object " +
            (entries.length + 1) +
            " needs two complete 69-character TLE lines.",
        );
      }
      const sum = [...line.slice(0, 68)].reduce(
        (n, c) => n + (c === "-" ? 1 : Number(c) || 0),
        0,
      );
      if (String(sum % 10) !== line[68])
        throw Error(
          "Check the checksum on object " +
            (entries.length + 1) +
            ", line " +
            (j + 1) +
            ".",
        );
    }
    const id = a.slice(2, 7).trim();
    if (!/^\d+$/.test(id) || id !== b.slice(2, 7).trim())
      throw Error("Each pair needs the same numeric NORAD ID.");
    if (ids.has(id))
      throw Error(
        "Repeated NORAD ID " + id + ". Choose one record per satellite.",
      );
    ids.add(id);
    entries.push({ name: label || "NORAD " + id, a, b });
  }
  if (!entries.length) throw Error("Choose a file containing TLE records.");
  const [first, ...others] = entries;
  return {
    first,
    rest: others.map((x) => [x.name, x.a, x.b].join("\n")).join("\n"),
    count: entries.length,
  };
}
