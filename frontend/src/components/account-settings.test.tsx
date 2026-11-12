import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  updateUser: vi.fn(),
  isUsernameAvailable: vi.fn(),
  changeEmail: vi.fn(),
  changePassword: vi.fn(),
  useSession: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/lib/auth-client", () => ({
  authClient: {
    updateUser: mocks.updateUser,
    isUsernameAvailable: mocks.isUsernameAvailable,
    changeEmail: mocks.changeEmail,
    changePassword: mocks.changePassword,
  },
  useSession: mocks.useSession,
}));

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
}));

vi.mock("sonner", () => ({ toast: mocks.toast }));

import { AccountSettings } from "./account-settings";

describe("account settings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.useSession.mockReturnValue({
      data: { user: { id: "user-1", name: "Ada Lovelace", email: "ada@example.com", image: null } },
      isPending: false,
    });
    mocks.updateUser.mockResolvedValue({ error: null });
    mocks.isUsernameAvailable.mockResolvedValue({ data: { available: true }, error: null });
    mocks.changeEmail.mockResolvedValue({ error: null });
    mocks.changePassword.mockResolvedValue({ error: null });
  });

  it("updates the display name and profile image", async () => {
    const user = userEvent.setup();
    render(<AccountSettings />);

    await user.clear(screen.getByLabelText("name"));
    await user.type(screen.getByLabelText("name"), "Ada");
    await user.type(screen.getByLabelText("image"), "https://example.com/ada.png");
    await user.click(screen.getByRole("button", { name: "saveProfile" }));

    await waitFor(() => expect(mocks.updateUser).toHaveBeenCalledWith({
      name: "Ada",
      image: "https://example.com/ada.png",
    }));
    expect(mocks.toast.success).toHaveBeenCalledWith("profileSaved");
  });

  it("checks username availability and saves a normalized username", async () => {
    const user = userEvent.setup();
    render(<AccountSettings />);

    await user.type(screen.getByLabelText("username"), "@Ada_2026");
    await user.click(screen.getByRole("button", { name: "saveProfile" }));

    await waitFor(() => expect(mocks.updateUser).toHaveBeenCalledWith({
      name: "Ada Lovelace",
      image: null,
      username: "ada_2026",
    }));
    expect(mocks.isUsernameAvailable).toHaveBeenCalledWith({ username: "ada_2026" });
  });

  it("does not save a username that is already taken", async () => {
    mocks.isUsernameAvailable.mockResolvedValue({ data: { available: false }, error: null });
    const user = userEvent.setup();
    render(<AccountSettings />);

    await user.type(screen.getByLabelText("username"), "taken_name");
    await user.click(screen.getByRole("button", { name: "saveProfile" }));

    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalledWith("usernameTaken"));
    expect(mocks.updateUser).not.toHaveBeenCalled();
  });

  it("rejects insecure profile image URLs", async () => {
    render(<AccountSettings />);

    fireEvent.change(screen.getByLabelText("image"), { target: { value: "http://example.com/avatar.png" } });
    fireEvent.click(screen.getByRole("button", { name: "saveProfile" }));

    expect(mocks.updateUser).not.toHaveBeenCalled();
    expect(mocks.toast.error).toHaveBeenCalledWith("imageInvalid");
  });

  it("requests email changes through the verification flow", async () => {
    const user = userEvent.setup();
    render(<AccountSettings />);

    await user.type(screen.getByLabelText("newEmail"), "New@Example.com");
    await user.click(screen.getByRole("button", { name: "requestEmailChange" }));

    await waitFor(() => expect(mocks.changeEmail).toHaveBeenCalledWith({
      newEmail: "new@example.com",
      callbackURL: "/settings/account",
    }));
  });

  it("requires matching new passwords before changing the password", async () => {
    const user = userEvent.setup();
    render(<AccountSettings />);

    await user.type(screen.getByLabelText("currentPassword"), "current-password");
    await user.type(screen.getByLabelText("newPassword"), "new-password-123");
    await user.type(screen.getByLabelText("confirmPassword"), "different-password");
    await user.click(screen.getByRole("button", { name: "changePassword" }));

    expect(mocks.changePassword).not.toHaveBeenCalled();
    expect(mocks.toast.error).toHaveBeenCalledWith("passwordMismatch");
  });

  it("changes the password with the current password and revokes other sessions", async () => {
    const user = userEvent.setup();
    render(<AccountSettings />);

    await user.type(screen.getByLabelText("currentPassword"), "current-password");
    await user.type(screen.getByLabelText("newPassword"), "new-password-123");
    await user.type(screen.getByLabelText("confirmPassword"), "new-password-123");
    await user.click(screen.getByRole("button", { name: "changePassword" }));

    await waitFor(() => expect(mocks.changePassword).toHaveBeenCalledWith({
      currentPassword: "current-password",
      newPassword: "new-password-123",
      revokeOtherSessions: true,
    }));
    expect(mocks.toast.success).toHaveBeenCalledWith("passwordChanged");
  });
});
