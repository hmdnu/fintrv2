import { zodResolver } from "@hookform/resolvers/zod";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { ApiError } from "@/lib/api-client";
import { formatCurrency, formatIDR } from "@/lib/format";
import { cn } from "@/lib/utils";
import { categoriesQueryOptions } from "@/features/categories/api";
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  createTransaction,
  updateTransaction,
  type EditableTransaction,
} from "../api";
import {
  getTransactionFormDefaults,
  toCreateTransactionInput,
  toUpdateTransactionInput,
  transactionFormSchema,
  type TransactionFormValues,
} from "../schemas";

const TRANSACTION_FIELDS = [
  "kind",
  "amount",
  "categoryId",
  "merchant",
  "postedAt",
] as const;

type TransactionField = (typeof TRANSACTION_FIELDS)[number];

function isTransactionField(value: unknown): value is TransactionField {
  return (
    typeof value === "string" &&
    (TRANSACTION_FIELDS as readonly string[]).includes(value)
  );
}

type TransactionFormProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  timezone: string;
  transaction?: EditableTransaction | null;
};

export function TransactionForm({
  open,
  onOpenChange,
  timezone,
  transaction = null,
}: TransactionFormProps) {
  const isDesktop = useMediaQuery("(min-width: 768px)");
  const queryClient = useQueryClient();
  const categoriesQuery = useQuery(categoriesQueryOptions());
  const [generalError, setGeneralError] = useState<string | null>(null);
  const wasOpen = useRef(false);
  const previouslyFocused = useRef<HTMLElement | null>(null);

  const {
    control,
    register,
    handleSubmit,
    reset,
    setValue,
    setError,
    clearErrors,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<TransactionFormValues>({
    resolver: zodResolver(transactionFormSchema),
    defaultValues: getTransactionFormDefaults(timezone, transaction),
  });

  useEffect(() => {
    if (open && !wasOpen.current) {
      reset(getTransactionFormDefaults(timezone, transaction));
      setGeneralError(null);
    }
    wasOpen.current = open;
  }, [open, reset, timezone, transaction]);

  const kind = watch("kind");
  const isIncome = kind === "income";
  const isTransfer = kind === "transfer";
  const isEditing = transaction !== null;
  const isGmail = transaction?.origin === "gmail";
  const isScheduled = transaction?.origin === "scheduled";
  const currency = transaction?.currency ?? "IDR";
  const modalTitle = isEditing
    ? isTransfer
      ? "Edit transfer"
      : isIncome
        ? "Edit income"
        : "Edit expense"
    : isIncome
      ? "Add income"
      : "Add expense";
  const modalDescription = isEditing
    ? isTransfer
      ? "Update transferred funds."
      : isIncome
        ? "Update money received."
        : "Update money spent."
    : isIncome
      ? "Record money received."
      : "Record money spent.";
  const originDescription = isGmail
    ? " Later Gmail syncs will not overwrite this row."
    : isScheduled
      ? " This edits only this posted occurrence. Future occurrences and the schedule stay unchanged."
      : "";
  const submitLabel = isEditing
    ? "Save"
    : isIncome
      ? "Save income"
      : "Save expense";
  const categoryId = watch("categoryId");
  const amount = watch("amount");
  const categoryList = categoriesQuery.data;
  const categories = categoryList ?? [];
  const unavailableCategoryId =
    kind !== "transfer" &&
    categoryId !== null &&
    categoryId !== "" &&
    !categoriesQuery.isPending &&
    !categories.some((category) => category.id === categoryId)
      ? categoryId
      : null;

  useEffect(() => {
    if (kind === "transfer" || !categoryId || !categoryList) return;
    const category = categoryList.find((item) => item.id === categoryId);
    if (category && category.kind !== kind) {
      setValue("categoryId", null);
    }
  }, [categoryList, categoryId, kind, setValue]);

  const categoryOptions = categories.filter(
    (category) => category.kind === kind,
  );
  const amountPreview =
    /^\d+$/.test(amount) && Number.isSafeInteger(Number(amount))
      ? currency === "IDR"
        ? formatIDR(Number(amount))
        : formatCurrency(Number(amount), currency)
      : null;

  const onSubmit = handleSubmit(async (values) => {
    setGeneralError(null);
    clearErrors();

    try {
      if (transaction) {
        const input = toUpdateTransactionInput(values, timezone, transaction);
        await updateTransaction(transaction.id, input);
      } else {
        const input = toCreateTransactionInput(values, timezone);
        await createTransaction(input);
      }
      await Promise.all(
        [["transactions"], ["balances"], ["cashflow"], ["reports"]].map(
          (queryKey) => queryClient.invalidateQueries({ queryKey }),
        ),
      );
      reset(getTransactionFormDefaults(timezone, transaction));
      onOpenChange(false);
      toast.success(
        transaction ? "Transaction updated" : "Transaction created",
      );
    } catch (error) {
      if (!(error instanceof ApiError)) {
        setGeneralError(
          transaction
            ? "Unable to update transaction. Try again."
            : "Unable to create transaction. Try again.",
        );
        return;
      }

      const general: string[] = [];
      for (const issue of error.issues) {
        const field = issue.path[0];
        if (isTransactionField(field)) {
          setError(field, { type: "server", message: issue.message });
        } else {
          general.push(issue.message);
        }
      }

      if (
        error.reason === "invalid_category" ||
        error.reason === "category_kind_mismatch"
      ) {
        setError("categoryId", { type: "server", message: error.message });
      } else if (error.reason) {
        general.push(error.message);
      } else if (error.issues.length === 0) {
        general.push(error.message);
      }

      if (general.length > 0) {
        setGeneralError([...new Set(general)].join(" "));
      }
    }
  });

  function handleCancel() {
    reset(getTransactionFormDefaults(timezone, transaction));
    setGeneralError(null);
    onOpenChange(false);
  }

  const handleOpenChange = (nextOpen: boolean) => {
    if (isSubmitting && !nextOpen) return;
    onOpenChange(nextOpen);
  };

  const preventPendingDismissal = (event: Event) => {
    if (isSubmitting) event.preventDefault();
  };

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
            <Label id="transaction-kind-label">Kind</Label>
            <Controller
              control={control}
              name="kind"
              render={({ field }) => (
                <ToggleGroup
                  type="single"
                  variant="outline"
                  spacing={0}
                  role="group"
                  aria-labelledby="transaction-kind-label"
                  aria-invalid={Boolean(errors.kind)}
                  aria-describedby={
                    errors.kind ? "transaction-kind-error" : undefined
                  }
                  value={field.value}
                  onValueChange={(value) => {
                    if (
                      (isScheduled && value !== "income") ||
                      (value !== "income" &&
                        value !== "expense" &&
                        !(isGmail && value === "transfer"))
                    ) {
                      return;
                    }
                    const nextKind = value as TransactionFormValues["kind"];
                    field.onChange(nextKind);
                    const selected = categories.find(
                      (category) => category.id === categoryId,
                    );
                    if (
                      nextKind === "transfer" ||
                      !selected ||
                      selected.kind !== nextKind
                    ) {
                      setValue("categoryId", null);
                    }
                  }}
                  className="w-full"
                >
                  <ToggleGroupItem
                    value="income"
                    className="min-h-11 flex-1"
                  >
                    Income
                  </ToggleGroupItem>
                  {!isScheduled ? (
                    <ToggleGroupItem
                      value="expense"
                      className="min-h-11 flex-1"
                    >
                      Expense
                    </ToggleGroupItem>
                  ) : null}
                  {isGmail ? (
                    <ToggleGroupItem
                      value="transfer"
                      className="min-h-11 flex-1"
                    >
                      Transfer
                    </ToggleGroupItem>
                  ) : null}
                </ToggleGroup>
              )}
            />
            {errors.kind?.message ? (
              <p id="transaction-kind-error" className="text-sm text-destructive">
                {errors.kind.message}
              </p>
            ) : null}
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="transaction-amount">
              {isTransfer
                ? "Transfer amount"
                : isIncome
                  ? "Income amount"
                  : "Expense amount"}
            </Label>
            <Controller
              control={control}
              name="amount"
              render={({ field }) => (
                <Input
                  id="transaction-amount"
                  className="min-h-11 md:min-h-0"
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder="250000"
                  name={field.name}
                  ref={field.ref}
                  value={field.value}
                  onBlur={field.onBlur}
                  onChange={(event) =>
                    field.onChange(event.target.value.replace(/\D/g, ""))
                  }
                  aria-invalid={Boolean(errors.amount)}
                  aria-describedby={
                    errors.amount
                      ? "transaction-amount-preview transaction-amount-error"
                      : "transaction-amount-preview"
                  }
                />
              )}
            />
            <p
              id="transaction-amount-preview"
              className="text-sm text-muted-foreground tabular-nums"
            >
              {amountPreview
                ? `Preview: ${amountPreview}`
                : `Whole ${currency} only.`}
            </p>
            {errors.amount?.message ? (
              <p
                id="transaction-amount-error"
                className="text-sm text-destructive"
              >
                {errors.amount.message}
              </p>
            ) : null}
          </div>

          {isTransfer ? (
            <div className="flex flex-col gap-2">
              <Label>Category</Label>
              <p
                id="transaction-category-help"
                className="text-sm text-muted-foreground"
              >
                Transfer rows cannot have a category.
              </p>
              {errors.categoryId?.message ? (
                <p
                  id="transaction-category-error"
                  className="text-sm text-destructive"
                >
                  {errors.categoryId.message}
                </p>
              ) : null}
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              <Label htmlFor="transaction-category">
                {isIncome ? "Income category" : "Expense category"}
              </Label>
              <Controller
                control={control}
                name="categoryId"
                render={({ field }) => (
                  <Select
                    value={field.value ?? "none"}
                    onValueChange={(value) =>
                      field.onChange(value === "none" ? null : value)
                    }
                  >
                    <SelectTrigger
                      id="transaction-category"
                      className="min-h-11 w-full md:min-h-0"
                      aria-invalid={Boolean(errors.categoryId)}
                      aria-describedby={
                        errors.categoryId
                          ? "transaction-category-help transaction-category-error"
                          : "transaction-category-help"
                      }
                    >
                      <SelectValue placeholder="Uncategorized" />
                    </SelectTrigger>
                    <SelectContent className="[&_[role=option]]:min-h-11 md:[&_[role=option]]:min-h-0">
                      <SelectItem value="none">Uncategorized</SelectItem>
                      {unavailableCategoryId !== null ? (
                        <SelectItem value={unavailableCategoryId}>
                          Unavailable category
                        </SelectItem>
                      ) : null}
                      {categoryOptions.map((category) => (
                        <SelectItem key={category.id} value={category.id}>
                          {category.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
              <p
                id="transaction-category-help"
                className="text-sm text-muted-foreground"
              >
                {categoriesQuery.isPending
                  ? "Loading categories…"
                  : isIncome
                    ? "Only income categories are shown."
                    : "Only expense categories are shown."}
              </p>
              {categoriesQuery.isError ? (
                <div className="flex flex-col gap-2" role="alert">
                  <p className="text-sm text-destructive">
                    Unable to load categories.
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="min-h-11 self-start md:min-h-0"
                    onClick={() => void categoriesQuery.refetch()}
                  >
                    Retry
                  </Button>
                </div>
              ) : null}
              {errors.categoryId?.message ? (
                <p
                  id="transaction-category-error"
                  className="text-sm text-destructive"
                >
                  {errors.categoryId.message}
                </p>
              ) : null}
            </div>
          )}

          {!isIncome ? (
            <div className="flex flex-col gap-2">
              <Label htmlFor="transaction-merchant">Merchant</Label>
              <Input
                id="transaction-merchant"
                className="min-h-11 md:min-h-0"
                autoComplete="off"
                maxLength={500}
                placeholder="Optional"
                aria-invalid={Boolean(errors.merchant)}
                aria-describedby={
                  errors.merchant ? "transaction-merchant-error" : undefined
                }
                {...register("merchant")}
              />
              {errors.merchant?.message ? (
                <p
                  id="transaction-merchant-error"
                  className="text-sm text-destructive"
                >
                  {errors.merchant.message}
                </p>
              ) : null}
            </div>
          ) : null}

          <div className="flex flex-col gap-2">
            <Label htmlFor="transaction-posted-at">Date and time</Label>
            <Input
              id="transaction-posted-at"
              className="min-h-11 md:min-h-0"
              type="datetime-local"
              step={60}
              aria-invalid={Boolean(errors.postedAt)}
              aria-describedby={
                errors.postedAt
                  ? "transaction-posted-at-help transaction-posted-at-error"
                  : "transaction-posted-at-help"
              }
              {...register("postedAt")}
            />
            <p
              id="transaction-posted-at-help"
              className="text-sm text-muted-foreground"
            >
              Recorded in {timezone}.
            </p>
            {errors.postedAt?.message ? (
              <p
                id="transaction-posted-at-error"
                className="text-sm text-destructive"
              >
                {errors.postedAt.message}
              </p>
            ) : null}
          </div>

          <div className="flex flex-col gap-2">
            <Label>Currency</Label>
            <p className="text-sm text-muted-foreground">
              {currency === "IDR"
                ? "IDR — Indonesian rupiah. Currency is fixed for this transaction."
                : `${currency} — Currency is fixed for this transaction.`}
            </p>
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
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent
          className="max-w-[520px] sm:max-w-[520px]"
          showCloseButton={!isSubmitting}
          onEscapeKeyDown={preventPendingDismissal}
          onPointerDownOutside={preventPendingDismissal}
          onOpenAutoFocus={captureFocusedElement}
          onCloseAutoFocus={restoreFocusedElement}
        >
          <DialogHeader>
            <DialogTitle>{modalTitle}</DialogTitle>
            <DialogDescription>
              {modalDescription}
              {originDescription}
            </DialogDescription>
          </DialogHeader>
          {body}
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <Sheet open={open} onOpenChange={handleOpenChange}>
      <SheetContent
        side="right"
        className={cn(
          "w-full max-w-none border-l-0 data-[side=right]:w-full data-[side=right]:sm:max-w-none",
          "[&_[data-slot=sheet-close]]:size-11",
        )}
        showCloseButton={!isSubmitting}
        onEscapeKeyDown={preventPendingDismissal}
        onPointerDownOutside={preventPendingDismissal}
        onOpenAutoFocus={captureFocusedElement}
        onCloseAutoFocus={restoreFocusedElement}
      >
        <SheetHeader>
          <SheetTitle>{modalTitle}</SheetTitle>
          <SheetDescription>
            {modalDescription}
            {originDescription}
          </SheetDescription>
        </SheetHeader>
        {body}
      </SheetContent>
    </Sheet>
  );
}
