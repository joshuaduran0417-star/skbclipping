"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Switch } from "@/components/ui/switch";
import {
  MAINTENANCE_SECTION_KEYS,
  type MaintenanceSettingKey,
} from "@/lib/maintenance";

type Setting = {
  key: MaintenanceSettingKey;
  enabled: boolean;
};

function MaintenanceSwitch({
  setting,
  environmentOverride = false,
}: {
  setting: Setting;
  environmentOverride?: boolean;
}) {
  const t = useTranslations("admin");
  const router = useRouter();
  const [enabled, setEnabled] = useState(setting.enabled || environmentOverride);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sectionName = setting.key === "global"
    ? t("maintenance.global")
    : t(`maintenance.sections.${setting.key}`);

  const updateSetting = async (nextValue: boolean) => {
    setEnabled(nextValue);
    setError(null);
    setIsLoading(true);
    try {
      const response = await fetch(`/api/admin/maintenance/${encodeURIComponent(setting.key)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: nextValue }),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || t("maintenance.updateFailed"));
      }
      router.refresh();
    } catch (updateError) {
      setEnabled(setting.enabled || environmentOverride);
      setError(updateError instanceof Error ? updateError.message : t("maintenance.updateFailed"));
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="flex items-start justify-between gap-4 rounded-xl border bg-background p-4">
      <div className="min-w-0">
        <p className="text-sm font-medium">{sectionName}</p>
        <p className="mt-1 text-xs leading-5 text-muted-foreground">
          {setting.key === "global"
            ? t("maintenance.globalDescription")
            : t("maintenance.sectionDescription", { section: sectionName })}
        </p>
        {environmentOverride && (
          <p className="mt-2 text-xs text-amber-700 dark:text-amber-300">
            {t("maintenance.environmentOverride")}
          </p>
        )}
        {error && <p role="alert" className="mt-2 text-xs text-destructive">{error}</p>}
      </div>
      <Switch
        checked={enabled}
        onCheckedChange={updateSetting}
        disabled={isLoading || environmentOverride}
        aria-label={t("maintenance.toggle", { section: sectionName })}
      />
    </div>
  );
}

export function MaintenanceSettings({
  settings,
  environmentMaintenanceEnabled,
}: {
  settings: Setting[];
  environmentMaintenanceEnabled: boolean;
}) {
  const settingsByKey = new Map(settings.map((setting) => [setting.key, setting]));
  const globalSetting = settingsByKey.get("global");

  if (!globalSetting) {
    throw new Error("The global maintenance setting is missing");
  }

  return (
    <div className="space-y-4 p-4">
      <MaintenanceSwitch setting={globalSetting} environmentOverride={environmentMaintenanceEnabled} />
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {MAINTENANCE_SECTION_KEYS.map((key) => {
          const setting = settingsByKey.get(key);
          if (!setting) {
            throw new Error(`The ${key} maintenance setting is missing`);
          }
          return <MaintenanceSwitch key={key} setting={setting} />;
        })}
      </div>
    </div>
  );
}
