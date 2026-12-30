import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, Tags, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError } from "@/lib/api-client";
import {
  categoriesQueryOptions,
  deleteCategory,
  merchantRulesQueryOptions,
  type Category,
} from "../api";
import { CategoryForm } from "./category-form";
import { MerchantRulesDialog } from "./merchant-rules-dialog";

const INVALIDATION_KEYS: readonly (readonly string[])[] = [
  ["categories"],
  ["transactions"],
  ["reports"],
  ["income-schedules"],
];

const COLLAPSED_RULE_LIMIT = 5;

function CategoryRulesCell({ category }: { category: Category }) {
  const rulesQuery = useQuery(
    merchantRulesQueryOptions(category.id, category.kind === "expense"),
  );
  const [expanded, setExpanded] = useState(false);
  const rulesListId = `category-rules-${category.id}`;

  if (category.kind === "income") {
    return <span className="text-muted-foreground">N/A</span>;
  }
  if (rulesQuery.isPending) {
    return (
      <span role="status" className="text-sm text-muted-foreground">
        Loading rules...
      </span>
    );
  }
  if (rulesQuery.isError) {
    return <span className="text-sm text-negative">Unable to load rules</span>;
  }

  const rules = rulesQuery.data ?? [];
  if (rules.length === 0) {
    return <span className="text-sm text-muted-foreground">No rules</span>;
  }

  const hasOverflow = rules.length > COLLAPSED_RULE_LIMIT;
  const visibleRules =
    hasOverflow && !expanded ? rules.slice(0, COLLAPSED_RULE_LIMIT) : rules;
  const remainingRules = rules.length - COLLAPSED_RULE_LIMIT;

  return (
    <div className="flex max-w-[340px] flex-col items-start gap-1">
      <ul
        id={rulesListId}
        className="flex flex-wrap gap-1"
        aria-label={`Rules for ${category.name}`}
      >
        {visibleRules.map((rule) => (
          <li key={rule.id}>
            <Badge
              variant="secondary"
              className="max-w-56 truncate"
              title={rule.merchant}
            >
              {rule.merchant}
            </Badge>
          </li>
        ))}
      </ul>
      {hasOverflow ? (
        <Button
          type="button"
          variant="ghost"
          size="xs"
          className="h-8 px-2 text-xs text-muted-foreground md:h-6"
          aria-expanded={expanded}
          aria-controls={rulesListId}
          aria-label={
            expanded
              ? `Collapse rules for ${category.name}`
              : `Show ${remainingRules} more rules for ${category.name}`
          }
          onClick={() => setExpanded((current) => !current)}
        >
          {expanded ? "Show less" : `+${remainingRules} more`}
        </Button>
      ) : null}
    </div>
  );
}

function CategoriesPage() {
  const queryClient = useQueryClient();
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const normalizedSearch = debouncedSearch.trim().slice(0, 100);
  const searchPending =
    searchInput.trim().slice(0, 100) !== normalizedSearch;
  const categoriesQuery = useQuery(categoriesQueryOptions(normalizedSearch));
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Category | null>(null);
  const [rulesCategory, setRulesCategory] = useState<Category | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Category | null>(null);
  const [deletePending, setDeletePending] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useEffect(() => {
    const timeout = setTimeout(() => {
      setDebouncedSearch(searchInput);
    }, 300);
    return () => clearTimeout(timeout);
  }, [searchInput]);

  function clearSearch() {
    setSearchInput("");
    setDebouncedSearch("");
  }

  function openCreate() {
    setEditing(null);
    setFormOpen(true);
  }

  function openEdit(category: Category) {
    setEditing(category);
    setFormOpen(true);
  }

  function openRules(category: Category) {
    setFormOpen(false);
    setEditing(null);
    setRulesCategory(category);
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
        <Button className="h-11 lg:h-9" onClick={openCreate}>
          <Plus aria-hidden="true" className="size-4" />
          Add category
        </Button>
      </header>

      <Card>
        <CardContent className="pt-6">
          <div className="flex flex-col gap-2">
            <Label htmlFor="categories-search">Search categories</Label>
            <Input
              id="categories-search"
              type="search"
              maxLength={100}
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="pt-6">
          {!searchPending && categoriesQuery.isError && !categoriesQuery.data ? (
            <div className="flex flex-col items-start gap-2">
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
            </div>
          ) : searchPending || categoriesQuery.isPending ? (
            <div className="space-y-2" aria-busy="true">
              {Array.from({ length: 3 }, (_, index) => (
                <Skeleton key={index} className="h-10 w-full" />
              ))}
            </div>
          ) : categories.length === 0 ? (
            <div className="flex flex-col items-start gap-2">
              <Tags
                aria-hidden="true"
                className="size-5 text-muted-foreground"
              />
              <p className="text-sm font-medium">
                {normalizedSearch ? "No categories match" : "No categories yet"}
              </p>
              <p className="text-sm text-muted-foreground">
                {normalizedSearch
                  ? "Try a different name or merchant rule."
                  : "Add your first category to group transactions."}
              </p>
              {normalizedSearch ? (
                <Button
                  type="button"
                  variant="outline"
                  className="h-11 md:h-7"
                  onClick={clearSearch}
                >
                  Clear search
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  className="h-11 md:h-7"
                  aria-label="Add first category"
                  onClick={openCreate}
                >
                  Add category
                </Button>
              )}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[768px] text-sm">
                <caption className="sr-only">Categories</caption>
                <thead>
                  <tr className="border-b text-left text-xs text-muted-foreground">
                    <th scope="col" className="py-2 pr-3 font-medium">
                      Category
                    </th>
                    <th scope="col" className="py-2 pr-3 font-medium">
                      Kind
                    </th>
                    <th scope="col" className="py-2 pr-3 font-medium">
                      Rules
                    </th>
                    <th
                      scope="col"
                      className="py-2 pl-3 text-right font-medium"
                    >
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {categories.map((category) => (
                    <tr key={category.id} className="border-b last:border-0">
                      <td className="max-w-[280px] truncate py-3 pr-3 font-medium">
                        {category.name}
                      </td>
                      <td className="py-3 pr-3 whitespace-nowrap">
                        <Badge variant="outline">
                          {category.kind === "income" ? "Income" : "Expense"}
                        </Badge>
                      </td>
                      <td className="max-w-[360px] py-3 pr-3">
                        <CategoryRulesCell category={category} />
                      </td>
                      <td className="py-3 pl-3">
                        <div className="flex shrink-0 justify-end gap-1">
                          {category.kind === "expense" ? (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="h-11 md:h-8"
                              aria-label={`Add rules for ${category.name}`}
                              onClick={() => {
                                openRules(category);
                              }}
                            >
                              Add rules
                            </Button>
                          ) : null}
                          <Button
                            type="button"
                            variant="default"
                            size="icon"
                            className="size-11 md:size-8"
                            aria-label={`Edit ${category.name}`}
                            title={`Edit ${category.name}`}
                            onClick={() => {
                              openEdit(category);
                            }}
                          >
                            <Pencil aria-hidden="true" />
                          </Button>
                          <Button
                            type="button"
                            variant="destructive"
                            size="icon"
                            className="size-11 md:size-8"
                            aria-label={`Delete ${category.name}`}
                            title={`Delete ${category.name}`}
                            onClick={() => {
                              openDelete(category);
                            }}
                          >
                            <Trash2 aria-hidden="true" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <CategoryForm
        open={formOpen}
        onOpenChange={(open) => {
          setFormOpen(open);
          if (!open) setEditing(null);
        }}
        category={editing}
        defaultKind="expense"
        onManageRules={openRules}
      />

      <MerchantRulesDialog
        open={rulesCategory !== null}
        onOpenChange={(open) => {
          if (!open) setRulesCategory(null);
        }}
        category={rulesCategory}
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
