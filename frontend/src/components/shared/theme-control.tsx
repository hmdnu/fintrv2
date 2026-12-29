import { useId } from "react";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@/components/ui/toggle-group";
import { isThemePreference } from "@/lib/theme";
import { cn } from "@/lib/utils";
import { useTheme } from "./theme-context";

const themeItems = [
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
  { value: "system", label: "System" },
] as const;

export function ThemeControl({ className }: { className?: string }) {
  const labelId = useId();
  const { preference, setPreference } = useTheme();

  return (
    <div className={cn("flex flex-col gap-2", className)}>
      <span
        id={labelId}
        className="text-xs font-medium text-muted-foreground"
      >
        Theme
      </span>
      <ToggleGroup
        type="single"
        value={preference}
        onValueChange={(value) => {
          if (isThemePreference(value)) {
            setPreference(value);
          }
        }}
        aria-labelledby={labelId}
        variant="outline"
        className="grid w-full grid-cols-3"
      >
        {themeItems.map((item) => (
          <ToggleGroupItem
            key={item.value}
            value={item.value}
            className="min-h-11 flex-1 border-2! px-2 text-xs data-[state=on]:border-primary-text! data-[state=on]:bg-primary-subtle! data-[state=on]:text-primary-text! data-[state=on]:hover:bg-primary-subtle! data-[state=on]:hover:text-primary-text!"
          >
            {item.label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  );
}
