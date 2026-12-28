import { Toaster } from "sonner";
import { useMediaQuery } from "@/hooks/use-media-query";

export function AppToaster() {
  const isDesktop = useMediaQuery("(min-width: 1024px)");

  return (
    <Toaster
      theme="light"
      position={isDesktop ? "bottom-right" : "bottom-center"}
      offset={isDesktop ? 16 : 80}
      mobileOffset={80}
    />
  );
}
