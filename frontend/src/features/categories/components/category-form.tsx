import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Controller, useForm } from "react-hook-form";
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
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  createCategory,
  updateCategory,
  type Category,
  type CreateCategoryInput,
} from "../api";
import {
  categoryFormSchema,
  getCategoryFormDefaults,
  toCategoryInput,
  type CategoryFormValues,
} from "../schemas";

const CATEGORY_FIELDS = ["name", "kind"] as const;

type CategoryField = (typeof CATEGORY_FIELDS)[number];

function isCategoryField(value: unknown): value is CategoryField {
  return (
    typeof value === "string" &&
    (CATEGORY_FIELDS as readonly string[]).includes(value)
  );
}

const INVALIDATION_KEYS: readonly (readonly string[])[] = [
  ["categories"],
  ["transactions"],
  ["reports"],
  ["income-schedules"],
];

type CategoryFormProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  category?: Category | null;
  defaultKind?: CategoryFormValues["kind"];
};

export function CategoryForm({
  open,
  onOpenChange,
  category = null,
  defaultKind = "expense",
}: CategoryFormProps) {
  const isDesktop = useMediaQuery("(min-width: 768px)");
  const queryClient = useQueryClient();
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
    formState: { errors, isSubmitting },
  } = useForm<CategoryFormValues>({
    resolver: zodResolver(categoryFormSchema),
    defaultValues: category
      ? getCategoryFormDefaults(category)
      : { name: "", kind: defaultKind },
  });

  useEffect(() => {
    if (open && !wasOpen.current) {
      reset(
        category
          ? getCategoryFormDefaults(category)
          : { name: "", kind: defaultKind },
      );
      setGeneralError(null);
      clearErrors();
    }
    wasOpen.current = open;
  }, [open, reset, clearErrors, category, defaultKind]);

  const isEditing = category !== null;
  const modalTitle = isEditing ? "Edit category" : "Add category";
  const modalDescription = isEditing
    ? "Update this category's name or kind."
    : "Create a category to group your transactions.";
  const submitLabel = isEditing ? "Save" : "Save category";

  const onSubmit = handleSubmit(async (values) => {
    setGeneralError(null);
    clearErrors();

    let input: CreateCategoryInput;
    try {
      input = toCategoryInput(values);
    } catch {
      setGeneralError("Enter a valid category.");
      return;
    }

    try {
      if (category) {
        await updateCategory(category.id, input);
      } else {
        await createCategory(input);
      }
      await Promise.all(
        INVALIDATION_KEYS.map((queryKey) =>
          queryClient.invalidateQueries({ queryKey }),
        ),
      );
      reset(
        category
          ? getCategoryFormDefaults(category)
          : { name: "", kind: defaultKind },
      );
      onOpenChange(false);
      toast.success(category ? "Category updated" : "Category created");
    } catch (error) {
      if (!(error instanceof ApiError)) {
        setGeneralError(
          category
            ? "Unable to update category. Try again."
            : "Unable to create category. Try again.",
        );
        return;
      }

      const general: string[] = [];
      for (const issue of error.issues) {
        const field = issue.path[0];
        if (isCategoryField(field)) {
          setError(field, { type: "server", message: issue.message });
        } else {
          general.push(issue.message);
        }
      }

      if (error.reason === "category_name_taken") {
        setError("name", { type: "server", message: error.message });
      } else if (error.reason === "category_in_use" && isEditing) {
        setError("kind", { type: "server", message: error.message });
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
    reset(
      category
        ? getCategoryFormDefaults(category)
        : { name: "", kind: defaultKind },
    );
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
            <Label htmlFor="category-name">Name</Label>
            <Input
              id="category-name"
              className="min-h-11 md:min-h-0"
              autoComplete="off"
              maxLength={128}
              placeholder="e.g. Groceries"
              aria-invalid={Boolean(errors.name)}
              aria-describedby={
                errors.name ? "category-name-error" : undefined
              }
              {...register("name")}
            />
            {errors.name?.message ? (
              <p id="category-name-error" className="text-sm text-destructive">
                {errors.name.message}
              </p>
            ) : null}
          </div>

          <div className="flex flex-col gap-2">
            <Label id="category-kind-label">Kind</Label>
            <Controller
              control={control}
              name="kind"
              render={({ field }) => (
                <ToggleGroup
                  type="single"
                  variant="outline"
                  spacing={0}
                  role="group"
                  aria-labelledby="category-kind-label"
                  aria-invalid={Boolean(errors.kind)}
                  aria-describedby={
                    errors.kind ? "category-kind-error" : undefined
                  }
                  value={field.value}
                  onValueChange={(value) => {
                    if (value !== "income" && value !== "expense") return;
                    field.onChange(value);
                  }}
                  className="w-full"
                >
                  <ToggleGroupItem value="income" className="min-h-11 flex-1">
                    Income
                  </ToggleGroupItem>
                  <ToggleGroupItem value="expense" className="min-h-11 flex-1">
                    Expense
                  </ToggleGroupItem>
                </ToggleGroup>
              )}
            />
            {errors.kind?.message ? (
              <p id="category-kind-error" className="text-sm text-destructive">
                {errors.kind.message}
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
