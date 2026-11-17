import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MaintenanceSettings } from "./maintenance-settings";
import { MAINTENANCE_SETTING_KEYS } from "@/lib/maintenance";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("next-intl", () => ({
  useTranslations: () => (key: string, values?: { section?: string }) => {
    if (key === "maintenance.global") return "Entire website";
    if (key.startsWith("maintenance.sections.")) {
      return key.slice("maintenance.sections.".length);
    }
    if (key === "maintenance.toggle") return `Maintenance for ${values?.section}`;
    if (key === "maintenance.sectionDescription") return `Put ${values?.section} into maintenance`;
    if (key === "maintenance.globalDescription") return "Block the entire site";
    return key;
  },
}));

const settings = MAINTENANCE_SETTING_KEYS.map((key) => ({ key, enabled: false }));

describe("MaintenanceSettings", () => {
  beforeEach(() => {
    refresh.mockReset();
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => vi.unstubAllGlobals());

  it("shows a switch for every section, including Editor", () => {
    render(
      <MaintenanceSettings
        settings={settings}
        environmentMaintenanceEnabled={false}
      />,
    );

    expect(screen.getAllByRole("switch")).toHaveLength(MAINTENANCE_SETTING_KEYS.length);
    expect(screen.getByRole("switch", { name: "Maintenance for editor" })).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Maintenance for Entire website" })).toBeInTheDocument();
  });

  it("updates the selected section and refreshes the admin page", async () => {
    vi.mocked(fetch).mockResolvedValue(Response.json({ setting: { key: "live", enabled: true } }));
    render(
      <MaintenanceSettings
        settings={settings}
        environmentMaintenanceEnabled={false}
      />,
    );

    fireEvent.click(screen.getByRole("switch", { name: "Maintenance for live" }));

    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(fetch).toHaveBeenCalledWith(
      "/api/admin/maintenance/live",
      expect.objectContaining({ method: "PATCH", body: JSON.stringify({ enabled: true }) }),
    );
  });

  it("keeps the global switch active and locked when the environment forces maintenance", () => {
    render(
      <MaintenanceSettings
        settings={settings}
        environmentMaintenanceEnabled
      />,
    );
    const globalSwitch = screen.getByRole("switch", { name: "Maintenance for Entire website" });

    expect(globalSwitch).toHaveAttribute("aria-checked", "true");
    expect(globalSwitch).toBeDisabled();
  });
});
