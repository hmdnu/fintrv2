import { Button } from "@/components/ui/button";

type WidgetErrorProps = {
  message: string;
  onRetry: () => void;
};

export function WidgetError({ message, onRetry }: WidgetErrorProps) {
  return (
    <div className="flex flex-col items-start gap-2" role="alert">
      <p className="text-sm text-negative">{message}</p>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="h-11 lg:h-7"
        onClick={onRetry}
      >
        Retry
      </Button>
    </div>
  );
}
