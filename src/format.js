'use strict';

/**
 * Turn a CSV abstract into display blocks.
 * The export flattens line breaks into runs of spaces: 3+ spaces (or a blank line)
 * separate paragraphs, 2 spaces (or a newline) separate lines, and lines that start
 * with "- ", "* " or "• " are list items.
 * @returns {Array<{type: 'p', lines: string[]} | {type: 'ul', items: string[]}>}
 */
function formatAbstract(text) {
  const blocks = [];
  const paragraphs = String(text ?? '')
    .replace(/\r\n?/g, '\n')
    .split(/\n\s*\n| {3,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  for (const paragraph of paragraphs) {
    const lines = paragraph
      .split(/\n| {2}/)
      .map((l) => l.trim())
      .filter(Boolean);
    let current = null;
    for (const line of lines) {
      const bullet = line.match(/^[-*•]\s+(.*)$/);
      const type = bullet ? 'ul' : 'p';
      if (!current || current.type !== type) {
        current = type === 'ul' ? { type, items: [] } : { type, lines: [] };
        blocks.push(current);
      }
      if (bullet) current.items.push(bullet[1]);
      else current.lines.push(line);
    }
  }
  return blocks;
}

module.exports = { formatAbstract };
