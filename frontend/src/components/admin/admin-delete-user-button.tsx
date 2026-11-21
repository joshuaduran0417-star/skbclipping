"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { AlertCircle, Loader2 } from "lucide-react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const KNOWN_ERRORS = [
  "CANNOT_DELETE_SELF",
  "EMAIL_MISMATCH",
  "USER_NOT_FOUND",
  "LAST_ADMIN",
  "STRIPE_CANCEL_FAILED",
] as const;

type KnownError = (typeof KNOWN_ERRORS)[number];
type ErrorKey = KnownError | "FORBIDDEN" | "generic";

function isKnownError(value: unknown): value is KnownError {
  return typeof value === "string" && (KNOWN_ERRORS as readonly string[]).includes(value);
}

export function AdminDeleteUserButton({ userId, email }: { userId: string; email: string }) {
  const t = useTranslations("admin");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [confirmation, setConfirmation] = useState("");
  const [isDeleting, setIsDeleting] = useState(false);
  const [errorKey, setErrorKey] = useState<ErrorKey | null>(null);

  const confirmed = confirmation.trim().toLowerCase() === email.trim().toLowerCase();
  const inputId = `admin-delete-user-${userId}`;

  const handleOpenChange = (next: boolean) => {
    if (isDeleting) return;
    setOpen(next);
    if (!next) {
      setConfirmation("");
      setErrorKey(null);
    }
  };

  const handleDelete = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!confirmed || isDeleting) return;

    setIsDeleting(true);
    setErrorKey(null);

    try {
      const response = await fetch(`/api/admin/users/${encodeURIComponent(userId)}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmEmail: confirmation.trim() }),
      });

      if (response.ok) {
        const data = await response.json().catch(() => ({}));
        const warnings: unknown[] = Array.isArray(data?.warnings) ? data.warnings : [];
        setOpen(false);
        setConfirmation("");
        setErrorKey(null);
        setIsDeleting(false);
        if (warnings.includes("APP_STORE_SUBSCRIPTION_ACTIVE")) {
          toast.warning(t("users.delete.appStoreWarning", { email }));
        } else {
          toast.success(t("users.delete.deleted", { email }));
        }
        router.refresh();
        return;
      }

      if (response.status === 401 || response.status === 403) {
        setErrorKey("FORBIDDEN");
      } else {
        const data = await response.json().catch(() => ({}));
        setErrorKey(isKnownError(data?.error) ? data.error : "generic");
      }
    } catch {
      setErrorKey("generic");
    }
    setIsDeleting(false);
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button type="button" variant="destructive" size="sm">{t("users.delete.action")}</Button>
      </DialogTrigger>
      <DialogContent>
        <form onSubmit={handleDelete} className="space-y-4">
          <DialogHeader>
            <DialogTitle>{t("users.delete.dialogTitle", { email })}</DialogTitle>
            <DialogDescription>{t("users.delete.dialogBody")}</DialogDescription>
          </DialogHeader>

          <Alert className="border-amber-200 bg-amber-50 dark:border-amber-900/60 dark:bg-amber-950/40">
            <AlertCircle className="h-4 w-4 text-amber-600" />
            <AlertDescription className="text-sm text-amber-800 dark:text-amber-200">
              {t("users.delete.appStoreNote")}
            </AlertDescription>
          </Alert>

          <div className="space-y-2">
            <Label htmlFor={inputId} className="text-sm font-normal">
              {t("users.delete.confirmLabel", { email })}
            </Label>
            <Input
              id={inputId}
              value={confirmation}
              onChange={(e) => setConfirmation(e.target.value)}
              autoComplete="off"
              disabled={isDeleting}
            />
          </div>

          {errorKey && (
            <Alert role="alert" className="border-red-200 bg-red-50 dark:border-red-900/60 dark:bg-red-950/40">
              <AlertCircle className="h-4 w-4 text-red-500" />
              <AlertDescription className="text-sm text-red-700 dark:text-red-300">
                {t(`users.delete.errors.${errorKey}`)}
              </AlertDescription>
            </Alert>
          )}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => handleOpenChange(false)} disabled={isDeleting}>
              {t("cancel")}
            </Button>
            <Button type="submit" variant="destructive" disabled={!confirmed || isDeleting}>
              {isDeleting ? <><Loader2 className="size-4 animate-spin" />{t("users.delete.deleting")}</> : t("users.delete.confirm")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
