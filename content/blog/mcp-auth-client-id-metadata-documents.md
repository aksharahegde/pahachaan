---
title: "Goodbye DCR: Client ID Metadata Documents for MCP auth"
description: The 2026-07-28 MCP spec deprecates Dynamic Client Registration and tightens the OAuth flow. What changed, and what a CLI or desktop client has to do now.
path: /blog/mcp-auth-client-id-metadata-documents
published: 2027-02-24T12:00:00.000Z
category: ai
cover: /blog/mcp-auth-client-id-metadata-documents.png
thumbnail: /blog/thumbnails/mcp-auth-client-id-metadata-documents.png
---

<img src="/blog/mcp-auth-client-id-metadata-documents.png" alt="Goodbye DCR: the client_id becomes an HTTPS URL pointing at a metadata document the authorization server fetches">

A CLI tool connects to a remote MCP server. The server says it's protected and points to an authorization server the CLI has never seen. To start OAuth, the CLI needs a `client_id` that this authorization server recognises, and it doesn't have one.

Since MCP adopted OAuth, the usual answer was Dynamic Client Registration: POST some metadata to the authorization server's `/register` endpoint and get a fresh `client_id` back. The [2026-07-28 MCP spec](https://modelcontextprotocol.io/specification/2026-07-28/changelog) deprecates that. The replacement is Client ID Metadata Documents, or CIMD, where the `client_id` is a URL.

One correction to the framing before going further. CIMD isn't new in this revision. The 2025-11-25 spec already said clients and authorization servers SHOULD support it. What's new is that DCR is now formally deprecated, along with three hardening rules that apply whichever method you use. This post covers both, from the client side, using the spec as the source.

### Why DCR didn't fit

DCR ([RFC 7591](https://datatracker.ietf.org/doc/html/rfc7591)) turns OAuth client registration into an API call. That's a reasonable idea in a closed system. MCP isn't one. The user chooses which server to connect to, and that server can use any authorization server at all.

The MCP maintainers wrote down the problems in an [August 2025 post on client registration](https://blog.modelcontextprotocol.io/posts/client_registration/). On the authorization server side: every install creates a new registration, so the same app on two laptops is two clients; an unauthenticated `/register` endpoint writes to a database and needs rate limiting; and there's no safe way to tell a client its ID has expired. On the client side: one more credential to store, no way to check it's still valid, and no clear rule for when to register again.

The 2026-07-28 deprecation follows the [lifecycle policy](https://modelcontextprotocol.io/specification/2026-07-28/deprecated) introduced in the same release. DCR stays in the spec until at least the first revision released on or after 2027-07-28. Until then it remains as a fallback for authorization servers that don't support CIMD.

### What a Client ID Metadata Document is

Instead of registering, the client hosts a JSON file at an HTTPS URL and uses that URL as its `client_id`. When an authorization request arrives with a URL-shaped `client_id`, the authorization server fetches the document, checks it, and continues. Here's the example from the [client registration page](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/client-registration):

```json
{
  "client_id": "https://app.example.com/oauth/client-metadata.json",
  "client_name": "Example MCP Client",
  "client_uri": "https://app.example.com",
  "logo_uri": "https://app.example.com/logo.png",
  "redirect_uris": [
    "http://127.0.0.1:3000/callback",
    "http://localhost:3000/callback"
  ],
  "grant_types": ["authorization_code"],
  "response_types": ["code"],
  "token_endpoint_auth_method": "none"
}
```

The client's rules are short. The URL must be `https` and have a path. The document must contain at least `client_id`, `client_name` and `redirect_uris`. And the `client_id` inside the document must match the URL it's served from exactly.

The authorization server has to validate that match, check the `redirect_uri` in the request against the document's list, and check that the JSON is well formed. It should cache the document according to HTTP cache headers.

<img src="/blog/mcp-auth-client-id-metadata-documents-flow.svg" alt="DCR: two installs of the same CLI each register with the authorization server and get separate client IDs stored as rows. CIMD: any install sends a URL as client_id, and the authorization server fetches a static metadata file from the vendor's domain">

*DCR creates a row per install. CIMD creates no rows: the ID is a file the vendor hosts.*

Authorization servers advertise support with one field in their OAuth metadata:

```json
{ "client_id_metadata_document_supported": true }
```

### The order a client should try

The spec gives a priority order for clients that support every option:

1. Pre-registered client information for this authorization server, if you have it.
2. CIMD, if the authorization server advertises `client_id_metadata_document_supported`.
3. DCR, if it advertises a `registration_endpoint`.
4. Ask the user to enter client details.

Step 3 changed slightly too. If you still use DCR, you must now send an `application_type` ([SEP-837](https://github.com/modelcontextprotocol/modelcontextprotocol/pull/837)). Desktop apps, CLIs and anything served on `localhost` should send `"native"`. Without it, OIDC servers default to `"web"`, which can reject loopback redirect URIs. The MCP announcement puts it plainly: if your CLI client's OAuth flow ever failed with a `redirect_uri` error, this is likely why.

### Doing it from a CLI or desktop app

For a web app, hosting a JSON file is nothing. For a CLI, it means the vendor needs a domain and a static file on it. Every copy of the tool, on every machine, sends the same URL. Concretely:

- **Host one static file** at a stable path, like `https://yourtool.dev/oauth/client.json`. Serve it as JSON with sensible cache headers. If you change `redirect_uris`, authorization servers may keep the old copy until their cache expires.
- **Use loopback redirect URIs.** The spec example lists `127.0.0.1` and `localhost` on a fixed port. Your CLI starts a listener on that port for the callback.
- **Be a public client.** `token_endpoint_auth_method: "none"`, with PKCE doing the work. The spec says clients MUST use PKCE with `S256`, and MUST refuse to continue if the authorization server's metadata has no `code_challenge_methods_supported`.
- **Send the `resource` parameter** ([RFC 8707](https://www.rfc-editor.org/rfc/rfc8707.html)) set to the MCP server's canonical URI, in both the authorization and token requests, so the token is scoped to that server.

The spec allows `private_key_jwt` for clients that can authenticate. My reasoning, not the spec's: a key shipped inside a binary that anyone can download isn't a secret, so for a distributed CLI I'd stay a public client.

### Record the issuer, then check `iss`

The first hardening rule closes the mix-up attack ([RFC 9207](https://datatracker.ietf.org/doc/html/rfc9207)), where a malicious authorization server tries to get your client to send it a code issued by an honest one ([SEP-2468](https://github.com/modelcontextprotocol/modelcontextprotocol/pull/2468)).

Before redirecting, the client must record the `issuer` from the authorization server's validated metadata, next to the PKCE verifier and `state`. When the callback arrives, it checks `iss` before sending the code anywhere:

- Server advertises `authorization_response_iss_parameter_supported: true` and `iss` is present: compare.
- Advertised, but `iss` is missing: reject.
- Not advertised, but `iss` is present: compare anyway.
- Not advertised and absent: proceed.

The comparison is a plain string comparison. The spec explicitly says not to case-fold, drop default ports, trim trailing slashes or normalise percent-encoding first. A helper that "cleans up" URLs before comparing them is a bug here.

<img src="/blog/mcp-auth-client-id-metadata-documents-checklist.svg" alt="Client checklist: pick a registration method, check PKCE support, record the issuer, redirect with resource and S256, check iss on the callback with exact string compare, store credentials by issuer">

*The client side of the 2026-07-28 auth flow, in order.*

### Credentials belong to an issuer

The second rule ([SEP-2352](https://github.com/modelcontextprotocol/modelcontextprotocol/pull/2352)): pre-registered or DCR credentials must be stored keyed by the authorization server's `issuer`. If the MCP server's protected resource metadata starts pointing to a different authorization server, the client must not reuse the old credentials, and must register again.

This is one place where CIMD is simply easier. A CIMD `client_id` is portable across authorization servers, because each one fetches the same document. Nothing to re-register.

### What CIMD doesn't fix

The spec is direct about this: CIMD "cannot prevent `localhost` URL impersonation by themselves." Your metadata document is public. Anyone can start an authorization request with your `client_id` and a `localhost` redirect on their own machine, and the consent screen will show your client's name.

The mitigations sit with the authorization server. It should show extra warnings for localhost-only redirect URIs, must clearly display the redirect hostname, and may require attestation or apply domain-based trust policies. Authorization servers also take on a new risk: fetching URLs that clients supply means thinking about SSRF.

So CIMD fixes the operational problems with DCR. It doesn't turn a public client into a verified one.

### What I haven't checked

I've read the spec, the changelog and the MCP blog posts. I haven't checked which commercial authorization servers advertise `client_id_metadata_document_supported` today, or which SDKs handle the CIMD flow and the `iss` check for you. I also haven't confirmed whether authorization servers accept an ephemeral loopback port that isn't listed in the document. The spec's example uses fixed ports, so that's what I'd ship until I'd tested otherwise.

DCR asked each authorization server to remember you. CIMD asks you to publish who you are, once.
