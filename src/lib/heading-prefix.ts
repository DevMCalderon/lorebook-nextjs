import type {
  Block,
  DefaultInlineContentSchema,
  DefaultStyleSchema,
  InlineContent,
} from "@blocknote/core";

const MAX_HEADING_LEVEL = 6;

type InlineContentArray = InlineContent<
  DefaultInlineContentSchema,
  DefaultStyleSchema
>[];

export type BlockState = {
  type: string;
  level?: number;
};

export function getHeadingPrefix(level: number): string {
  const safeLevel = Math.min(MAX_HEADING_LEVEL, Math.max(1, Math.trunc(level)));
  return `${"#".repeat(safeLevel)} `;
}

export function getInlineContentText(content: InlineContentArray): string {
  return content
    .map((item) => {
      if (item.type === "text") return item.text;
      if (item.type === "link") return getInlineContentText(item.content);
      return "";
    })
    .join("");
}

function stripLeadingHeadingPrefix(
  content: InlineContentArray,
): InlineContentArray {
  const [first, ...rest] = content;
  if (!first || first.type !== "text") return content;

  const textWithoutPrefix = first.text
    .replace(/^\s*#{1,6}\s+/, "")
    .replace(/^\s*#{1,6}$/, "")
    .replace(/^\s+/, "");

  if (textWithoutPrefix === first.text) return content;
  if (textWithoutPrefix.length === 0) return rest;

  return [{ ...first, text: textWithoutPrefix }, ...rest];
}

export function withHeadingPrefix(block: Block): Block {
  if (block.type !== "heading") return block;

  const prefix = getHeadingPrefix(block.props.level);

  if (getInlineContentText(block.content).startsWith(prefix)) {
    return block;
  }

  return {
    ...block,
    content: [
      { type: "text", text: prefix, styles: {} },
      ...stripLeadingHeadingPrefix(block.content),
    ],
  };
}

export function addHeadingPrefixesToBlocks(blocks: Block[]): Block[] {
  return blocks.map((block) => ({
    ...withHeadingPrefix(block),
    children: addHeadingPrefixesToBlocks(block.children),
  }));
}

export function removeDuplicatedHeadingPrefix(markdown: string): string {
  let insideFence = false;

  return markdown
    .split("\n")
    .map((line) => {
      if (/^\s*```/.test(line)) {
        insideFence = !insideFence;
        return line;
      }

      if (insideFence) return line;

      const match = /^(#{1,6}) (.*)$/.exec(line);
      if (!match) return line;

      const prefix = `${match[1]} `;
      const content = match[2];

      return content.startsWith(prefix)
        ? `${prefix}${content.slice(prefix.length)}`
        : line;
    })
    .join("\n");
}

export function containsPrefixedHeadingHtml(html: string): boolean {
  return /<h[1-6][^>]*>(?:\s|<[^>]+>)*#{1,6}\s/i.test(html);
}

export function collectBlockStates(blocks: Block[]): Map<string, BlockState> {
  const states = new Map<string, BlockState>();

  for (const block of blocks) {
    states.set(block.id, {
      type: block.type,
      level: block.type === "heading" ? block.props.level : undefined,
    });

    for (const [id, state] of collectBlockStates(block.children)) {
      states.set(id, state);
    }
  }

  return states;
}
