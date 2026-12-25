import "server-only";

import { redirect } from "next/navigation";
import { configureSdk } from "@headless-lms/sdk";

import { API_URL } from "./api-url";
import { ApiError, responseMessage, responseStatus } from "./shared";

// The client throws on failure rather than returning a result envelope, so no
// call site unwraps. `onError` turns the raw response body it would otherwise
// throw into an `ApiError` carrying the status.
//
// The member API answers 401 when the session doesn't resolve to a portal
// student — a staff login on the shared dev cookie, or a session whose
// student/org rows no longer exist. That's a routing concern, not an application
// error: the session is stale/unlinked, so drop it and send the user back to
// sign in. `redirect` throws, which leaves the SDK's error path the same way a
// returned error would.
//
// It goes to `/session/reset`, not straight to `/login`. The cookie the API
// just rejected is still a *valid* better-auth session, so a login page would
// see a signed-in user and bounce right back to the page that 401'd. Disposing
// of the dead session is this failure's business, not the login page's, and a
// render cannot clear cookies — the route handler can.
configureSdk({
  baseUrl: API_URL,
  onError: (error, response) => {
    if (response?.status === 401) redirect("/session/reset");
    return new ApiError(responseStatus(response), responseMessage(error, response));
  },
});
