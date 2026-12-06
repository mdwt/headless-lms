import { execSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const admin = fileURLToPath(new URL("../../../apps/admin/", import.meta.url));
const require = createRequire(`${admin}package.json`);
const { ESLint } = require("eslint") as {
  ESLint: new (options: { cwd: string }) => {
    lintText(
      code: string,
      options: { filePath: string },
    ): Promise<{ messages: { ruleId: string | null; line: number }[] }[]>;
  };
};

const file = `${admin}src/probe.tsx`;

async function lines(code: string): Promise<number[]> {
  const eslint = new ESLint({ cwd: admin });
  const [result] = await eslint.lintText(code, { filePath: file });
  return result!.messages
    .filter((message) => message.ruleId === "api-design/exhaustive-deps-disable")
    .map((message) => message.line);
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

  it("rejects the copied disable on the course form before it was removed", async () => {
    const code = execSync(
      "git show 'main:apps/admin/src/app/(dashboard)/courses/_components/course-form-dialog.tsx'",
      { encoding: "utf8" },
    );
    const eslint = new ESLint({ cwd: admin });
    const [result] = await eslint.lintText(code, {
      filePath: `${admin}src/app/(dashboard)/courses/_components/course-form-dialog.tsx`,
    });
    const hits = result!.messages.filter(
      (message) => message.ruleId === "api-design/exhaustive-deps-disable",
    );
    expect(hits.map((message) => message.line)).toEqual([70]);
  });
});
