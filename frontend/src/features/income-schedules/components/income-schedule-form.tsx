import { zodResolver } from "@hookform/resolvers/zod";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { ApiError } from "@/lib/api-client";
import { formatIDR } from "@/lib/format";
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
import {
  createIncomeSchedule,
  updateIncomeSchedule,
  type IncomeSchedule,
} from "../api";
import {
  getIncomeScheduleFormDefaults,
  incomeScheduleFormSchema,
  toCreateIncomeScheduleInput,
  toUpdateIncomeScheduleInput,
  type IncomeScheduleFormValues,
} from "../schemas";

const SCHEDULE_FIELDS = [
  "description",
  "amount",
  "categoryId",
  "dayOfMonth",
  "timeOfDay",
] as const;

type ScheduleField = (typeof SCHEDULE_FIELDS)[number];

function isScheduleField(value: unknown): value is ScheduleField {
  return (
    typeof value === "string" &&
    (SCHEDULE_FIELDS as readonly string[]).includes(value)
  );
}

type IncomeScheduleFormProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  timezone: string;
  schedule?: IncomeSchedule | null;
};

export function IncomeScheduleForm({
  open,
  onOpenChange,
  timezone,
  schedule = null,
}: IncomeScheduleFormProps) {
  const isDesktop = useMediaQuery("(min-width: 768px)");
  const queryClient = useQueryClient();
  const categoriesQuery = useQuery(categoriesQueryOptions());
  const [generalError, setGeneralError] = useState<string | null>(null);
  const wasOpen = useRef(false);
  const previouslyFocused = useRef<HTMLElement | null>(null);

  const {
    register,
    control,
    handleSubmit,
    reset,
    setError,
    clearErrors,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<IncomeScheduleFormValues>({
    resolver: zodResolver(incomeScheduleFormSchema),
    defaultValues: getIncomeScheduleFormDefaults(schedule),
  });

  useEffect(() => {
    if (open && !wasOpen.current) {
      reset(getIncomeScheduleFormDefaults(schedule));
      setGeneralError(null);
      clearErrors();
    }
    wasOpen.current = open;
  }, [open, reset, clearErrors, schedule]);

  const amount = watch("amount");
  const amountPreview =
    /^\d+$/.test(amount) && Number.isSafeInteger(Number(amount))
      ? formatIDR(Number(amount))
      : null;
  const categoryOptions = (categoriesQuery.data ?? []).filter(
    (category) => category.kind === "income",
  );
  const isEditing = schedule !== null;
  const modalTitle = isEditing ? "Edit schedule" : "Add schedule";
  const modalDescription = isEditing
    ? "Update this scheduled income."
    : "Create a recurring income schedule.";
  const submitLabel = isEditing ? "Save" : "Save schedule";

  const onSubmit = handleSubmit(async (values) => {
    setGeneralError(null);
    clearErrors();

    try {
      if (schedule) {
        await updateIncomeSchedule(
          schedule.id,
          toUpdateIncomeScheduleInput(values),
        );
      } else {
        await createIncomeSchedule(toCreateIncomeScheduleInput(values));
      }
      await queryClient.invalidateQueries({
        queryKey: ["income-schedules"],
      });
      reset(getIncomeScheduleFormDefaults(schedule));
      onOpenChange(false);
      toast.success(isEditing ? "Schedule updated" : "Schedule created");
    } catch (error) {
      if (!(error instanceof ApiError)) {
        setGeneralError(
          isEditing
            ? "Unable to update schedule. Try again."
            : "Unable to create schedule. Try again.",
        );
        return;
      }

      const general: string[] = [];
      for (const issue of error.issues) {
        const field = issue.path[0];
        if (isScheduleField(field)) {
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
    reset(getIncomeScheduleFormDefaults(schedule));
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
          <div className="flex flex-col gap-2">
            <Label htmlFor="schedule-description">Description</Label>
            <Input
              id="schedule-description"
              className="min-h-11 md:min-h-0"
              autoComplete="off"
              maxLength={500}
              placeholder="e.g. Monthly salary"
              aria-invalid={Boolean(errors.description)}
              aria-describedby={
                errors.description ? "schedule-description-error" : undefined
              }
              {...register("description")}
            />
            {errors.description?.message ? (
              <p
                id="schedule-description-error"
                className="text-sm text-destructive"
              >
                {errors.description.message}
              </p>
            ) : null}
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="schedule-amount">Amount</Label>
            <Controller
              control={control}
              name="amount"
              render={({ field }) => (
                <Input
                  id="schedule-amount"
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
                      ? "schedule-amount-preview schedule-amount-error"
                      : "schedule-amount-preview"
                  }
                />
              )}
            />
            <p
              id="schedule-amount-preview"
              className="text-sm text-muted-foreground tabular-nums"
            >
              {amountPreview ? `Preview: ${amountPreview}` : "Whole rupiah only."}
            </p>
            {errors.amount?.message ? (
              <p id="schedule-amount-error" className="text-sm text-destructive">
                {errors.amount.message}
              </p>
            ) : null}
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="schedule-category">Category</Label>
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
                    id="schedule-category"
                    className="min-h-11 w-full md:min-h-0"
                    aria-invalid={Boolean(errors.categoryId)}
                    aria-describedby={
                      errors.categoryId
                        ? "schedule-category-help schedule-category-error"
                        : "schedule-category-help"
                    }
                  >
                    <SelectValue placeholder="Uncategorized" />
                  </SelectTrigger>
                  <SelectContent className="[&_[role=option]]:min-h-11 md:[&_[role=option]]:min-h-0">
                    <SelectItem value="none">Uncategorized</SelectItem>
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
              id="schedule-category-help"
              className="text-sm text-muted-foreground"
            >
              {categoriesQuery.isPending
                ? "Loading categories…"
                : "Only income categories are shown."}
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
                id="schedule-category-error"
                className="text-sm text-destructive"
              >
                {errors.categoryId.message}
              </p>
            ) : null}
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="schedule-day">Day of month</Label>
            <Input
              id="schedule-day"
              type="number"
              min={1}
              max={31}
              step={1}
              className="min-h-11 md:min-h-0"
              inputMode="numeric"
              aria-invalid={Boolean(errors.dayOfMonth)}
              aria-describedby={
                errors.dayOfMonth
                  ? "schedule-day-help schedule-day-error"
                  : "schedule-day-help"
              }
              {...register("dayOfMonth", { valueAsNumber: true })}
            />
            <p
              id="schedule-day-help"
              className="text-sm text-muted-foreground"
            >
              If the selected day does not exist, posting occurs on the last day
              of that month.
            </p>
            {errors.dayOfMonth?.message ? (
              <p id="schedule-day-error" className="text-sm text-destructive">
                {errors.dayOfMonth.message}
              </p>
            ) : null}
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="schedule-time">Time</Label>
            <Input
              id="schedule-time"
              type="time"
              step={60}
              className="min-h-11 md:min-h-0"
              aria-invalid={Boolean(errors.timeOfDay)}
              aria-describedby={
                errors.timeOfDay
                  ? "schedule-time-help schedule-time-error"
                  : "schedule-time-help"
              }
              {...register("timeOfDay")}
            />
            <p
              id="schedule-time-help"
              className="text-sm text-muted-foreground"
            >
              Timezone: {timezone}
            </p>
            {errors.timeOfDay?.message ? (
              <p id="schedule-time-error" className="text-sm text-destructive">
                {errors.timeOfDay.message}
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
