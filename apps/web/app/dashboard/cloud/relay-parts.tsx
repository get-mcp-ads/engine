"use client";

import { startTransition, useActionState, useState, type ReactNode } from "react";
import { ConfirmAction } from "@/components/app/confirm-action";
import { Row, Rows } from "@/components/app/shell";
import { StatusDot } from "@/components/app/status";
import { CopyField } from "@/components/copy-field";
import { Button } from "@/components/ui/button";
import { FieldError } from "../sources/connect-parts";
import { createRelayKeyAction, revokeRelayKeyAction } from "./actions";

function StepMark({ done }: { done?: boolean }) {
  return (
    <span className="flex h-5 w-7 items-center justify-center">
      <StatusDot state={done ? "on" : "idle"} className={done ? "text-foreground" : "text-muted-foreground"} />
    </span>
  );
}

function StepBody({ children }: { children: ReactNode }) {
  return <div className="order-last w-full min-w-0 sm:pl-11">{children}</div>;
}

export function RelaySetup({ endpoint, cloudUrl }: { endpoint: string; cloudUrl: string }) {
  const [state, create, creating] = useActionState(createRelayKeyAction, null);
  const created = state?.ok ? state : null;
  const failed = state && !state.ok ? state.error : null;

  return (
    <Rows aria-label="Steps to connect an AI client">
      <Row
        media={<StepMark done={Boolean(created)} />}
        title={created ? "Copy your relay key" : "Create a relay key"}
        note={created ? "It is shown once and never again." : "It is shown once, right here, after you create it."}
        actions={
          created ? null : (
            <form action={create}>
              <Button type="submit" variant="brand" size="sm" disabled={creating}>
                {creating ? "Creating…" : "Create key"}
              </Button>
            </form>
          )
        }
      >
        {created ? (
          <StepBody>
            <CopyField value={created.secret} label="Relay key" />
          </StepBody>
        ) : null}
        {failed ? (
          <StepBody>
            <FieldError id="relay-key-error">{failed}</FieldError>
          </StepBody>
        ) : null}
      </Row>

      <Row
        media={<StepMark />}
        title="Add Get MCP Ads to your AI client"
        note="Find it in the connector directory of ChatGPT, Claude or another client, or add the cloud URL as a custom connector."
      >
        <StepBody>
          <CopyField value={cloudUrl} label="Cloud URL" size="sm" tone="quiet" />
        </StepBody>
      </Row>

      <Row
        media={<StepMark />}
        title="Connect this instance"
        note={
          <>
            On the Get MCP Ads authorisation screen, choose{" "}
            <span className="text-foreground">Use self-hosted</span>, then paste the MCP URL of this
            instance and your relay key.
          </>
        }
      >
        <StepBody>
          <CopyField value={endpoint} label="MCP URL" size="sm" tone="quiet" />
        </StepBody>
      </Row>
    </Rows>
  );
}

export function RevokeRelayKey({ id, label, created }: { id: string; label: string; created: string }) {
  const [open, setOpen] = useState(false);
  const [origin, setOrigin] = useState<HTMLElement | null>(null);
  const [state, revoke, revoking] = useActionState(revokeRelayKeyAction, null);
  const [seen, setSeen] = useState(state);
  const error = state && state !== seen && !state.ok ? state.error : undefined;

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        onClick={(event) => {
          setOrigin(event.currentTarget);
          setSeen(state);
          setOpen(true);
        }}
      >
        Revoke
        <span className="sr-only">
          {" "}
          {label} created {created}
        </span>
      </Button>
      <ConfirmAction
        open={open}
        onOpenChange={setOpen}
        returnFocus={origin}
        title="Revoke this relay key?"
        description={`AI clients that reach this instance through Get MCP Ads Cloud with the key created ${created} stop working immediately. This cannot be undone.`}
        confirmLabel="Revoke"
        busy={revoking}
        error={error}
        onConfirm={() => {
          const form = new FormData();
          form.set("id", id);
          startTransition(() => revoke(form));
        }}
      />
    </>
  );
}
