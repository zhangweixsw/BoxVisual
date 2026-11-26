import { it, expect } from "vitest";
import { serviceUrls, serviceModels } from "../src/aiServiceConfig";
it("normalizes root, versioned bases, model-list URLs and complete chat addresses", () => {
  for (const input of [
    "https://api.deepseek.com",
    "https://api.deepseek.com/",
    "https://api.deepseek.com/chat/completions",
    "https://api.deepseek.com/models",
  ])
    expect(serviceUrls(input)).toEqual({
      base: "https://api.deepseek.com",
      chat: "https://api.deepseek.com/chat/completions",
      models: "https://api.deepseek.com/models",
    });
  expect(
    serviceUrls("https://example.com/tenant/v1/chat/completions").models,
  ).toBe("https://example.com/tenant/v1/models");
  expect(serviceUrls("http://127.0.0.1:8080/v1").chat).toBe(
    "http://127.0.0.1:8080/v1/chat/completions",
  );
});
it("rejects insecure or credential-bearing addresses", () => {
  for (const s of [
    "http://example.com",
    "https://name:secret@example.com",
    "https://example.com?key=secret",
    "https://example.com#fragment",
  ])
    expect(() => serviceUrls(s)).toThrow();
});
it("uses service-provided capability data instead of guessing from model names", () => {
  const r = serviceModels({
    data: [
      { id: "text", input_modalities: ["text"] },
      { id: "vision", input_modalities: ["text", "image"] },
      { id: "unknown" },
      { id: "vision", input_modalities: ["text"] },
      { id: 123 },
    ],
  });
  expect(r.models.map((m) => [m.id, m.vision])).toEqual([
    ["vision", true],
    ["text", false],
    ["unknown", null],
  ]);
  expect(() => serviceModels({ data: [] })).toThrow();
  expect(() => serviceModels({ error: "unauthorized" })).toThrow();
});
