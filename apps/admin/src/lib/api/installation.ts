import "server-only";

import { cache } from "react";
import { unstable_rethrow } from "next/navigation";
import { Installation } from "@headless-lms/sdk";

import "./server-call";
import { logger } from "../log";

const log = logger.child({ name: "installation" });

export const isSignUpDisabled = cache(async (): Promise<boolean> => {
  try {
    return (await Installation.getInstallation()).signUpDisabled;
  } catch (err) {
    unstable_rethrow(err);
    log.error({ err }, "installation could not be read, offering sign-up");
    return false;
  }
});
