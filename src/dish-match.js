export function matchesDish(name, query) {
  const words = new Set(name.toLowerCase().match(/[a-z]+/g));
  return (
    !query ||
    query
      .toLowerCase()
      .split(/\s+/)
      .every((w) => words.has(w))
  );
}
