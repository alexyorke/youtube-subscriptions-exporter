# Project instructions

## Design work: use Conjure first

When asked to design or restyle any UI screen in this project (the extension
popup is the main surface):

1. Search Conjure first: call `search_screens` on the `conjure` MCP server
   (`https://api.conjure.design/mcp`, configured in `opencode.json` /
   `.mcp.json` / `.vscode/mcp.json`) with the need in plain words, before
   proposing or implementing the design.
2. Read the guides via `get_guides` (anti-slop, spacing-rhythm, clean-copy).
   `get_guides` does not count toward the call quota; the first search of a
   conversation also returns them.
3. Call `view_screens` on the 3–4 best matches, and `get_screen` for exact
   spacing/type/colour values of the references you actually use.
   Use `get_kit` only when building in the look of one specific product.
4. Apply the measured values and the guides, and name the reference screens
   you used in your summary.

Quota: without a key Conjure allows 30 tool calls/month per IP (failed calls
and `get_guides` don't count). Batch searches — one search per design task,
view/get only the best matches — reuse the guides within a conversation, and
tell the user when Conjure reports ≤5 calls remaining.

Not for non-UI work, icons/illustrations, or copy-only tweaks.
