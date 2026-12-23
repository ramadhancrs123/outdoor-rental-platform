import { useState } from "react";
import { Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { AkashaAssistantDialog } from "./assistant-dialog";

type AkashaAssistantEntryProps = {
  compact?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  showOnMobile?: boolean;
};

export function AkashaAssistantEntry({
  compact = false,
  open,
  onOpenChange,
  showOnMobile = true,
}: AkashaAssistantEntryProps) {
  const [internalOpen, setInternalOpen] = useState(false);
  const dialogOpen = open ?? internalOpen;
  const updateOpen = (nextOpen: boolean) => {
    if (onOpenChange) onOpenChange(nextOpen);
    else setInternalOpen(nextOpen);
  };

  return (
    <>
      <Button
        type="button"
        onClick={() => updateOpen(true)}
        aria-label="Buka Akasha Assistant"
        title="Akasha Assistant"
        className={cn(
          "group fixed z-[65] size-[52px] rounded-2xl border border-primary-foreground/15 bg-primary text-primary-foreground shadow-[0_10px_28px_rgba(0,0,0,.2)] transition-all duration-200 hover:-translate-y-1 hover:shadow-[0_14px_36px_rgba(0,0,0,.26)] focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 motion-reduce:transition-none",
          !showOnMobile && "hidden lg:flex",
          compact ? "bottom-[calc(5.25rem+env(safe-area-inset-bottom))] right-4 lg:bottom-6 lg:right-6" : "bottom-[5.5rem] right-4 lg:bottom-6 lg:right-6",
        )}
      >
        <span className="pointer-events-none absolute inset-0 rounded-2xl bg-white/10 opacity-0 transition-opacity group-hover:opacity-100" />
        <Sparkles className="relative size-5 transition-transform duration-300 group-hover:rotate-12 group-hover:scale-110 motion-reduce:transition-none" />
        <span className="sr-only">Akasha Assistant</span>
      </Button>
      <AkashaAssistantDialog open={dialogOpen} onOpenChange={updateOpen} />
    </>
  );
}
