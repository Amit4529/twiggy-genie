export class Problem extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}
export function check(ok, code, message, status) {
  if (!ok) throw new Problem(code, message, status);
}
export function publicError(e) {
  if (e instanceof Problem) return { code: e.code, message: e.message };
  if (e.name === "ZodError")
    return {
      code: "INPUT",
      message: e.issues
        .map((i) => i.path.join(".") + " " + i.message)
        .join(". "),
    };
  if (e.type === "entity.parse.failed" || e.type === "entity.too.large")
    return { code: "INPUT", message: "Send a valid, small JSON body." };
  // PostgreSQL error details can include a full account row or SQL parameters.
  console.error("Request failed", e.name, e.code ?? "UNKNOWN");
  return {
    code: "INTERNAL",
    message: "Something went wrong. Please check the cart before retrying.",
  };
}
