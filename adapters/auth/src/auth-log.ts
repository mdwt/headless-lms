import type { Logger } from "@headless-lms/core/types";

type Level = "debug" | "info" | "warn" | "error";

function refusedRequest(value: unknown): boolean {
  const status = (value as { statusCode?: unknown } | null)?.statusCode;
  return typeof status === "number" && status >= 400 && status < 500;
}

export function authLog(logger: Pick<Logger, Level>) {
  return (level: Level, message: string, ...args: unknown[]): void => {
    const [first] = args;
    const meta =
      first instanceof Error ? { err: first } : args.length > 0 ? { details: args } : undefined;
    const logged =
      level === "error" && message.includes("Invalid origin")
        ? "warn"
        : level === "error" && refusedRequest(first)
          ? "info"
          : level;
    logger[logged](message, meta);
  };
}
