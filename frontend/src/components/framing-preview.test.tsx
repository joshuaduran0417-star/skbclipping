import { render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { expect, it } from "vitest";
import enHome from "../../messages/en/home.json";
import { FramingGlyph, FramingPreview } from "./framing-preview";

const home = {
  ...enHome,
  framingOptions: {
    ...enHome.framingOptions,
    gaming: { label: "Gaming", hint: "Facecam above gameplay" },
  },
};

function wrap(children: React.ReactNode) {
  return (
    <NextIntlClientProvider locale="en" messages={{ home }}>
      {children}
    </NextIntlClientProvider>
  );
}

it("still draws the gaming preview for the future module", () => {
  const { container } = render(wrap(<><FramingPreview kind="gaming" thumbnail={null} /><FramingGlyph kind="gaming" /></>));
  const preview = screen.getByTestId("framing-preview");
  expect(preview).toHaveAttribute("data-framing", "gaming");
  expect(preview).toHaveAttribute("aria-label", "Live preview: Gaming");
  expect(preview.querySelector("[data-gaming-camera]")).toBeInTheDocument();
  expect(preview.querySelector("[data-gaming-gameplay]")).toBeInTheDocument();
  expect(container.querySelector("span[aria-hidden]")).toBeInTheDocument();
});

it("does not draw the gaming layers for split-screen", () => {
  render(wrap(<FramingPreview kind="vertical_split" thumbnail={null} />));
  const preview = screen.getByTestId("framing-preview");
  expect(preview).toHaveAttribute("data-framing", "vertical_split");
  expect(preview.querySelector("[data-gaming-camera]")).toBeNull();
});
