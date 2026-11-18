import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { toast } from "sonner";
import { AdminDeleteUserButton } from "./admin-delete-user-button";

const { refresh } = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), warning: vi.fn() } }));

const EMAIL = "person@example.com";

function openDialog() {
  render(<AdminDeleteUserButton userId="user-1" email={EMAIL} />);
  fireEvent.click(screen.getByRole("button", { name: "Delete account" }));
}

function typeEmail(value = EMAIL) {
  fireEvent.change(screen.getByLabelText(`Type ${EMAIL} to confirm`), { target: { value } });
}

// The fixed App Store note is an Alert too; the error alert is the other one.
function errorAlert() {
  const alerts = screen.queryAllByRole("alert").filter((el) => !el.textContent?.includes("App Store"));
  return alerts[0] ?? null;
}

function submit() {
  fireEvent.click(screen.getByRole("button", { name: "Delete permanently" }));
}

describe("AdminDeleteUserButton", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("keeps confirm disabled until the email matches", () => {
    openDialog();
    const confirm = screen.getByRole("button", { name: "Delete permanently" });
    expect(confirm).toBeDisabled();
    typeEmail("other@example.com");
    expect(confirm).toBeDisabled();
    fireEvent.click(confirm);
    expect(fetch).not.toHaveBeenCalled();
    typeEmail("  Person@Example.com ");
    expect(confirm).toBeEnabled();
  });

  it("deletes the user and refreshes", async () => {
    vi.mocked(fetch).mockResolvedValue(Response.json({ deleted: true, warnings: [] }));
    openDialog();
    typeEmail();
    submit();

    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(fetch).toHaveBeenCalledWith("/api/admin/users/user-1", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ confirmEmail: "person@example.com" }),
    });
    expect(toast.success).toHaveBeenCalledWith(`${EMAIL} was deleted`);
    expect(toast.warning).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("warns about App Store subscriptions", async () => {
    vi.mocked(fetch).mockResolvedValue(
      Response.json({ deleted: true, warnings: ["APP_STORE_SUBSCRIPTION_ACTIVE"] }),
    );
    openDialog();
    typeEmail();
    submit();

    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(toast.warning).toHaveBeenCalledWith(
      `${EMAIL} was deleted, but their App Store subscription is still active. Only they can cancel it in Apple's settings.`,
    );
    expect(toast.success).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("shows translated server errors", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ error: "LAST_ADMIN" }, { status: 409 }));
    openDialog();
    typeEmail();
    submit();

    await waitFor(() => expect(errorAlert()).not.toBeNull());
    expect(errorAlert()).toHaveTextContent("You can't delete the last admin.");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(refresh).not.toHaveBeenCalled();

    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ error: "Forbidden" }, { status: 403 }));
    submit();
    await waitFor(() =>
      expect(errorAlert()).toHaveTextContent("You don't have permission to delete accounts."),
    );
    expect(refresh).not.toHaveBeenCalled();
  });

  it("falls back to a generic error", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response("boom", { status: 500 }));
    openDialog();
    typeEmail();
    submit();

    await waitFor(() => expect(errorAlert()).not.toBeNull());
    expect(errorAlert()).toHaveTextContent("Failed to delete the account.");

    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ error: "SOMETHING_NEW" }, { status: 500 }));
    submit();
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(errorAlert()).toHaveTextContent("Failed to delete the account."));

    vi.mocked(fetch).mockRejectedValueOnce(new Error("network down"));
    submit();
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(errorAlert()).toHaveTextContent("Failed to delete the account."));
    expect(screen.queryByText(/network down|SOMETHING_NEW/)).not.toBeInTheDocument();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("disables the form while deleting", async () => {
    vi.mocked(fetch).mockReturnValue(new Promise(() => undefined));
    openDialog();
    typeEmail();
    submit();

    const pending = await screen.findByRole("button", { name: "Deleting..." });
    expect(pending).toBeDisabled();
    expect(screen.getByLabelText(`Type ${EMAIL} to confirm`)).toBeDisabled();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
  });
});
