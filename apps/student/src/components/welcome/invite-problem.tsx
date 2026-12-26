import Link from "next/link";
import { AlertTriangle } from "lucide-react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { AuthHeading } from "@/components/auth/auth-heading";
import { Button } from "@/components/ui/button";

/**
 * Terminal state for a link that can't be acted on — no token in the URL, or a
 * token the API rejected. The API gives a used token the same answer as a forged
 * one, so the way on depends only on whether the visitor is signed in.
 */
export function InviteProblem({ message, signedIn }: { message: string; signedIn: boolean }) {
  return (
    <>
      <AuthHeading title="Invitation not found" />
      <Alert variant="destructive" className="mt-4">
        <AlertTriangle />
        <AlertDescription>{message}</AlertDescription>
      </Alert>
      {signedIn ? (
        <Button asChild variant="brand" className="mt-6 w-full">
          <Link href="/">Go to your courses</Link>
        </Button>
      ) : (
        <div className="mt-4 flex flex-col gap-2 text-sm text-ink-3 text-pretty">
          <p>
            Already set up your account?{" "}
            <Link
              href="/login"
              className="font-medium text-brand underline-offset-4 hover:underline"
            >
              Sign in
            </Link>
          </p>
          <p>Ask your course admin to send a new invitation.</p>
        </div>
      )}
    </>
  );
}
