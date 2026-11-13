"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { ArrowLeft, Loader2, UserRound } from "lucide-react";
import { authClient, useSession } from "@/lib/auth-client";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";

export function AccountSettings() {
  const { data: session, isPending } = useSession();
  const t = useTranslations("settings.account");
  const [name, setName] = useState(session?.user?.name ?? "");
  const [username, setUsername] = useState(session?.user?.username ?? "");
  const [usernameStatus, setUsernameStatus] = useState<
    "idle" | "checking" | "available" | "taken" | "invalid" | "error"
  >("idle");
  const [image, setImage] = useState(session?.user?.image ?? "");
  const [newEmail, setNewEmail] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [profilePending, setProfilePending] = useState(false);
  const [emailPending, setEmailPending] = useState(false);
  const [passwordPending, setPasswordPending] = useState(false);

  useEffect(() => {
    if (!session?.user) return;
    setName(session.user.name);
    setUsername(session.user.username ?? "");
    setImage(session.user.image ?? "");
  }, [session?.user]);

  if (isPending) {
    return (
      <div role="status" className="mx-auto w-full max-w-3xl space-y-6 px-4 py-8 sm:px-8 md:py-10">
        <Skeleton className="h-9 w-48" />
        <Skeleton className="h-72 w-full rounded-2xl" />
        <Skeleton className="h-48 w-full rounded-2xl" />
      </div>
    );
  }

  if (!session?.user) {
    return (
      <main className="mx-auto max-w-md px-4 py-24 text-center">
        <h1 className="font-display text-3xl font-bold tracking-tight">{t("title")}</h1>
        <p className="mb-8 mt-3 text-muted-foreground">{t("signInRequired")}</p>
        <Link href="/sign-in">
          <Button>{t("signInRequired")}</Button>
        </Link>
      </main>
    );
  }

  const user = session.user;
  const displayName = name;
  const imageUrl = image;
  const normalizedUsername = username.trim().replace(/^@+/, "").toLowerCase();

  const checkUsernameAvailability = async () => {
    if (!normalizedUsername || normalizedUsername === user.username) {
      setUsernameStatus("idle");
      return;
    }
    if (!/^[a-z0-9_]{3,30}$/.test(normalizedUsername)) {
      setUsernameStatus("invalid");
      return;
    }

    setUsernameStatus("checking");
    try {
      const { data, error } = await authClient.isUsernameAvailable({
        username: normalizedUsername,
      });
      if (error) throw new Error(error.message);
      setUsernameStatus(data?.available ? "available" : "taken");
    } catch {
      setUsernameStatus("error");
    }
  };

  const handleProfileSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const nextName = displayName.trim();
    if (!nextName) {
      toast.error(t("profileFailed"));
      return;
    }

    const nextImage = image.trim();
    if (nextImage) {
      try {
        const parsed = new URL(nextImage);
        if (parsed.protocol !== "https:") throw new Error("Unsupported image URL protocol");
      } catch {
        toast.error(t("imageInvalid"));
        return;
      }
    }
    if (normalizedUsername && !/^[a-z0-9_]{3,30}$/.test(normalizedUsername)) {
      setUsernameStatus("invalid");
      toast.error(t("usernameInvalid"));
      return;
    }

    setProfilePending(true);
    try {
      if (normalizedUsername && normalizedUsername !== user.username) {
        const availability = await authClient.isUsernameAvailable({
          username: normalizedUsername,
        });
        if (availability.error) {
          throw new Error(availability.error.message || t("usernameCheckFailed"));
        }
        if (!availability.data?.available) {
          setUsernameStatus("taken");
          toast.error(t("usernameTaken"));
          return;
        }
      }

      const { error } = await authClient.updateUser({
        name: nextName,
        image: nextImage || null,
        ...(normalizedUsername ? { username: normalizedUsername } : {}),
      });
      if (error) throw new Error(error.message || t("profileFailed"));
      setName(nextName);
      setUsername(normalizedUsername);
      setImage(nextImage);
      setUsernameStatus("idle");
      toast.success(t("profileSaved"));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("profileFailed"));
    } finally {
      setProfilePending(false);
    }
  };

  const handleEmailSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const email = newEmail.trim().toLowerCase();
    if (!email || email === user.email.toLowerCase()) return;

    setEmailPending(true);
    try {
      const { error } = await authClient.changeEmail({
        newEmail: email,
        callbackURL: "/settings/account",
      });
      if (error) throw new Error(error.message || t("emailFailed"));
      setNewEmail("");
      toast.success(t("emailSent"));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("emailFailed"));
    } finally {
      setEmailPending(false);
    }
  };

  const handlePasswordSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (newPassword !== confirmPassword) {
      toast.error(t("passwordMismatch"));
      return;
    }
    if (newPassword.length < 8) {
      toast.error(t("passwordTooShort"));
      return;
    }

    setPasswordPending(true);
    try {
      const { error } = await authClient.changePassword({
        currentPassword,
        newPassword,
        revokeOtherSessions: true,
      });
      if (error) throw new Error(error.message || t("passwordFailed"));
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      toast.success(t("passwordChanged"));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("passwordFailed"));
    } finally {
      setPasswordPending(false);
    }
  };

  return (
    <main className="mx-auto w-full max-w-3xl space-y-6 px-4 pb-16 pt-8 sm:px-8 md:pt-10">
      <div>
        <Link href="/settings" className="mb-4 inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" />
          {t("backToSettings")}
        </Link>
        <h1 className="font-display text-3xl font-bold tracking-tight">{t("title")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t("intro")}</p>
      </div>

      <section className="rounded-2xl border bg-background">
        <div className="flex items-start gap-3 border-b px-5 py-4">
          <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted">
            <UserRound className="size-4" />
          </span>
          <div>
            <h2 className="text-sm font-semibold">{t("profile")}</h2>
            <p className="text-xs text-muted-foreground">{t("profileDescription")}</p>
          </div>
        </div>
        <form className="space-y-5 p-5" onSubmit={handleProfileSubmit}>
          <div className="flex items-center gap-4">
            <Avatar className="size-16">
              {imageUrl && <AvatarImage src={imageUrl} alt="" />}
              <AvatarFallback>{user.name.trim().slice(0, 2).toUpperCase()}</AvatarFallback>
            </Avatar>
            <div className="min-w-0 flex-1 space-y-2">
              <Label htmlFor="account-image">{t("image")}</Label>
              <Input
                id="account-image"
                type="url"
                inputMode="url"
                autoComplete="url"
                placeholder="https://"
                value={imageUrl}
                onChange={(event) => setImage(event.target.value)}
                aria-describedby="account-image-hint"
                maxLength={2048}
              />
              <p id="account-image-hint" className="text-xs text-muted-foreground">{t("imageHint")}</p>
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="account-username">{t("username")}</Label>
            <div className="relative">
              <span aria-hidden className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">@</span>
              <Input
                id="account-username"
                className="pl-7"
                value={username}
                onChange={(event) => {
                  setUsername(event.target.value.replace(/^@+/, "").toLowerCase());
                  setUsernameStatus("idle");
                }}
                onBlur={() => void checkUsernameAvailability()}
                autoComplete="username"
                minLength={3}
                maxLength={30}
                aria-describedby="account-username-hint account-username-status"
              />
            </div>
            <p id="account-username-hint" className="text-xs text-muted-foreground">{t("usernameHint")}</p>
            {usernameStatus !== "idle" && (
              <p
                id="account-username-status"
                role="status"
                className={`text-xs ${usernameStatus === "available" ? "text-green-600" : "text-muted-foreground"}`}
              >
                {t(`usernameStatus.${usernameStatus}`)}
              </p>
            )}
          </div>
          <div className="space-y-2">
            <Label htmlFor="account-name">{t("name")}</Label>
            <Input
              id="account-name"
              value={displayName}
              onChange={(event) => setName(event.target.value)}
              autoComplete="name"
              maxLength={100}
              required
            />
          </div>
          <Button type="submit" disabled={profilePending}>
            {profilePending && <Loader2 className="mr-2 size-4 animate-spin" />}
            {profilePending ? t("savingProfile") : t("saveProfile")}
          </Button>
        </form>
      </section>

      <section className="rounded-2xl border bg-background">
        <div className="border-b px-5 py-4">
          <h2 className="text-sm font-semibold">{t("email")}</h2>
          <p className="mt-1 text-xs text-muted-foreground">{t("emailHint")}</p>
        </div>
        <form className="space-y-4 p-5" onSubmit={handleEmailSubmit}>
          <div className="space-y-2">
            <Label htmlFor="account-current-email">{t("currentEmail")}</Label>
            <Input id="account-current-email" value={user.email} readOnly />
          </div>
          <div className="space-y-2">
            <Label htmlFor="account-new-email">{t("newEmail")}</Label>
            <Input
              id="account-new-email"
              type="email"
              autoComplete="email"
              value={newEmail}
              onChange={(event) => setNewEmail(event.target.value)}
              required
            />
          </div>
          <Button type="submit" disabled={emailPending || !newEmail.trim() || newEmail.trim().toLowerCase() === user.email.toLowerCase()}>
            {emailPending && <Loader2 className="mr-2 size-4 animate-spin" />}
            {emailPending ? t("sendingEmail") : t("requestEmailChange")}
          </Button>
        </form>
      </section>

      <section className="rounded-2xl border bg-background">
        <div className="border-b px-5 py-4">
          <h2 className="text-sm font-semibold">{t("password")}</h2>
          <p className="mt-1 text-xs text-muted-foreground">{t("passwordDescription")}</p>
        </div>
        <form className="space-y-4 p-5" onSubmit={handlePasswordSubmit}>
          <PasswordField id="account-current-password" label={t("currentPassword")} value={currentPassword} onChange={setCurrentPassword} autoComplete="current-password" />
          <PasswordField id="account-new-password" label={t("newPassword")} value={newPassword} onChange={setNewPassword} autoComplete="new-password" />
          <PasswordField id="account-confirm-password" label={t("confirmPassword")} value={confirmPassword} onChange={setConfirmPassword} autoComplete="new-password" />
          <Button type="submit" disabled={passwordPending || !currentPassword || !newPassword || !confirmPassword}>
            {passwordPending && <Loader2 className="mr-2 size-4 animate-spin" />}
            {passwordPending ? t("changingPassword") : t("changePassword")}
          </Button>
        </form>
      </section>
    </main>
  );
}

function PasswordField({
  id,
  label,
  value,
  onChange,
  autoComplete,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: "current-password" | "new-password";
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        type="password"
        autoComplete={autoComplete}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        minLength={autoComplete === "new-password" ? 8 : undefined}
        maxLength={128}
        required
      />
    </div>
  );
}
