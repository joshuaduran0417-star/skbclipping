import { getTranslations } from "next-intl/server";

export default async function GamingPage() {
  const t = await getTranslations("shell");
  return (
    <main className="mx-auto max-w-3xl px-4 py-10">
      <h1 className="font-display text-3xl font-bold tracking-tight">{t("nav.gaming")}</h1>
      <p className="mt-3 text-sm text-muted-foreground">{t("gaming.intro")}</p>
    </main>
  );
}
