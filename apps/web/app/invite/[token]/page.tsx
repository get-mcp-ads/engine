import { currentUser } from "@/lib/auth";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { AuthFootnote, AuthShell } from "@/components/auth/auth-shell";
import { Field } from "@/components/app/shell";
import { StatusDot } from "@/components/app/status";
import { Button } from "@/components/ui/button";
import { roleInProse } from "@/components/app/format";
import { ROLE_BLURB, ROLE_LABEL } from "@/lib/permissions";
import { readInvitation } from "@/lib/team";
import { AcceptForm, SwitchAccount } from "./accept-form";

export const metadata: Metadata = {
  title: "Invitation",
  robots: { index: false, follow: false },
};

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;

  const user = await currentUser();
  if (!user) {
    redirect(`/sign-in?redirect_url=${encodeURIComponent(`/invite/${token}`)}`);
  }

  const invitation = await readInvitation(token);

  if (!invitation) {
    return (
      <Outcome
        statement="That link does not open anything."
        heading="This invitation link is not valid."
        body="It may have been mistyped or truncated, or it was never issued by this server. Ask whoever invited you to send a new one: creating a second invitation replaces the first rather than stacking on it."
      />
    );
  }

  if (invitation.problem) {
    return (
      <Outcome
        statement="This one is closed."
        heading={invitation.problem}
        body={`The invitation to ${invitation.orgName} can no longer be used. An administrator there can issue a new one at any time, which takes them about ten seconds.`}
      />
    );
  }

  const signedInAs =
    user.primaryEmailAddress?.emailAddress ?? user.emailAddresses[0]?.emailAddress ?? null;
  const matches = signedInAs?.trim().toLowerCase() === invitation.email;

  if (!matches) {
    return (
      <Outcome
        statement="Right invitation, wrong account."
        heading={`This invitation was sent to ${invitation.email}.`}
        body={`You are signed in as ${signedInAs ?? "an account with no email address"}. Membership is bound to the invited address, so accepting from this account would put the wrong person in ${invitation.orgName}.`}
      >
        <SwitchAccount token={token} />
        <AuthFootnote>
          Invited at an address you no longer read? Ask for a new invitation.
        </AuthFootnote>
      </Outcome>
    );
  }

  return (
    <AuthShell
      statement={`You have been invited to ${invitation.orgName}.`}
      note="Joining gives you access to your team's workspaces and the advertising accounts shared with your role."
    >
      <h1 className="type-app-title text-balance">Join {invitation.orgName}</h1>
      <p className="text-body mt-2.5 text-pretty text-muted-foreground">
        As <span className="text-foreground">{roleInProse(invitation.role)}</span>.{" "}
        {ROLE_BLURB[invitation.role]}
      </p>

      <dl className="mt-7 divide-y divide-border border-y border-border">
        <Field label="Organisation" className="py-2.5">{invitation.orgName}</Field>
        <Field label="Role" className="py-2.5">{ROLE_LABEL[invitation.role]}</Field>
        <Field label="Invited address" className="py-2.5">
          <span className="literal break-all">{invitation.email}</span>
        </Field>
        <Field label="Signed in as" className="py-2.5">
          <span className="inline-flex items-center gap-2">
            <StatusDot state="on" />
            <span className="literal break-all">{signedInAs}</span>
          </span>
        </Field>
      </dl>

      <AcceptForm token={token} orgName={invitation.orgName} />

      <AuthFootnote>
        Accepting adds you to {invitation.orgName} and opens its workspace. The link works once;
        after that this page will say so.
      </AuthFootnote>
    </AuthShell>
  );
}

function Outcome({
  statement,
  heading,
  body,
  children,
}: {
  statement: string;
  heading: string;
  body: string;
  children?: ReactNode;
}) {
  return (
    <AuthShell
      statement={statement}
      note="Invitations are single use and expire after fourteen days. Only a hash of the link is ever stored, which is why one cannot be re-sent, only re-issued."
    >
      <p className="type-label text-muted-foreground">Invitation</p>
      <h1 className="type-app-title mt-2 text-balance">{heading}</h1>
      <p className="text-body mt-2.5 text-pretty text-muted-foreground">{body}</p>

      {children ?? (
        <Button variant="outline" size="lg" asChild className="mt-8 w-full">
          <Link href="/dashboard">Go to your dashboard</Link>
        </Button>
      )}
    </AuthShell>
  );
}
