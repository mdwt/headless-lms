import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import { isSignUpDisabled } from "@/lib/api/installation";
import { getServerSession } from "@/lib/auth/server-session";
import { SignupForm } from "./signup-form";

export async function generateMetadata(): Promise<Metadata> {
  const title = (await isSignUpDisabled()) ? "Sign-up is by invitation" : "Create an account";
  return { title: `${title} — Headless LMS Management` };
}

export default async function SignupPage() {
  const session = await getServerSession();
  if (session) redirect("/onboarding");
  const signUpDisabled = await isSignUpDisabled();

  return (
    <>
      <div className="flex flex-col gap-1.5">
        <h1 className="text-2xl font-semibold tracking-tight text-ink text-balance">
          {signUpDisabled ? "Sign-up is by invitation" : "Create your account"}
        </h1>
        <p className="text-sm text-ink-3 text-pretty">
          {signUpDisabled
            ? "To create your account, open the link in your invitation email. If you don't have one, ask someone who manages your organization to invite you."
            : "Set up your credentials. You'll pick or create an organization next."}
        </p>
      </div>
      {!signUpDisabled && <SignupForm />}
      <p className="mt-6 text-center text-sm text-ink-3">
        Already have an account?{" "}
        <Link href="/login" className="font-medium text-brand underline-offset-4 hover:underline">
          Sign in
        </Link>
      </p>
    </>
  );
}
