// The Vercel function behind /.well-known/oauth-protected-resource and its /mcp suffixed form
// (build.mjs routes both here). It answers the same metadata whatever the path.
export { handleProtectedResourceMetadata as default } from "./metadata";
