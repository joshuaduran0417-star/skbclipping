"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Loader2, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";

export function AdminTaskCancelButton({ taskId }: { taskId: string }) {
  const t = useTranslations("admin.processing");
  const router = useRouter();
  const [isLoading, setIsLoading] = useState(false);
  const [isCancelled, setIsCancelled] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const cancelTask = async () => {
    if (!window.confirm(t("confirmCancel"))) {
      return;
    }

    setIsLoading(true);
    setError(null);
    try {
      const response = await fetch(`/api/admin/tasks/${encodeURIComponent(taskId)}/cancel`, {
        method: "POST",
      });
      const data = (await response.json().catch(() => ({}))) as {
        detail?: string;
        error?: string;
        cancelled?: boolean;
      };
      if (!response.ok) {
        throw new Error(data.detail || data.error || t("cancelFailed"));
      }
      if (data.cancelled === false) {
        throw new Error(t("noLongerActive"));
      }
      setIsCancelled(true);
      router.refresh();
    } catch (cancelError) {
      setError(cancelError instanceof Error ? cancelError.message : t("cancelFailed"));
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="flex flex-col items-end gap-1">
      {isCancelled ? (
        <span className="text-xs text-muted-foreground" role="status">{t("cancelled")}</span>
      ) : (
        <Button
          type="button"
          size="sm"
          variant="destructive"
          onClick={cancelTask}
          disabled={isLoading}
        >
          {isLoading ? <Loader2 className="animate-spin" aria-hidden="true" /> : <XCircle aria-hidden="true" />}
          {isLoading ? t("cancelling") : t("cancel")}
        </Button>
      )}
      {error && <span className="max-w-48 text-xs text-destructive" role="alert">{error}</span>}
    </div>
  );
}
