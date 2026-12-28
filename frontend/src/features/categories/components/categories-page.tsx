import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Tags } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError } from "@/lib/api-client";
import {
  categoriesQueryOptions,
  deleteCategory,
  type Category,
} from "../api";
import { CategoryForm } from "./category-form";

const INVALIDATION_KEYS: readonly (readonly string[])[] = [
  ["categories"],
  ["transactions"],
  ["reports"],
  ["income-schedules"],
];

const SECTIONS = [
  {
    kind: "income",
    title: "Income",
    emptyCopy: "Add an income category to group money received.",
  },
  {
    kind: "expense",
    title: "Expense",
    emptyCopy: "Add an expense category to group money spent.",
  },
] as const;

function CategoriesPage() {
  const queryClient = useQueryClient();
  const categoriesQuery = useQuery(categoriesQueryOptions());
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Category | null>(null);
  const [createKind, setCreateKind] = useState<"income" | "expense">(
    "expense",
  );
  const [deleteTarget, setDeleteTarget] = useState<Category | null>(null);
  const [deletePending, setDeletePending] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  function openCreate(kind: "income" | "expense") {
    setEditing(null);
    setCreateKind(kind);
    setFormOpen(true);
  }

  function openEdit(category: Category) {
    setEditing(category);
    setFormOpen(true);
  }

  function openDelete(category: Category) {
    setDeleteTarget(category);
    setDeleteError(null);
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setDeletePending(true);
    setDeleteError(null);
    try {
      await deleteCategory(deleteTarget.id);
      await Promise.all(
        INVALIDATION_KEYS.map((queryKey) =>
          queryClient.invalidateQueries({ queryKey }),
        ),
      );
      setDeleteTarget(null);
      toast.success("Category deleted");
    } catch (error) {
      setDeleteError(
        error instanceof ApiError
          ? error.message
          : "Unable to delete category. Try again.",
      );
    } finally {
      setDeletePending(false);
    }
  }

  const categories = categoriesQuery.data ?? [];

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold">Categories</h1>
          <p className="text-sm text-muted-foreground">
            Group transactions by income and expense categories.
          </p>
        </div>
        <Button
          className="h-11 lg:h-9"
          onClick={() => {
            openCreate("expense");
          }}
        >
          <Plus aria-hidden="true" className="size-4" />
          Add category
        </Button>
      </header>

      {categoriesQuery.isError && !categoriesQuery.data ? (
        <Card>
          <CardContent className="flex flex-col items-start gap-2 pt-6">
            <p className="text-sm text-negative">Unable to load categories</p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-11 md:h-7"
              onClick={() => {
                void categoriesQuery.refetch();
              }}
            >
              Retry
            </Button>
          </CardContent>
        </Card>
      ) : (
        SECTIONS.map((section) => {
          const rows = categories.filter(
            (category) => category.kind === section.kind,
          );

          return (
            <Card key={section.kind}>
              <CardHeader>
                <CardTitle role="heading" aria-level={2}>
                  {section.title}
                </CardTitle>
              </CardHeader>
              <CardContent>
                {categoriesQuery.isPending ? (
                  <div className="space-y-2" aria-busy="true">
                    {Array.from({ length: 3 }, (_, index) => (
                      <Skeleton key={index} className="h-10 w-full" />
                    ))}
                  </div>
                ) : rows.length === 0 ? (
                  <div className="flex flex-col items-start gap-2">
                    <Tags
                      aria-hidden="true"
                      className="size-5 text-muted-foreground"
                    />
                    <p className="text-sm font-medium">
                      No {section.title.toLowerCase()} categories yet
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {section.emptyCopy}
                    </p>
                    <Button
                      type="button"
                      variant="outline"
                      className="h-11 md:h-7"
                      onClick={() => {
                        openCreate(section.kind);
                      }}
                    >
                      Add category
                    </Button>
                  </div>
                ) : (
                  <ul className="divide-y">
                    {rows.map((category) => (
                      <li
                        key={category.id}
                        className="flex min-h-12 items-center justify-between gap-2 py-2"
                      >
                        <span className="truncate text-sm font-medium">
                          {category.name}
                        </span>
                        <div className="flex shrink-0 gap-1">
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-11 md:h-8"
                            aria-label={`Edit ${category.name}`}
                            onClick={() => {
                              openEdit(category);
                            }}
                          >
                            Edit
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-11 md:h-8"
                            aria-label={`Delete ${category.name}`}
                            onClick={() => {
                              openDelete(category);
                            }}
                          >
                            Delete
                          </Button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          );
        })
      )}

      <CategoryForm
        open={formOpen}
        onOpenChange={(open) => {
          setFormOpen(open);
          if (!open) setEditing(null);
        }}
        category={editing}
        defaultKind={createKind}
      />

      <ConfirmDialog
        open={deleteTarget !== null}
        title="Delete category"
        description="This deletes the category. Existing transactions keep their history."
        confirmLabel="Delete"
        pending={deletePending}
        error={deleteError}
        onOpenChange={(open) => {
          if (!open) {
            setDeleteTarget(null);
            setDeleteError(null);
          }
        }}
        onConfirm={confirmDelete}
      />
    </div>
  );
}

export default CategoriesPage;
