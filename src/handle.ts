// YouTube returns both literal and percent-encoded handles in channel links.
export function extractHandle(text: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(text);
  } catch {
    decoded = text;
  }
  return decoded.match(/(?:^|[\s/])(@[\p{L}\p{M}\p{N}_.·-]+)/u)?.[1] ?? null;
}
