# Security

Please report vulnerabilities privately through **Security → Report a vulnerability** on GitHub, not in a
public issue. You will get an answer within a week. Fixes are made for the latest release.

## Running Inkhive safely

- Put it behind HTTPS. Tokens are sent with every request.
- Keep `API_SECRET` and `JWT_SECRET` on your servers. Anybody with `JWT_SECRET` can create tokens for
  every document.
- `WORKSPACE_PASSWORD` gives everybody who knows it access to all documents. For separate permissions, let
  your own backend issue tokens.
- Uploaded images can be opened by anyone who knows their (random, 192-bit) address.
- "Ask your documents" and "Check for contradictions" send text of your documents to the AI models you configure. See
  [what is sent to whom](docs/configuration.md#what-is-sent-to-whom).
- `/metrics` needs no token. The bundled web container does not expose it.
