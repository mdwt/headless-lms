import { expect, it } from "vitest";

import type { UploadItem } from "./library-session";
import { uploadText } from "./upload-text";

const upload = (patch: Partial<UploadItem>) =>
  ({ status: "uploading", resumes: true, percent: null, reason: null, ...patch }) as UploadItem;

const OFFLINE = "You are offline. The upload goes on when the connection is back.";

it("says that a sending upload waits for the connection while the browser is offline", () => {
  expect(uploadText(upload({}), false)).toBe(OFFLINE);
  expect(uploadText(upload({}), true)).toBe("Uploading");
});

it("does not promise that an upload which cannot resume goes on", () => {
  expect(uploadText(upload({ resumes: false }), false)).toBe("Uploading");
});

it.each([
  [{ status: "confirming" }, "Confirming the upload"],
  [{ status: "processing" }, "Processing"],
  [{ status: "processing", percent: 0 }, "Processing 0%"],
  [{ status: "later", reason: "Not confirmed" }, "Not confirmed"],
  [{ status: "error", reason: "Too long" }, "Too long"],
  [{ status: "done" }, "Uploaded"],
] as const)("says where %o is, online or not", (patch, text) => {
  expect(uploadText(upload(patch), true)).toBe(text);
  expect(uploadText(upload(patch), false)).toBe(text);
});
