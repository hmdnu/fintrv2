import type { ReactNode } from "react";
import { Pencil, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";

type RowActionsProps = {
  editLabel: string;
  onEdit: () => void;
  deleteLabel?: string;
  onDelete?: () => void;
  leading?: ReactNode;
};

export function RowActions({
  editLabel,
  onEdit,
  deleteLabel,
  onDelete,
  leading,
}: RowActionsProps) {
  const showDelete = deleteLabel !== undefined && onDelete !== undefined;

  return (
    <div className="flex shrink-0 items-center justify-end gap-1">
      {leading}
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="size-11 md:size-8"
        aria-label={editLabel}
        title={editLabel}
        onClick={onEdit}
      >
        <Pencil aria-hidden="true" />
      </Button>
      {showDelete ? (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-11 text-negative md:size-8"
          aria-label={deleteLabel}
          title={deleteLabel}
          onClick={onDelete}
        >
          <Trash2 aria-hidden="true" />
        </Button>
      ) : null}
    </div>
  );
}
