import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

type Linter = new (options: { cwd: string }) => {
  lintText(
    code: string,
    options: { filePath: string },
  ): Promise<{ messages: { ruleId: string | null; line: number; message: string }[] }[]>;
};

function linterFor(app: "admin" | "student") {
  const root = fileURLToPath(new URL(`../../../apps/${app}/`, import.meta.url));
  const require = createRequire(`${root}package.json`);
  const { ESLint } = require("eslint") as { ESLint: Linter };
  return async (code: string) => {
    const eslint = new ESLint({ cwd: root });
    const [result] = await eslint.lintText(code, { filePath: `${root}src/probe.tsx` });
    return result!.messages.filter(
      (message) => message.ruleId === "api-design/exhaustive-deps-disable",
    );
  };
}

const admin = linterFor("admin");
const student = linterFor("student");

async function lines(code: string): Promise<number[]> {
  return (await admin(code)).map((message) => message.line);
}

describe("disabling react-hooks/exhaustive-deps", () => {
  it("allows a suppression that gives a reason", async () => {
    expect(
      await lines(
        "useEffect(() => report(lessonId), [lessonId]); // eslint-disable-next-line react-hooks/exhaustive-deps -- report on lesson change only\n",
      ),
    ).toEqual([]);
  });

  it("rejects a suppression with no reason", async () => {
    expect(
      await lines(
        "useEffect(() => reset(course), [open]); // eslint-disable-next-line react-hooks/exhaustive-deps\n",
      ),
    ).toEqual([1]);
  });

  it("rejects a suppression listed after another rule with no space", async () => {
    expect(
      await lines(
        "useEffect(() => reset(course), [open]); // eslint-disable-next-line no-console,react-hooks/exhaustive-deps\n",
      ),
    ).toEqual([1]);
  });

  it("allows a reason when another rule follows the suppression", async () => {
    expect(
      await lines(
        "useEffect(() => report(lessonId), [lessonId]); // eslint-disable-next-line react-hooks/exhaustive-deps, no-console -- report on lesson change only\n",
      ),
    ).toEqual([]);
  });

  it("rejects the disable the course form used to copy", async () => {
    expect(
      await lines(`useEffect(() => {
  if (!open) return;
  reset({
    title: course?.title ?? "",
    category: course?.category ?? "",
    description: course?.description ?? "",
  });
  // eslint-disable-next-line react-hooks/exhaustive-deps
}, [open, course?.id]);
`),
    ).toEqual([8]);
  });

  it("points the admin app at the reset helpers", async () => {
    const [message] = await admin(
      "useEffect(() => reset(course), [open]); // eslint-disable-next-line react-hooks/exhaustive-deps\n",
    );
    expect(message!.message).toContain("@/lib/use-reset-form");
  });

  it("checks the student app without naming the admin reset helpers", async () => {
    const messages = await student(
      "useEffect(() => report(lessonId), [lessonId]); // eslint-disable-next-line react-hooks/exhaustive-deps\n",
    );
    expect(messages.map((message) => message.line)).toEqual([1]);
    expect(messages[0]!.message).not.toContain("use-reset-form");
    expect(
      await student(
        "useEffect(() => report(lessonId), [lessonId]); // eslint-disable-next-line react-hooks/exhaustive-deps -- report on lesson change only\n",
      ),
    ).toEqual([]);
  });
});
