import { postAuthPath, signInPath } from "./auth-redirect";

describe("postAuthPath", () => {
  it("follows a same-site path", () => {
    expect(postAuthPath("?next=/settings/creator-program")).toBe("/settings/creator-program");
  });

  it.each(["", "?next=", "?next=https://evil.example", "?next=//evil.example", "?next=/\\evil.example", "?next=settings"])(
    "falls back to create for %j",
    (search) => {
      expect(postAuthPath(search)).toBe("/create");
    },
  );

  it.each(["/\t/evil.example", "/\n/evil.example", "/\r/evil.example", "/\t/\t/evil", "/a\\b"])(
    "rejects control characters and backslashes in %j",
    (next) => {
      expect(postAuthPath(`?${new URLSearchParams({ next })}`)).toBe("/create");
    },
  );

  it.each(["/..//evil.example", "/.//evil.example", "/%2e%2e//evil.example", "/x/..//evil.example"])(
    "rejects dot segments that normalize to a protocol-relative path in %j",
    (next) => {
      expect(postAuthPath(`?${new URLSearchParams({ next })}`)).toBe("/create");
    },
  );

  it.each([
    ["/ /evil", "/%20/evil"],
    ["/%2F/evil", "/%2F/evil"],
    ["/settings/creator-program", "/settings/creator-program"],
  ])("accepts same-site %j as %j", (next, expected) => {
    expect(postAuthPath(`?${new URLSearchParams({ next })}`)).toBe(expected);
  });
});

describe("signInPath", () => {
  it("round-trips a path with its query", () => {
    const path = "/tasks/abc/edit?clip=c1";
    const url = signInPath(path);
    expect(url.startsWith("/sign-in?next=")).toBe(true);
    expect(postAuthPath(url.slice(url.indexOf("?")))).toBe(path);
  });

  it("round-trips a path with query and hash", () => {
    const path = "/tasks/abc/edit?clip=1#x";
    const url = signInPath(path);
    expect(postAuthPath(url.slice(url.indexOf("?")))).toBe(path);
  });
});
