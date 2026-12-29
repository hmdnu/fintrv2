import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { ApiError } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import { useMediaQuery } from "@/hooks/use-media-query";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  connectGmailAccount,
  reconnectGmailAccount,
  type GmailAccount,
} from "../api";
import {
  getGmailFormDefaults,
  gmailFormSchema,
  toGmailInput,
  type GmailFormValues,
} from "../schemas";

const GMAIL_FIELDS = ["email", "appPassword"] as const;

type GmailField = (typeof GMAIL_FIELDS)[number];

function isGmailField(value: unknown): value is GmailField {
  return (
    typeof value === "string" &&
    (GMAIL_FIELDS as readonly string[]).includes(value)
  );
}

const APP_PASSWORD_HELP_URL =
  "https://support.google.com/accounts/answer/185833";

type GmailFormProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  account?: GmailAccount | null;
};

export function GmailForm({
  open,
  onOpenChange,
  account = null,
}: GmailFormProps) {
  const isDesktop = useMediaQuery("(min-width: 768px)");
  const queryClient = useQueryClient();
  const [generalError, setGeneralError] = useState<string | null>(null);
  const wasOpen = useRef(false);
  const previouslyFocused = useRef<HTMLElement | null>(null);

  const {
    register,
    handleSubmit,
    reset,
    setValue,
    setError,
    clearErrors,
    formState: { errors, isSubmitting },
  } = useForm<GmailFormValues>({
    resolver: zodResolver(gmailFormSchema),
    defaultValues: getGmailFormDefaults(account),
  });

  useEffect(() => {
    if (open && !wasOpen.current) {
      reset(getGmailFormDefaults(account));
      setGeneralError(null);
      clearErrors();
    }
    wasOpen.current = open;
  }, [open, reset, clearErrors, account]);

  const isEditing = account !== null;
  const modalTitle = isEditing ? "Reconnect Gmail account" : "Connect Gmail account";
  const modalDescription = isEditing
    ? "Save a new app password for this Gmail account."
    : "Import Gmail transactions with a Google app password.";
  const submitLabel = isEditing ? "Reconnect account" : "Connect account";

  const onSubmit = handleSubmit(async (values) => {
    setGeneralError(null);
    clearErrors();

    try {
      const input = toGmailInput(values);
      if (account) {
        await reconnectGmailAccount(account.id, input);
      } else {
        await connectGmailAccount(input);
      }
      await Promise.all(
        ["gmail", "transactions", "balances", "cashflow", "reports"].map(
          (prefix) =>
            queryClient.invalidateQueries({ queryKey: [prefix] }),
        ),
      );
      reset(getGmailFormDefaults(account));
      onOpenChange(false);
      toast.success(
        isEditing ? "Gmail account reconnected" : "Gmail account connected",
      );
    } catch (error) {
      if (!(error instanceof ApiError)) {
        setGeneralError(
          isEditing
            ? "Unable to reconnect Gmail account. Try again."
            : "Unable to connect Gmail account. Try again.",
        );
        return;
      }

      const general: string[] = [];
      for (const issue of error.issues) {
        const field = issue.path[0];
        if (isGmailField(field)) {
          setError(field, { type: "server", message: issue.message });
        } else {
          general.push(issue.message);
        }
      }

      if (error.reason === "gmail_account_already_linked") {
        setError("email", { type: "server", message: error.message });
      } else if (
        error.reason === "gmail_authentication_failed" ||
        error.reason === "gmail_credential_invalid" ||
        error.reason === "gmail_imap_failed"
      ) {
        setError("appPassword", { type: "server", message: error.message });
      } else if (error.reason) {
        general.push(error.message);
      } else if (error.issues.length === 0) {
        general.push(error.message);
      }

      if (general.length > 0) {
        setGeneralError([...new Set(general)].join(" "));
      }
    } finally {
      setValue("appPassword", "");
    }
  });

  function handleCancel() {
    reset(getGmailFormDefaults(account));
    setGeneralError(null);
    onOpenChange(false);
  }

  const body = (
    <div
      className={cn(
        "flex flex-col gap-4",
        isDesktop ? "max-h-[85vh]" : "h-full",
      )}
    >
      <form
        onSubmit={onSubmit}
        className="flex min-h-0 flex-1 flex-col gap-4"
        noValidate
      >
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-0.5">
          <p className="text-sm text-muted-foreground">
            Single sign-on and Gmail import use separate credentials. Import
            needs a{" "}
            <a
              href={APP_PASSWORD_HELP_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-primary-text underline underline-offset-4"
            >
              Google app password
            </a>
            , not your Google account password.
          </p>

          <div className="flex flex-col gap-2">
            <Label htmlFor="gmail-email">Gmail address</Label>
            <Input
              id="gmail-email"
              type="email"
              className="min-h-11 md:min-h-0"
              autoComplete="email"
              maxLength={254}
              placeholder="you@gmail.com"
              aria-invalid={Boolean(errors.email)}
              aria-describedby={
                errors.email ? "gmail-email-error" : undefined
              }
              {...register("email")}
            />
            {errors.email?.message ? (
              <p id="gmail-email-error" className="text-sm text-destructive">
                {errors.email.message}
              </p>
            ) : null}
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="gmail-app-password">App password</Label>
            <Input
              id="gmail-app-password"
              type="password"
              className="min-h-11 md:min-h-0"
              autoComplete="new-password"
              maxLength={128}
              aria-invalid={Boolean(errors.appPassword)}
              aria-describedby={
                errors.appPassword
                  ? "gmail-app-password-help gmail-app-password-error"
                  : "gmail-app-password-help"
              }
              {...register("appPassword")}
            />
            <p
              id="gmail-app-password-help"
              className="text-sm text-muted-foreground"
            >
              Create the app password in your Google Account security settings.
            </p>
            {errors.appPassword?.message ? (
              <p
                id="gmail-app-password-error"
                className="text-sm text-destructive"
              >
                {errors.appPassword.message}
              </p>
            ) : null}
          </div>

          {generalError ? (
            <p className="text-sm text-destructive" role="alert">
              {generalError}
            </p>
          ) : null}
        </div>

        <div className="flex gap-2 border-t pt-4">
          <Button
            type="button"
            variant="outline"
            className="min-h-11 flex-1"
            onClick={handleCancel}
            disabled={isSubmitting}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            className="min-h-11 flex-1"
            disabled={isSubmitting}
            aria-busy={isSubmitting}
          >
            {submitLabel}
          </Button>
        </div>
      </form>
    </div>
  );

  const captureFocusedElement = () => {
    previouslyFocused.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
  };

  const restoreFocusedElement = (event: Event) => {
    event.preventDefault();
    previouslyFocused.current?.focus();
  };

  if (isDesktop) {
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent
          className="max-w-[520px] sm:max-w-[520px]"
          onOpenAutoFocus={captureFocusedElement}
          onCloseAutoFocus={restoreFocusedElement}
        >
          <DialogHeader>
            <DialogTitle>{modalTitle}</DialogTitle>
            <DialogDescription>{modalDescription}</DialogDescription>
          </DialogHeader>
          {body}
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className={cn(
          "w-full max-w-none border-l-0 data-[side=right]:w-full data-[side=right]:sm:max-w-none",
          "[&_[data-slot=sheet-close]]:size-11",
        )}
        onOpenAutoFocus={captureFocusedElement}
        onCloseAutoFocus={restoreFocusedElement}
      >
        <SheetHeader>
          <SheetTitle>{modalTitle}</SheetTitle>
          <SheetDescription>{modalDescription}</SheetDescription>
        </SheetHeader>
        {body}
      </SheetContent>
    </Sheet>
  );
}
