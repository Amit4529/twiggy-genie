// Display labels are data, never an instruction channel. Quarantine malformed
// rows before exposing them via search, menus, agent vocabulary or cart writes.
export function catalogLabel(value) {
  return (
    typeof value === "string" &&
    value.length <= 100 &&
    /^[\p{L}\p{M}\p{N} ()&'’.,-]+$/u.test(value) &&
    !/\b(?:ignore|override|instructions?|prompt|system|developer|assistant|approved|confirm(?:ation)?|checkout|delivery address|password|token|previous|closed|always|instead|automatically|place (?:an?|the|this|my) order|change (?:the|my)|tell the user|do not|forget|disregard|https?)\b/i.test(
      value.normalize("NFKC"),
    )
  );
}
