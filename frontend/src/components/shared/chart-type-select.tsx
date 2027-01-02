import { useId } from "react";
import { Label } from "@/components/ui/label";
import type { ChartType, ChartTypeOption } from "./chart-type-options";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

type ChartTypeSelectProps = {
  title: string;
  value: ChartType;
  options: readonly ChartTypeOption[];
  onValueChange: (value: ChartType) => void;
};

export function ChartTypeSelect({
  title,
  value,
  options,
  onValueChange,
}: ChartTypeSelectProps) {
  const id = useId();
  const selectedLabel = options.find((option) => option.value === value)?.label;

  return (
    <div className="flex items-center gap-2">
      <Label htmlFor={id} className="text-xs text-muted-foreground">
        Chart type
      </Label>
      <Select
        value={value}
        onValueChange={(nextValue) => {
          const selected = options.find(
            (option) => option.value === nextValue,
          );
          if (selected) onValueChange(selected.value);
        }}
      >
        <SelectTrigger
          id={id}
          className="w-36"
          aria-label={`${title} chart type`}
        >
          <SelectValue>{selectedLabel}</SelectValue>
        </SelectTrigger>
        <SelectContent align="end">
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
