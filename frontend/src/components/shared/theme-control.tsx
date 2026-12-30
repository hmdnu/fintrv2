import { Monitor, Moon, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { isThemePreference } from "@/lib/theme";
import { cn } from "@/lib/utils";
import { useTheme } from "./theme-context";

const themeItems = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "system", label: "System", icon: Monitor },
] as const;

export function ThemeControl({ className }: { className?: string }) {
  const { preference, setPreference } = useTheme();
  const currentTheme =
    themeItems.find((item) => item.value === preference) ?? themeItems[2]!;
  const CurrentIcon = currentTheme.icon;

  return (
    <div className={cn("flex items-center justify-between gap-3", className)}>
      <span className="text-xs font-medium text-muted-foreground">Theme</span>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label={`Theme: ${currentTheme.label}`}
            title={`Theme: ${currentTheme.label}`}
            className="size-11 cursor-pointer rounded-full border-2 text-primary-text hover:bg-primary-subtle hover:text-primary-text data-[state=open]:border-primary-text data-[state=open]:bg-primary-subtle"
          >
            <CurrentIcon aria-hidden="true" className="size-[18px]" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" sideOffset={8} className="w-44">
          <DropdownMenuLabel>Theme</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={preference}
            onValueChange={(value) => {
              if (isThemePreference(value)) {
                setPreference(value);
              }
            }}
          >
            {themeItems.map((item) => (
              <DropdownMenuRadioItem
                key={item.value}
                value={item.value}
                className="min-h-11 cursor-pointer gap-2 px-2"
              >
                <item.icon aria-hidden="true" className="size-[18px]" />
                {item.label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
