import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AssistantAnswerContent } from "@/features/akasha-assistant/answer-content";

describe("Akasha Assistant answer renderer", () => {
  it("renders markdown lists, emphasis, and booking references without exposing markdown markers", () => {
    const html = renderToStaticMarkup(
      <AssistantAnswerContent content={"Ada **4 booking** di sistem.\n\n- **AK4VXLMK** — Ada permintaan perubahan · Pickup 26–27 Desember 2026 · Rp350.000 · 1 barang\n- `AKKCYU7B` — Selesai"} />,
    );

    expect(html).toContain("<strong class=\"font-semibold text-foreground\">4 booking</strong>");
    expect(html).toContain("<ul");
    expect(html).toContain("<li");
    expect(html).toContain("<strong class=\"font-semibold text-foreground\">AK4VXLMK</strong>");
    expect(html).toContain("<code");
    expect(html).not.toContain("**AK4VXLMK**");
    expect(html).not.toContain("`AKKCYU7B`");
  });

  it("renders model-supplied HTML as text rather than executable markup", () => {
    const html = renderToStaticMarkup(
      <AssistantAnswerContent content={"<script>alert(1)</script>"} />,
    );
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });
});
