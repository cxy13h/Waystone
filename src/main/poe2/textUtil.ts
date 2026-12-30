const BRACKET_PIPE_RE = /\[([^\]|]+)\|([^\]]+)\]/g;
const BRACKET_RE = /\[([^\]]+)\]/g;

export function cleanPoeMarkup(text: string): string {
  return text.replace(BRACKET_PIPE_RE, '$2').replace(BRACKET_RE, '$1').trim();
}
