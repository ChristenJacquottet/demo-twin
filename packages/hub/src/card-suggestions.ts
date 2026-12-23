import type { KnowledgeIndex } from "@demo-twin/core";

// Drafts are excerpts, never inferred claims. Prefer the first substantive
// line under a Markdown heading, keeping the file and exact line for review.
export function suggestCards(index?: KnowledgeIndex) {
  const suggestions: { title: string; answer: string; source: string }[] = [];
  const seen = new Set<string>();
  for (const chunk of index?.chunks ?? []) {
    if (
      chunk.sourceType !== "doc" ||
      !chunk.heading ||
      chunk.heading.length > 240 ||
      seen.has(chunk.heading)
    )
      continue;
    const lines = chunk.content.split(/\r?\n/);
    if (!/^#{2,6}\s/.test(lines[0])) continue;
    for (let i = 1; i < lines.length; i++) {
      const line = lines[i].trim();
      if (/^(?:#{1,6}\s|~~~|```)/.test(line)) break;
      if (!line || line.startsWith("|") || line.startsWith("<") || line.endsWith(":**")) continue;
      const answer = line
        .replace(/^[-*+]\s+/, "")
        .replace(/\*\*|`/g, "")
        .trim();
      if (answer.length < 25 || answer.length > 600) continue;
      suggestions.push({
        title: chunk.heading,
        answer,
        source: chunk.filePath + ":" + (chunk.lineStart + i),
      });
      seen.add(chunk.heading);
      break;
    }
    if (suggestions.length === 20) break;
  }
  return suggestions;
}
