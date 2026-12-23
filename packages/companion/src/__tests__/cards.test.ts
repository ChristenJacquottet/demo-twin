import { describe, it, expect } from "vitest";
import {
  bankKey,
  blank,
  indexNotes,
  latestQuestion,
  matchNote,
  readBank,
  serialize,
  splitNotes,
  webSource,
} from "../cards";
import type { DemoPack } from "@demo-twin/core";
const card = {
  ...blank,
  id: "a",
  title: "Appendix",
  answer: "Pricing details and retention",
  aliases: "cost estimate, TCO",
};
describe("presenter card bank", () => {
  it("requires a final question and ignores partial and narrative text", () => {
    const q = { id: "a", text: "TCO?", source: "meeting" as const, timestamp: "now", isFinal: true };
    expect(latestQuestion([{ ...q, isFinal: false }])).toBeUndefined();
    expect(latestQuestion([q, { ...q, text: "Click Export PDF." }])).toBe(q);
    expect(latestQuestion([{ ...q, text: "How do we set the filter" }])).toBeDefined();
  });
  it("uses aliases and declines ambiguous or incidental matches", () => {
    const idx = indexNotes([card]);
    expect(matchNote(idx, "What is the total cost estimate?")).toEqual(card);
    expect(matchNote(idx, "TCO?")).toEqual(card);
    expect(matchNote(idx, "Estimate conversion?")).toBeNull();
    expect(matchNote(idx, "Can we change pricing and retention?")).toBeNull();
    expect(matchNote(indexNotes([card, { ...card, id: "b" }]), "TCO?")).toBeNull();
  });
  it("keeps source lines and content through Markdown, Q&A and JSON imports", () => {
    const notes = splitNotes(
      "# Appendix\r\n## SLA\r\n99% uptime\r\n\r\nQ: Support?\nA: Email",
      "faq.md"
    );
    expect(notes).toEqual([
      { ...blank, title: "SLA", answer: "99% uptime", source: "faq.md:2" },
      { ...blank, title: "Support?", answer: "Email", source: "faq.md:5" },
    ]);
    expect(splitNotes("Alpha\n\nBeta", "x.txt")).toHaveLength(2);
    expect(readBank(serialize([card]))).toEqual([card]);
    expect(() => serialize([card, card])).toThrow();
    expect(() => splitNotes("# Long\n" + "a".repeat(4001), "a.md")).toThrow();
    expect(() => readBank('{"version":1,"cards":[{}]}')).toThrow();
  });
  it("separates bank by target origin and demo", () => {
    const pack = { packId: "a", script: { demoId: "b" }, targetUrl: "https://a.test/x" } as DemoPack;
    expect(bankKey(pack)).toEqual(bankKey({ ...pack, targetUrl: "https://a.test/y" }));
    expect(bankKey(pack)).not.toEqual(bankKey({ ...pack, targetUrl: "https://b.test" }));
    expect(bankKey(pack)).not.toEqual(bankKey({ ...pack, packId: "b" }));
  });
  it("never turns scripts or local file references into links", () => {
    for (const url of [
      "javascript:alert(1)",
      "file:///notes",
      "data:text/html",
      "http://a:b@example.test/",
      "notes.md:3",
    ])
      expect(webSource(url)).toBeNull();
    expect(webSource("https://example.test/doc")).toBe("https://example.test/doc");
  });
});
