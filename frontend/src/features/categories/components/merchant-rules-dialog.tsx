import { zodResolver } from "@hookform/resolvers/zod";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Trash2 } from "lucide-react";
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
import { Skeleton } from "@/components/ui/skeleton";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  createMerchantRule,
  deleteMerchantRule,
  merchantRulesKeys,
  merchantRulesQueryOptions,
  updateMerchantRule,
  type Category,
  type MerchantRule,
} from "../api";
import {
  merchantRuleFormSchema,
  type MerchantRuleFormValues,
} from "../schemas";

type MerchantRulesDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  category: Category | null;
};

const EMPTY_FORM: MerchantRuleFormValues = { merchant: "" };

export function MerchantRulesDialog({
  open,
  onOpenChange,
  category,
}: MerchantRulesDialogProps) {
  const isDesktop = useMediaQuery("(min-width: 768px)");
  const queryClient = useQueryClient();
  const [generalError, setGeneralError] = useState<string | null>(null);
  const [editingRule, setEditingRule] = useState<MerchantRule | null>(null);
  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deletePending, setDeletePending] = useState(false);
  const wasOpen = useRef(false);
  const previouslyFocused = useRef<HTMLElement | null>(null);

  const rulesQuery = useQuery(
    merchantRulesQueryOptions(category?.id ?? "", open && category !== null),
  );

  const {
    register,
    handleSubmit,
    reset,
    setError,
    clearErrors,
    formState: { errors, isSubmitting },
  } = useForm<MerchantRuleFormValues>({
    resolver: zodResolver(merchantRuleFormSchema),
    defaultValues: EMPTY_FORM,
  });

  useEffect(() => {
    if (open && !wasOpen.current) {
      reset(EMPTY_FORM);
      clearErrors();
      setGeneralError(null);
      setEditingRule(null);
      setDeleteTargetId(null);
      setDeleteError(null);
    }
    wasOpen.current = open;
  }, [open, reset, clearErrors]);

  const isEditing = editingRule !== null;
  const rules = rulesQuery.data ?? [];

  function returnToAddForm() {
    reset(EMPTY_FORM);
    clearErrors();
    setGeneralError(null);
    setEditingRule(null);
    setDeleteTargetId(null);
    setDeleteError(null);
  }

  function startEdit(rule: MerchantRule) {
    setEditingRule(rule);
    setDeleteTargetId(null);
    setDeleteError(null);
    setGeneralError(null);
    clearErrors();
    reset({ merchant: rule.merchant });
  }

  function cancelEdit() {
    returnToAddForm();
  }

  function startDelete(rule: MerchantRule) {
    setDeleteTargetId(rule.id);
    setDeleteError(null);
    setEditingRule(null);
    setGeneralError(null);
    clearErrors();
    reset(EMPTY_FORM);
  }

  function cancelDelete() {
    setDeleteTargetId(null);
    setDeleteError(null);
  }

  function mapApiError(error: unknown, action: "create" | "update") {
    if (!(error instanceof ApiError)) {
      setGeneralError(
        action === "create"
          ? "Unable to create merchant rule. Try again."
          : "Unable to update merchant rule. Try again.",
      );
      return;
    }

    const general: string[] = [];
    for (const issue of error.issues) {
      if (issue.path.includes("merchant")) {
        setError("merchant", { type: "server", message: issue.message });
      } else {
        general.push(issue.message);
      }
    }

    if (error.reason === "merchant_rule_taken") {
      setError("merchant", { type: "server", message: error.message });
    } else if (error.reason) {
      general.push(error.message);
    } else if (error.issues.length === 0) {
      general.push(error.message);
    }

    if (general.length > 0) {
      setGeneralError([...new Set(general)].join(" "));
    }
  }

  const onSubmit = handleSubmit(async (values) => {
    const categoryId = category?.id;
    if (!categoryId) return;

    setGeneralError(null);
    clearErrors();

    const editing = editingRule;
    try {
      if (editing) {
        await updateMerchantRule(categoryId, editing.id, {
          merchant: values.merchant,
        });
      } else {
        await createMerchantRule(categoryId, { merchant: values.merchant });
      }
      await queryClient.invalidateQueries({
        queryKey: merchantRulesKeys.list(categoryId),
      });
      returnToAddForm();
      toast.success(
        editing ? "Merchant rule updated" : "Merchant rule created",
      );
    } catch (error) {
      mapApiError(error, editing ? "update" : "create");
    }
  });

  async function confirmDelete(ruleId: string) {
    const categoryId = category?.id;
    if (!categoryId) return;

    setDeletePending(true);
    setDeleteError(null);
    try {
      await deleteMerchantRule(categoryId, ruleId);
      await queryClient.invalidateQueries({
        queryKey: merchantRulesKeys.list(categoryId),
      });
      returnToAddForm();
      toast.success("Merchant rule deleted");
    } catch (error) {
      setDeleteError(
        error instanceof ApiError
          ? error.message
          : "Unable to delete merchant rule. Try again.",
      );
    } finally {
      setDeletePending(false);
    }
  }

  const description = `Assign transactions to ${category?.name ?? "this category"} when the merchant matches exactly. Matching is case-insensitive and ignores extra spacing.`;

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
          <div className="flex flex-col gap-2">
            <Label htmlFor="merchant-rule-merchant">Merchant</Label>
            <Input
              id="merchant-rule-merchant"
              className="min-h-11 md:min-h-0"
              autoComplete="off"
              maxLength={500}
              placeholder="e.g. Naspad Suhat"
              aria-invalid={Boolean(errors.merchant)}
              aria-describedby={
                errors.merchant ? "merchant-rule-merchant-error" : undefined
              }
              {...register("merchant")}
            />
            {errors.merchant?.message ? (
              <p
                id="merchant-rule-merchant-error"
                className="text-sm text-destructive"
              >
                {errors.merchant.message}
              </p>
            ) : null}
          </div>

          {generalError ? (
            <p className="text-sm text-destructive" role="alert">
              {generalError}
            </p>
          ) : null}

          <div className="flex flex-col gap-2">
            {rulesQuery.isPending ? (
              <div
                className="space-y-2"
                aria-busy="true"
                aria-label="Loading merchant rules"
              >
                {Array.from({ length: 3 }, (_, index) => (
                  <Skeleton key={index} className="h-10 w-full" />
                ))}
              </div>
            ) : rulesQuery.isError && !rulesQuery.data ? (
              <div className="flex flex-col items-start gap-2">
                <p className="text-sm text-destructive">
                  Unable to load merchant rules
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-11 md:h-7"
                  onClick={() => {
                    void rulesQuery.refetch();
                  }}
                >
                  Retry
                </Button>
              </div>
            ) : rules.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No merchant rules yet
              </p>
            ) : (
              <ul className="divide-y" aria-label="Merchant rules">
                {rules.map((rule) => (
                  <li key={rule.id} className="flex flex-col gap-2 py-2">
                    <div className="flex min-h-12 items-center justify-between gap-2">
                      <span className="truncate text-sm font-medium">
                        {rule.merchant}
                      </span>
                      <div className="flex shrink-0 justify-end gap-1">
                        <Button
                          type="button"
                          variant="default"
                          size="icon"
                          className="size-11 md:size-8"
                          aria-label={`Edit ${rule.merchant}`}
                          title={`Edit ${rule.merchant}`}
                          onClick={() => {
                            startEdit(rule);
                          }}
                        >
                          <Pencil aria-hidden="true" />
                        </Button>
                        <Button
                          type="button"
                          variant="destructive"
                          size="icon"
                          className="size-11 md:size-8"
                          aria-label={`Delete ${rule.merchant}`}
                          title={`Delete ${rule.merchant}`}
                          onClick={() => {
                            startDelete(rule);
                          }}
                        >
                          <Trash2 aria-hidden="true" />
                        </Button>
                      </div>
                    </div>

                    {deleteTargetId === rule.id ? (
                      <div className="flex flex-col items-end gap-2">
                        {deleteError ? (
                          <p
                            className="text-sm text-destructive"
                            role="alert"
                          >
                            {deleteError}
                          </p>
                        ) : null}
                        <div className="flex gap-2">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-11 md:h-8"
                            onClick={() => {
                              void confirmDelete(rule.id);
                            }}
                            disabled={deletePending}
                            aria-busy={deletePending}
                          >
                            Confirm delete
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-11 md:h-8"
                            onClick={cancelDelete}
                            disabled={deletePending}
                          >
                            Cancel
                          </Button>
                        </div>
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        <div className="flex gap-2 border-t pt-4">
          {isEditing ? (
            <Button
              type="button"
              variant="outline"
              className="min-h-11 flex-1"
              onClick={cancelEdit}
              disabled={isSubmitting}
            >
              Cancel
            </Button>
          ) : null}
          <Button
            type="submit"
            className="min-h-11 flex-1"
            disabled={isSubmitting}
            aria-busy={isSubmitting}
          >
            {isEditing ? "Save" : "Add rule"}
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
          className="max-w-[560px] sm:max-w-[560px]"
          onOpenAutoFocus={captureFocusedElement}
          onCloseAutoFocus={restoreFocusedElement}
        >
          <DialogHeader>
            <DialogTitle>Merchant rules</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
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
          <SheetTitle>Merchant rules</SheetTitle>
          <SheetDescription>{description}</SheetDescription>
        </SheetHeader>
        {body}
      </SheetContent>
    </Sheet>
  );
}
