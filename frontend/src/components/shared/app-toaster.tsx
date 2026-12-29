import { Toaster } from "sonner";
import { useTheme } from "@/components/shared/theme-context";
import { useMediaQuery } from "@/hooks/use-media-query";

export function AppToaster() {
  const isDesktop = useMediaQuery("(min-width: 1024px)");
  const { resolvedTheme } = useTheme();

  return (
    <Toaster
      theme={resolvedTheme}
      position={isDesktop ? "bottom-right" : "bottom-center"}
      offset={isDesktop ? 16 : 80}
      mobileOffset={80}
    />
  );
}
