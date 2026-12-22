import { Toaster as SonnerToaster, toast } from "sonner";
import { useUserSettingsContext } from "../../lib/UserSettingsContext.js";

export { toast };

export function Toaster() {
  const { polarity } = useUserSettingsContext();
  return (
    <SonnerToaster
      theme={polarity}
      className="toaster group"
      toastOptions={{
        unstyled: true,
        classNames: {
          toast:
            "group toast bg-surface text-text-primary border border-border-subtle shadow-xl rounded-lg font-sans p-4 flex items-center gap-3 w-full",
          description: "text-text-secondary text-xs",
          actionButton:
            "bg-primary text-primary-fg hover:bg-primary-hover font-semibold text-xs px-3 py-1.5 rounded-md",
          cancelButton:
            "bg-surface text-text-secondary hover:bg-surface-hover border border-border-input text-xs px-3 py-1.5 rounded-md",
          success: "text-success",
          error: "text-destructive-text",
          warning: "text-warning",
          info: "text-text-primary",
        },
      }}
    />
  );
}
