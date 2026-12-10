import { describe, expect, it } from "vitest";
import { chunkHandbook, HANDBOOK } from "@/lib/knowledge";

describe("handbook chunking", () => {
  const chunks = chunkHandbook();

  it("makes one chunk per section with unique ids", () => {
    const sections = HANDBOOK.reduce((n, d) => n + (d.body.match(/\n## /g) ?? []).length, 0);
    expect(chunks.length).toBe(sections);
    expect(new Set(chunks.map((c) => c.id)).size).toBe(chunks.length);
  });

  it("gives every chunk a context header naming its document and section", () => {
    for (const c of chunks) {
      expect(c.context).toContain(c.title);
      expect(c.context).toContain(c.section);
      expect(c.content.length).toBeGreaterThan(30);
      expect(c.content).not.toMatch(/^## /m);
    }
  });

  it("splits a long section at paragraph breaks", () => {
    const long = chunkHandbook([{ id: "x", title: "X", body: "\n## Big\n" + ["a".repeat(500), "b".repeat(500), "c".repeat(500)].join("\n\n") }], 900);
    expect(long.map((c) => c.id)).toEqual(["x-0-0", "x-0-1", "x-0-2"]);
  });

  it("keeps the privacy promises in the handbook", () => {
    const privacy = chunks.filter((c) => c.doc === "privacy").map((c) => c.content).join(" ");
    expect(privacy).toMatch(/never see heart rate/);
    expect(privacy).toMatch(/never used for performance reviews/);
  });
});
