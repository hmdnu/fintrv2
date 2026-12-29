import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { RoutePending } from "@/app/route-state";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError } from "@/lib/api-client";
import { formatIDR } from "@/lib/format";
import { currentUserQueryOptions } from "@/features/auth/api";
import { categoriesQueryOptions } from "@/features/categories/api";
import {
  deleteIncomeSchedule,
  incomeSchedulesQueryOptions,
  type IncomeSchedule,
} from "../api";
import { IncomeScheduleForm } from "./income-schedule-form";

function scheduleCategoryName(
  schedule: IncomeSchedule,
  categoryNames: ReadonlyMap<string, string>,
): string {
  if (schedule.categoryId === null) return "Uncategorized";
  return categoryNames.get(schedule.categoryId) ?? "Uncategorized";
}

type IncomeSchedulesViewProps = {
  timezone: string;
};

function IncomeSchedulesView({ timezone }: IncomeSchedulesViewProps) {
  const queryClient = useQueryClient();
  const schedulesQuery = useQuery(incomeSchedulesQueryOptions());
  const categoriesQuery = useQuery(categoriesQueryOptions());
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<IncomeSchedule | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<IncomeSchedule | null>(
    null,
  );
  const [deletePending, setDeletePending] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const categoryNames = new Map<string, string>();
  for (const category of categoriesQuery.data ?? []) {
    categoryNames.set(category.id, category.name);
  }

  function openCreate() {
    setEditing(null);
    setFormOpen(true);
  }

  function openEdit(schedule: IncomeSchedule) {
    setEditing(schedule);
    setFormOpen(true);
  }

  function openDelete(schedule: IncomeSchedule) {
    setDeleteTarget(schedule);
    setDeleteError(null);
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setDeletePending(true);
    setDeleteError(null);
    try {
      await deleteIncomeSchedule(deleteTarget.id);
      await queryClient.invalidateQueries({
        queryKey: ["income-schedules"],
      });
      setDeleteTarget(null);
      toast.success("Schedule deleted");
    } catch (error) {
      setDeleteError(
        error instanceof ApiError
          ? error.message
          : "Unable to delete schedule. Try again.",
      );
    } finally {
      setDeletePending(false);
    }
  }

  const schedules = schedulesQuery.data ?? [];

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold">Scheduled income</h1>
          <p className="text-sm text-muted-foreground">
            Automate recurring income postings.
          </p>
        </div>
        <Button className="h-11 lg:h-9" onClick={openCreate}>
          <Plus aria-hidden="true" className="size-4" />
          Add schedule
        </Button>
      </header>

      <Card>
        <CardContent className="pt-6">
          {schedulesQuery.isPending ? (
            <div className="space-y-2" aria-busy="true">
              {Array.from({ length: 3 }, (_, index) => (
                <Skeleton key={index} className="h-14 w-full" />
              ))}
            </div>
          ) : schedulesQuery.isError && schedules.length === 0 ? (
            <div className="flex flex-col items-start gap-2">
              <p className="text-sm text-negative">Unable to load schedules</p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-11 md:h-7"
                onClick={() => {
                  void schedulesQuery.refetch();
                }}
              >
                Retry
              </Button>
            </div>
          ) : schedules.length === 0 ? (
            <div className="flex flex-col items-start gap-2">
              <CalendarClock
                aria-hidden="true"
                className="size-5 text-muted-foreground"
              />
              <p className="text-sm font-medium">No schedules yet</p>
              <p className="text-sm text-muted-foreground">
                Add a schedule to post recurring income automatically.
              </p>
              <Button
                type="button"
                variant="outline"
                className="h-11 md:h-7"
                onClick={openCreate}
              >
                Add schedule
              </Button>
            </div>
          ) : (
            <ul className="divide-y">
              {schedules.map((schedule) => (
                <li
                  key={schedule.id}
                  className="flex flex-col gap-2 py-3 md:flex-row md:items-center md:justify-between md:gap-4"
                >
                  <div className="min-w-0 space-y-1">
                    <p className="truncate text-sm font-medium">
                      {schedule.description}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {scheduleCategoryName(schedule, categoryNames)} · Day{" "}
                      {schedule.dayOfMonth} at {schedule.timeOfDay}
                    </p>
                  </div>
                  <div className="flex items-center justify-between gap-2 md:justify-end">
                    <span className="font-medium tabular-nums text-income">
                      +{formatIDR(schedule.amount)}
                    </span>
                    <div className="flex shrink-0 justify-end gap-1">
                      <Button
                        type="button"
                        variant="default"
                        size="icon"
                        className="size-11 md:size-8"
                        aria-label={`Edit ${schedule.description}`}
                        title={`Edit ${schedule.description}`}
                        onClick={() => {
                          openEdit(schedule);
                        }}
                      >
                        <Pencil aria-hidden="true" />
                      </Button>
                      <Button
                        type="button"
                        variant="destructive"
                        size="icon"
                        className="size-11 md:size-8"
                        aria-label={`Delete ${schedule.description}`}
                        title={`Delete ${schedule.description}`}
                        onClick={() => {
                          openDelete(schedule);
                        }}
                      >
                        <Trash2 aria-hidden="true" />
                      </Button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <IncomeScheduleForm
        open={formOpen}
        onOpenChange={(open) => {
          setFormOpen(open);
          if (!open) setEditing(null);
        }}
        timezone={timezone}
        schedule={editing}
      />

      <ConfirmDialog
        open={deleteTarget !== null}
        title="Delete schedule"
        description="This deletes the scheduled income. Posted transactions keep their history."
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

export default function IncomeSchedulesPage() {
  const { data: user } = useQuery(currentUserQueryOptions());

  if (!user) return <RoutePending />;

  return <IncomeSchedulesView timezone={user.timezone} />;
}
